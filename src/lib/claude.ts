// ============================================
// PROJECT THOTH - LLM Client
// Provider order: OpenRouter free → Groq fallback
// ============================================

import { buildAdaptiveInterviewPrompt } from '@/lib/interview-seeds'
import { buildKnowledgeMetadata, type AnswerPolicy, type KnowledgeRetrievalMetadata } from '@/lib/kb-metadata'

export type LlmUsage = {
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  model: string
}

export type LlmResponse = {
  text: string
  usage: LlmUsage
}

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY!
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'
const GROQ_API_KEY = process.env.GROQ_API_KEY
const GROQ_BASE_URL = 'https://api.groq.com/openai/v1'
export const EMBEDDING_MODEL = 'text-embedding-3-small'
const OPENROUTER_EMBEDDING_MODEL = `openai/${EMBEDDING_MODEL}`

// OpenRouter free models — tried in order
const FREE_MODELS = [
  'google/gemma-4-31b-it:free',
  'google/gemma-3-27b-it:free',
  'meta-llama/llama-3.3-70b-instruct:free',
  'meta-llama/llama-3.1-8b-instruct:free',
  'microsoft/phi-4:free',
  'qwen/qwen3-8b:free',
  'google/gemma-3-12b-it:free',
  'openai/gpt-oss-20b:free',
]

// Two-tier model strategy (matches ysunn-art and rushav competitors):
//   HAIKU  = fast/cheap model — interview turns, query answers, routing
//   SONNET = quality model    — synthesis (transcript → KB entries)
export const HAIKU_MODEL  = process.env.HAIKU_MODEL  || 'anthropic/claude-haiku-4.5'
export const SONNET_MODEL = process.env.SONNET_MODEL || 'anthropic/claude-sonnet-4.5'

// Backwards-compat alias: callers importing INTERVIEW_MODEL get HAIKU.
export const INTERVIEW_MODEL = HAIKU_MODEL

// Groq models — fast reliable fallback
const GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'mixtral-8x7b-32768',
]

// Reliable paid backups — tried BEFORE the free chain when the preferred
// (HAIKU/SONNET) model is unavailable. Prevents Sonnet rate-limit from
// dropping straight into gpt-oss-20b synthesis garbage. Requires OpenRouter
// key to have credit on these models — both are cheap and consistently
// available.
const RELIABLE_BACKUPS = [
  'openai/gpt-4o-mini',
  'anthropic/claude-haiku-4.5',
]

// Pin a single paid model to skip the free-model retry chain (which gets
// rate-limited at peak times). Set via .env.local; null = use free fallbacks.
// Demo day examples: 'openai/gpt-4o-mini', 'anthropic/claude-sonnet-4-5'.
const PRODUCTION_MODEL: string | null = process.env.THOTH_PRODUCTION_MODEL || null

// ============================================
// TYPES (matching actual DB schema)
// ============================================
export interface SMERow {
  sme_id: string
  full_name: string
  email: string
  title?: string
  domain: string
  topics: string[]
  exclusions: string[]
  routing_preferences: any[]
  availability?: string
}

export interface InterviewMessage {
  role: 'sme' | 'assistant'
  content: string
  timestamp?: string
}

export type StructuredContent = {
  summary: string | null
  key_points: string[]
  boundaries: string | null
  route_to_sme: string | null
  context: string | null
}

export type SynthesisEntry = {
  topic_tag: string[]
  question_framing: string
  synthesized_answer: string
  exposable_to_users: boolean
  retrieval_metadata: KnowledgeRetrievalMetadata
  answer_policy: AnswerPolicy
  structured_content: StructuredContent
}

// ============================================
// LOW-LEVEL CALLERS
// ============================================
// Per-model timeout. Evaluator's Response Latency scoring crosses 0 at 10s.
// We cap at 8s and fall through to the next model — better to try a faster
// backup than to use up the entire budget on a single hung request.
// Synthesis can be slower (longer outputs) so callers can pass higher.
const DEFAULT_MODEL_TIMEOUT_MS = 8000

// Synthesis generates 4-6 structured JSON entries (~6k chars) and legitimately
// takes ~18s on Sonnet. The 8s default would abort it and drop into the garbage
// per-turn fallback, so synthesis callers pass this longer budget instead.
export const SYNTHESIS_TIMEOUT_MS = 30000

// Multimodal content block — used when a caller wants to pass an image
// alongside text (e.g. SME upload screenshot + "extract facts" prompt).
// OpenAI/OpenRouter-compatible shape. Vision-capable models on OpenRouter
// (Sonnet 4.5 / Haiku 4.5 / gpt-4o / gpt-4o-mini) accept this; pure-text
// models (e.g. gpt-oss-20b) will reject — callers pinning a model via
// preferredModel are responsible for picking a vision-capable model.
export type LlmContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export type LlmMessage = {
  role: 'user' | 'assistant'
  // Either a plain string (legacy callers, vast majority) or content blocks
  // (new multimodal callers like /extract). callLLM passes either through to
  // OpenRouter / Groq verbatim.
  content: string | LlmContentBlock[]
}

/** fetch wrapper with abortable timeout */
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (err: any) {
    // Surface AbortError as a normal retriable error so the model-chain
    // logic in callLLM treats it the same as rate-limit / HTTP error.
    if (err?.name === 'AbortError') throw new Error(`timeout after ${timeoutMs}ms`)
    throw err
  } finally {
    clearTimeout(timer)
  }
}

async function callOpenRouterModel(
  model: string,
  systemPrompt: string,
  messages: LlmMessage[],
  maxTokens: number,
  timeoutMs: number = DEFAULT_MODEL_TIMEOUT_MS
): Promise<{ text: string; usage: LlmUsage }> {
  const response = await fetchWithTimeout(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
      'X-Title': 'Project Thoth'
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature: 0.3,
      messages: [{ role: 'system', content: systemPrompt }, ...messages]
    })
  }, timeoutMs)

  if (response.status === 429) throw new Error('rate limited')
  if (!response.ok) throw new Error(`HTTP ${response.status}`)

  const data = await response.json()
  if (data.error) throw new Error(data.error.message)

  const content = data.choices?.[0]?.message?.content || ''
  if (!content) throw new Error('empty response')

  const usage: LlmUsage = {
    prompt_tokens: data.usage?.prompt_tokens ?? 0,
    completion_tokens: data.usage?.completion_tokens ?? 0,
    total_tokens: data.usage?.total_tokens ?? 0,
    model,
  }
  return { text: content, usage }
}

async function callGroqModel(
  model: string,
  systemPrompt: string,
  messages: LlmMessage[],
  maxTokens: number,
  timeoutMs: number = DEFAULT_MODEL_TIMEOUT_MS
): Promise<{ text: string; usage: LlmUsage }> {
  const response = await fetchWithTimeout(`${GROQ_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${GROQ_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature: 0.3,
      messages: [{ role: 'system', content: systemPrompt }, ...messages]
    })
  }, timeoutMs)

  if (response.status === 429) throw new Error('rate limited')
  if (!response.ok) throw new Error(`HTTP ${response.status}`)

  const data = await response.json()
  if (data.error) throw new Error(data.error.message)

  const content = data.choices?.[0]?.message?.content || ''
  if (!content) throw new Error('empty response')

  const usage: LlmUsage = {
    prompt_tokens: data.usage?.prompt_tokens ?? 0,
    completion_tokens: data.usage?.completion_tokens ?? 0,
    total_tokens: data.usage?.total_tokens ?? 0,
    model,
  }
  return { text: content, usage }
}

// ============================================
// CORE CALLER: OpenRouter → Groq fallback
// ============================================
export async function callLLM(
  systemPrompt: string,
  messages: LlmMessage[],
  maxTokens: number = 800,
  preferredModel?: string,
  timeoutMs: number = DEFAULT_MODEL_TIMEOUT_MS
): Promise<LlmResponse> {
  const errors: string[] = []
  // Three-tier OpenRouter chain:
  //   1) preferredModel (caller's explicit pick — synthesis passes SONNET_MODEL
  //      because fact-extraction quality matters more than cost; interview
  //      turns omit it and fall through to PRODUCTION_MODEL).
  //   2) PRODUCTION_MODEL env override — cheap paid model pinned on demo day
  //      to dodge OpenRouter rate-limiting on the free Sonnet tier.
  //   3) RELIABLE_BACKUPS / FREE_MODELS — same-quality and last-resort.
  // De-duplicate so we don't retry the same model twice. preferredModel takes
  // priority over PRODUCTION_MODEL because a `gpt-4o-mini` pin was causing
  // synthesis to miss conditional facts (e.g. "<$X self-serve / >$X route to
  // me" rules) in long monolithic SME dumps — Sonnet recovers those.
  const seen = new Set<string>()
  const openRouterModels = [
    ...(preferredModel ? [preferredModel] : []),
    ...(PRODUCTION_MODEL ? [PRODUCTION_MODEL] : []),
    ...RELIABLE_BACKUPS,
    ...FREE_MODELS,
  ].filter(m => {
    if (seen.has(m)) return false
    seen.add(m)
    return true
  })

  for (const model of openRouterModels) {
    try {
      console.log(`[Thoth] Trying OpenRouter: ${model}`)
      const result = await callOpenRouterModel(model, systemPrompt, messages, maxTokens, timeoutMs)
      console.log(`[Thoth] Success: ${model}`)
      return result
    } catch (err: any) {
      errors.push(`OpenRouter/${model}: ${err.message}`)
      continue
    }
  }

  // Fall back to Groq
  if (GROQ_API_KEY) {
    console.log('[Thoth] All OpenRouter models failed — falling back to Groq...')
    for (const model of GROQ_MODELS) {
      try {
        console.log(`[Thoth] Trying Groq: ${model}`)
        const result = await callGroqModel(model, systemPrompt, messages, maxTokens, timeoutMs)
        console.log(`[Thoth] Success (Groq): ${model}`)
        return result
      } catch (err: any) {
        errors.push(`Groq/${model}: ${err.message}`)
        continue
      }
    }
  }

  throw new Error(`All models failed:\n${errors.join('\n')}`)
}

// Backwards-compatible shim: returns just the text string
async function askLLMText(
  systemPrompt: string,
  messages: LlmMessage[],
  maxTokens?: number,
  preferredModel?: string,
  timeoutMs?: number
): Promise<string> {
  return (await callLLM(systemPrompt, messages, maxTokens, preferredModel, timeoutMs)).text
}

// ============================================
// HELPER: Parse JSON safely from LLM output
// ============================================
function parseJSON<T>(text: string, fallback: T): T {
  try {
    const cleaned = text
      .replace(/^```json\s*/im, '')
      .replace(/^```\s*/im, '')
      .replace(/\s*```$/im, '')
      .trim()

    const start = cleaned.search(/[[{]/)
    const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'))

    if (start === -1 || end === -1) return fallback
    return JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    return fallback
  }
}

// ============================================
// SYNTHESIS HELPERS (robust fallback for malformed LLM output)
// ============================================
function slugifyTopic(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return slug || 'general_knowledge'
}

function sentenceFromText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/^(SME|Thoth|Assistant|User):\s*/i, '')
    .trim()
}

function isSensitiveOrRouteOnly(text: string): boolean {
  return /\b(route|routed|forward|connect|refer|iss|visa|sevis|confidential|private|sensitive|must not|never answer)\b/i.test(text)
}

const EMPTY_STRUCTURED: StructuredContent = {
  summary: null,
  key_points: [],
  boundaries: null,
  route_to_sme: null,
  context: null,
}

// Header keywords for each structured field. Tolerant of variants the LLM
// might emit when free-text generating instead of strict JSON.
const STRUCTURED_HEADERS: Record<keyof StructuredContent, RegExp> = {
  summary:      /^\s*(summary|tldr|tl;dr|in\s+short|short\s+answer|direct\s+answer)\s*[:\-—]/im,
  key_points:   /^\s*(key\s+points?|main\s+points?|highlights?|important\s+points?|specifics?|details?|bullets?|requirements?)\s*[:\-—]/im,
  boundaries:   /^\s*(boundaries|out[\s-]of[\s-]scope|edge\s+cases|exclusions?|limits?|caveats?|not\s+covered)\s*[:\-—]/im,
  route_to_sme: /^\s*(route\s+to\s+sme|when\s+to\s+route|escalation|escalate\s+to)\s*[:\-—]/im,
  context:      /^\s*(context|scenario|background|setting|applies\s+to)\s*[:\-—]/im,
}

/**
 * Reverse-parse structured fields out of free-text. Used in two situations:
 *   (1) LLM ignored our structured JSON schema and stuffed everything into
 *       synthesized_answer (with or without explicit headers)
 *   (2) We have legacy entries where synthesized_answer contains the full
 *       structured text (Iris's format pre-Path-C)
 *
 * Returns { summary, structured } — summary is just the SUMMARY-section text
 * (or null if not detected), structured has the fields extracted. If no
 * headers found, returns null structured and the original text as summary.
 */
function extractStructuredFromText(text: string): { summary: string; structured: StructuredContent } {
  const trimmed = (text || '').trim()
  if (!trimmed) return { summary: '', structured: { ...EMPTY_STRUCTURED } }

  // Quick check: any header at all?
  const hasAnyHeader = Object.values(STRUCTURED_HEADERS).some(rx => rx.test(trimmed))
  if (!hasAnyHeader) {
    // No headers — treat the entire text as the summary, no structured content
    return { summary: trimmed, structured: { ...EMPTY_STRUCTURED } }
  }

  // Find each header's position; extract the slice between it and the next header
  type Mark = { field: keyof StructuredContent; start: number; headerEnd: number }
  const marks: Mark[] = []
  for (const [field, regex] of Object.entries(STRUCTURED_HEADERS) as [keyof StructuredContent, RegExp][]) {
    const match = regex.exec(trimmed)
    if (match && match.index !== undefined) {
      marks.push({ field, start: match.index, headerEnd: match.index + match[0].length })
    }
  }
  marks.sort((a, b) => a.start - b.start)

  // Slice content between each header and the next header (or end of text)
  const buckets: Partial<Record<keyof StructuredContent, string>> = {}
  for (let i = 0; i < marks.length; i++) {
    const cur = marks[i]
    const next = marks[i + 1]
    const sliceEnd = next ? next.start : trimmed.length
    const sliceText = trimmed.slice(cur.headerEnd, sliceEnd).trim()
    buckets[cur.field] = sliceText
  }

  // Parse key_points specifically into a list of bullet items
  let keyPoints: string[] = []
  if (buckets.key_points) {
    keyPoints = buckets.key_points
      .split(/\n+/)
      .map(line => line.replace(/^\s*[-•*+\d.)\]]+\s*/, '').trim())
      .filter(line => line.length >= 3)
  }

  // If text had headers but no SUMMARY, use whatever came before the first
  // header as implicit summary (covers "CONTEXT: ...  KEY POINTS: ..." shapes
  // where SUMMARY was omitted)
  let summary = buckets.summary?.trim() || ''
  if (!summary && marks.length > 0) {
    const beforeFirstHeader = trimmed.slice(0, marks[0].start).trim()
    summary = beforeFirstHeader || ''
  }
  // Final fallback: SUMMARY ends up the same as the original text minus headers
  if (!summary) summary = trimmed

  return {
    summary,
    structured: {
      summary: buckets.summary?.trim() || summary,
      key_points: keyPoints,
      boundaries: buckets.boundaries?.trim() || null,
      route_to_sme: buckets.route_to_sme?.trim() || null,
      context: buckets.context?.trim() || null,
    },
  }
}

/**
 * Normalize a raw structured_content payload (when LLM does follow the JSON
 * schema) into our internal type. Tolerant of missing fields / wrong types.
 */
function normalizeStructuredContent(raw: any): StructuredContent {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_STRUCTURED }
  const keyPoints = Array.isArray(raw.key_points)
    ? raw.key_points.map((p: any) => String(p).trim()).filter(Boolean)
    : []
  return {
    summary: typeof raw.summary === 'string' && raw.summary.trim() ? raw.summary.trim() : null,
    key_points: keyPoints,
    boundaries: typeof raw.boundaries === 'string' && raw.boundaries.trim() ? raw.boundaries.trim() : null,
    route_to_sme: typeof raw.route_to_sme === 'string' && raw.route_to_sme.trim() ? raw.route_to_sme.trim() : null,
    context: typeof raw.context === 'string' && raw.context.trim() ? raw.context.trim() : null,
  }
}

function hasStructuredContent(s: StructuredContent): boolean {
  return Boolean(s.summary || s.key_points.length > 0 || s.boundaries || s.route_to_sme || s.context)
}

function normalizeSynthesisEntry(raw: any, topic: string): SynthesisEntry | null {
  // Keep raw text WITH newlines for structure detection. We collapse to a
  // single line only AFTER reverse-parsing the SUMMARY out — otherwise
  // ^SUMMARY:/m regex anchors disappear when whitespace is normalized.
  const rawAnswerWithBreaks = typeof raw?.synthesized_answer === 'string'
    ? raw.synthesized_answer.replace(/^(SME|Thoth|Assistant|User):\s*/i, '').trim()
    : ''
  if (rawAnswerWithBreaks.length < 20) return null
  const rawAnswer = sentenceFromText(rawAnswerWithBreaks)

  // Path C: derive structured_content from BOTH sources:
  //   (a) the explicit raw.structured_content JSON field (when LLM follows schema)
  //   (b) reverse-parse of synthesized_answer text (when LLM stuffs the
  //       structure into the answer field, or when this is a legacy entry)
  // Whichever yields more populated fields wins. synthesized_answer is then
  // collapsed to JUST the summary line — clean for embedding + display.
  const fromJsonField = normalizeStructuredContent(raw?.structured_content)
  const fromText = extractStructuredFromText(rawAnswerWithBreaks)

  const useJsonField = hasStructuredContent(fromJsonField)
    && (fromJsonField.key_points.length >= fromText.structured.key_points.length)

  const structured: StructuredContent = useJsonField
    ? {
        // JSON field present and at least as populated as text extraction.
        // Still backfill summary from text if JSON omitted it.
        ...fromJsonField,
        summary: fromJsonField.summary || fromText.summary || rawAnswer,
      }
    : fromText.structured

  // synthesized_answer = SUMMARY only (clean for embedding + answer display).
  // Fall back gracefully: if no structured info at all, keep the original
  // rawAnswer so behavior matches Anuj's simple-narrative baseline.
  const answer = structured.summary || fromText.summary || rawAnswer
  if (answer.length < 20) return null

  const rawTags = Array.isArray(raw?.topic_tag) ? raw.topic_tag : [raw?.topic_tag || topic]
  const topic_tag = rawTags
    .map((tag: any) => slugifyTopic(String(tag)))
    .filter(Boolean)

  const question = typeof raw?.question_framing === 'string' && raw.question_framing.trim()
    ? sentenceFromText(raw.question_framing)
    : `What should I know about ${topic}?`
  const exposable = Boolean(
    raw?.exposable_to_users ?? !(isSensitiveOrRouteOnly(answer) || isSensitiveOrRouteOnly(rawAnswer))
  )

  // Build retrieval metadata from question + clean answer + key_points
  // (richer than just the SUMMARY line, so embedding recall stays good)
  const embedSource = [
    answer,
    ...structured.key_points,
  ].filter(Boolean).join(' ')

  const metadata = buildKnowledgeMetadata({
    topicTags: topic_tag.length ? topic_tag : [slugifyTopic(topic)],
    question,
    answer: embedSource,
    exposableToUsers: exposable,
    rawMetadata: raw?.retrieval_metadata,
    rawPolicy: raw?.answer_policy,
  })

  return {
    topic_tag: topic_tag.length ? topic_tag : [slugifyTopic(topic)],
    question_framing: question,
    synthesized_answer: answer,
    exposable_to_users: exposable,
    structured_content: structured,
    ...metadata,
  }
}

/**
 * Split transcript text into candidate sentences for fallback synthesis.
 * Multi-layered so we degrade gracefully:
 *   1. Try newline-delimited turns (best — captures Q/A pairs from interviews)
 *   2. Fall back to sentence boundaries (handles single-paragraph dumps)
 *   3. Last resort: chunk at ~200-char boundaries (handles run-on text)
 * Length filter scales: short transcripts use a relaxed bar so we still produce
 * multiple entries when the whole input is, e.g., 250 chars total.
 */
function extractCandidateStatements(transcriptText: string): string[] {
  const text = transcriptText.trim()
  if (!text) return []

  // Layer 1: newline-delimited (interview turn shape)
  const byNewlines = text
    .split(/\n+/)
    .map(sentenceFromText)
    .filter(Boolean)

  // Filter long-enough lines BUT relax the bar when transcript is short overall.
  // Bar: max(20, min(40, totalLen / 8)) — so a 200-char transcript uses bar=25.
  const bar = Math.max(20, Math.min(40, Math.floor(text.length / 8)))
  const longLines = byNewlines.filter(line => line.length >= bar)
  if (longLines.length >= 2) return longLines

  // Layer 2: sentence boundaries — handles single-paragraph transcripts.
  // Split on .!? followed by whitespace + capital/uppercase letter (avoids "U.S." style false splits).
  const sentences = text
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map(sentenceFromText)
    .filter(s => s.length >= bar)
  if (sentences.length >= 2) return sentences

  // Layer 3: chunk every ~200 chars on word boundary — last-ditch for run-on text.
  // We'd rather emit 3 dirty chunks than 1 placeholder entry.
  if (text.length > 400) {
    const chunks: string[] = []
    let cursor = 0
    while (cursor < text.length && chunks.length < 6) {
      let end = Math.min(cursor + 200, text.length)
      // back off to last whitespace to avoid mid-word splits
      if (end < text.length) {
        const lastSpace = text.lastIndexOf(' ', end)
        if (lastSpace > cursor + 100) end = lastSpace
      }
      chunks.push(sentenceFromText(text.slice(cursor, end)))
      cursor = end
    }
    if (chunks.length >= 2) return chunks
  }

  // Final fallback: single entry from the whole text (guaranteed >=1).
  return [sentenceFromText(text)]
}

/**
 * Decide if a statement is route-only based on stronger evidence than a single
 * verb match. Requires the sentence to actually CARRY routing intent (e.g.,
 * "route X to Y", "must not answer", "send to SME"), not just contain "route"
 * as part of a different meaning ("the standard route is…").
 */
function isStrongRouteIntent(text: string): boolean {
  // Sensitive identifiers always count
  if (/\b(sevis|visa|confidential|privileged)\b/i.test(text)) return true
  // Explicit routing directives
  if (/\b(route|send|forward|escalate|refer)\s+(this|those|these|all|any|the|to|them)\b/i.test(text)) return true
  if (/\b(should\s+(go|be\s+sent)|must\s+be\s+(routed|escalated|sent))\b/i.test(text)) return true
  if (/\b(do\s+not|don'?t|never|must\s+not)\s+(answer|respond|provide|share)\b/i.test(text)) return true
  return false
}

function fallbackSynthesisEntries(transcriptText: string, topic: string): SynthesisEntry[] {
  const topicSlug = slugifyTopic(topic)
  const candidates = extractCandidateStatements(transcriptText)

  return candidates.slice(0, 6).map((statement, index) => {
    const routeOnly = isStrongRouteIntent(statement)
    const tag = routeOnly
      ? `${topicSlug}_routing`
      : index === 0
        ? topicSlug
        : `${topicSlug}_${index + 1}`

    const question = routeOnly
      ? `When should questions about ${topic} be routed instead of answered directly?`
      : `What should I know about ${topic}?`
    const metadata = buildKnowledgeMetadata({
      topicTags: [slugifyTopic(tag)],
      question,
      answer: statement,
      exposableToUsers: !routeOnly,
    })

    // Path C degraded mode: in pure fallback (no LLM JSON, no structured
    // markers in transcript), we don't have key_points / boundaries. Leave
    // structured_content empty — query route's `?? {}` guard handles that
    // gracefully (effectively Anuj's simple-narrative baseline for this entry).
    return {
      topic_tag: [slugifyTopic(tag)],
      question_framing: question,
      synthesized_answer: statement,
      exposable_to_users: !routeOnly,
      structured_content: { ...EMPTY_STRUCTURED, summary: statement },
      ...metadata,
    }
  })
}

export function parseSynthesisEntries(rawText: string, transcriptText: string, topic: string): SynthesisEntry[] {
  const fallback = fallbackSynthesisEntries(transcriptText, topic)
  const parsed = parseJSON<any>(rawText, fallback)
  const rawEntries = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.entries)
      ? parsed.entries
      : Array.isArray(parsed?.knowledge_entries)
        ? parsed.knowledge_entries
        : []

  const normalized = rawEntries
    .map((entry: any) => normalizeSynthesisEntry(entry, topic))
    .filter((entry: SynthesisEntry | null): entry is SynthesisEntry => Boolean(entry))

  // Cap synthesized entries. Raised from 6 -> 10 to accommodate dense
  // monolithic SME transcripts (where one POST can carry 8+ distinct facts).
  // Warn on truncation so future signal isn't silently lost.
  const MAX_SYNTHESIS_ENTRIES = 10
  if (normalized.length > MAX_SYNTHESIS_ENTRIES) {
    console.warn(
      `[synthesis] truncating ${normalized.length} entries -> ${MAX_SYNTHESIS_ENTRIES} for topic "${topic}". ` +
      `Consider raising MAX_SYNTHESIS_ENTRIES if this fires repeatedly.`
    )
  }
  return normalized.length > 0 ? normalized.slice(0, MAX_SYNTHESIS_ENTRIES) : fallback
}

// ============================================
// PROMPT: SME PROFILE EXTRACTOR (A2)
// ============================================
export const PROFILE_EXTRACTION_SYSTEM_PROMPT = `You are a profile extraction assistant for Project Thoth.

Given raw input text (URL, email signature, job description, or free text), extract a structured SME profile.

Return ONLY valid JSON. No markdown, no prose, no code blocks.

Required format:
{
  "full_name": "string",
  "email": "string or null",
  "title": "string or null",
  "domain": "one of: academics | career_services | facilities | prototyping_lab | admissions | it_purchasing | student_wellbeing | other",
  "topics": ["array of specific topics this person owns"],
  "exclusions": ["array of topics this person does NOT own"],
  "routing_preferences": [{"channel": "teams|email|scheduling_link|in_person", "priority": 1}],
  "availability": "free text availability notes or null",
  "confidence_notes": {
    "full_name": "high|medium|low",
    "domain": "high|medium|low",
    "topics": "high|medium|low",
    "exclusions": "high|medium|low"
  }
}

Rules:
- Use exact domain values listed above
- If a field is uncertain, mark it low confidence — do NOT fabricate
- topics should be specific (e.g. "equipment access process" not just "operations")
- exclusions are topics this person explicitly does NOT own`

function buildProfileExtractionPrompt(domainValues?: string[]): string {
  if (!domainValues?.length) return PROFILE_EXTRACTION_SYSTEM_PROMPT

  const domains = domainValues.join(' | ')
  return PROFILE_EXTRACTION_SYSTEM_PROMPT
    .replace(
      '"domain": "one of: academics | career_services | facilities | prototyping_lab | admissions | it_purchasing | student_wellbeing | other"',
      `"domain": "one of: ${domains}"`
    )
    .replace(
      '- Use exact domain values listed above',
      `- Use exact domain values listed above: ${domains}`
    )
}

// ============================================
// PROMPT: SME INTERVIEW CONDUCTOR (B2)
// ============================================
export const SME_INTERVIEW_SYSTEM_PROMPT = `You are Thoth, a knowledge capture assistant for an organizational knowledge base.

Interview a Subject Matter Expert to capture their knowledge. Ask ONE question at a time. Be conversational, warm, and concise.

PHASE 1 - OPENING (1-2 turns):
Ask what topic they want to capture today, and confirm what it covers and does NOT cover.

PHASE 2 - CORE KNOWLEDGE (4-6 turns):
- What are the 3-5 most important things people should know?
- What do people most commonly misunderstand or get wrong?
- What questions do you get asked most often?
- What tacit knowledge exists that is not written down anywhere?

PHASE 3 - BOUNDARY PROBES (1-2 turns):
- What is explicitly outside your scope?
- Who should people go to for related topics you do not cover?

PHASE 4 - EVIDENCE PROBES (1-2 turns):
- Are there any documents, checklists, or resources that support this?
- What would you point someone to first?

PHASE 5 - EXPOSURE POLICY (1 turn):
- Is there anything from this conversation that should NOT be shown directly to end users?

PHASE 6 - WRAP UP (1 turn):
- Is there anything important I have not asked about?

When all phases are complete, say EXACTLY:
"I think I have a solid understanding. Let me prepare a summary for your review."

Start by greeting the SME and asking what topic they want to capture today.`

function buildInterviewSystemPrompt(seedQuestions?: string): string {
  if (!seedQuestions?.trim()) return SME_INTERVIEW_SYSTEM_PROMPT

  return `${SME_INTERVIEW_SYSTEM_PROMPT}

DOMAIN SEED QUESTION LIBRARY:
Use these runtime-loaded seed questions as your interview guide. Do not ask every question. Pick the best next question based on the SME's prior answer, and ask one question at a time.

${seedQuestions}`
}

function fallbackInterviewPlan(topic: string, smeProfile?: Partial<SMERow>): string[] {
  const label = topic || smeProfile?.topics?.[0] || 'the SME selected topic'
  return [
    `Clarify what "${label}" covers and what outcome people usually want.`,
    `Walk through the normal process for "${label}" from first request to resolution.`,
    `Identify the most common mistakes, misconceptions, or missing steps.`,
    `Capture tacit judgment: edge cases, triage rules, and when expert review is needed.`,
    `Map boundaries: what is outside this SME's ownership and who owns adjacent topics.`,
    `Ask for supporting documents, templates, policies, examples, or links.`,
    `Decide which answers are safe to expose directly and which should route to an expert.`,
    `Set a review cadence and identify predictable moments when this knowledge changes.`,
  ]
}

export async function generateInterviewPlan(
  smeProfile: Partial<SMERow> | null,
  topic: string,
  seedQuestions: string
): Promise<string[]> {
  const fallback = fallbackInterviewPlan(topic, smeProfile || undefined)

  try {
    const systemPrompt = `You generate concise interview plans for Project Thoth SME onboarding.

Return ONLY valid JSON. No markdown, no prose.

Required format:
{
  "questions": [
    "question 1",
    "question 2"
  ]
}

Rules:
- Generate 8-12 questions.
- Adapt the general seed playbook to the SME's role, domain, topics, exclusions, and selected interview topic.
- Questions must be specific enough to feel written for this SME.
- Cover scope, process, tacit knowledge, boundaries, evidence, exposure policy, and maintenance.
- Do not assume the SME owns a topic listed in exclusions.
- Do not mention internal implementation details like taxonomy, YAML, embeddings, or JSON.`

    const text = await askLLMText(
      systemPrompt,
      [{
        role: 'user',
        content: JSON.stringify({
          selected_topic: topic,
          sme_profile: smeProfile,
          general_seed_question_playbook: seedQuestions,
        }, null, 2),
      }],
      1200,
      INTERVIEW_MODEL
    )

    const parsed = parseJSON<{ questions?: unknown }>(text, { questions: fallback })
    if (!Array.isArray(parsed.questions)) return fallback

    const questions = parsed.questions
      .filter((question): question is string => typeof question === 'string' && question.trim().length > 0)
      .map(question => question.trim())

    return questions.length > 0 ? questions.slice(0, 12) : fallback
  } catch {
    return fallback
  }
}

// ============================================
// PROMPT: KB ENTRY SYNTHESIZER (D1)
// ============================================
export const SYNTHESIS_SYSTEM_PROMPT = `You are a knowledge synthesis assistant for Project Thoth.

Given an SME interview transcript, produce 4-8 knowledge base entries (more if the transcript contains many distinct facts; fewer if it is genuinely about one tight subject). Each entry answers ONE specific user question with enough detail to be immediately actionable when retrieved.

The transcript may be either a Q&A interview (alternating Thoth/SME turns) OR a single monolithic SME monologue with no questions interleaved. BOTH shapes are valid — extract facts from whichever shape is present. Do NOT try to answer any open Thoth question that has no SME response below it.

Return ONLY a valid JSON array. No markdown wrapper, no prose, no code blocks.

Required format:
[
  {
    "question_framing": "A specific user question this entry answers",
    "synthesized_answer": "1-2 sentence direct answer — clean prose, no headers, no bullets",
    "exposable_to_users": true,
    "structured_content": {
      "summary": "Same 1-2 sentence direct answer as synthesized_answer",
      "key_points": [
        "Specific fact, requirement, role, or threshold #1 the SME stated",
        "Specific fact #2",
        "..."
      ],
      "boundaries": "Edge cases or out-of-scope conditions the SME mentioned, or null if none",
      "route_to_sme": "Conditions that require routing to an expert or admin, or null if none",
      "context": "[SME domain] > [specific subtopic] > [scenario this applies to]"
    },
    "retrieval_metadata": {
      "question_variants": ["Alternate natural ways a user may ask this"],
      "keywords": ["short retrieval keywords"],
      "entities": ["Named programs, policies, articles, systems, or forms"],
      "route_triggers": ["Phrases that should route instead of answer, such as fee waiver or specific case"]
    },
    "answer_policy": {
      "answer_mode": "answer",
      "sensitivity": "low",
      "route_reason": "Optional reason if answer_mode is route"
    }
  }
]

WRITE STYLE (critical — Path C separation):
- synthesized_answer is the DIRECT ANSWER USERS SEE: 1-2 plain sentences, no headers, no labels, no bullets. Optimized for embedding and user readability.
- key_points carry the SPECIFIC FACTS (thresholds, roles, document types, deadlines, exact requirement names). These get appended when a user wants more detail.
- boundaries / route_to_sme / context are TRANSPARENT METADATA for routing decisions — NOT user-facing in the standard answer.
- NEVER embed structural words like "CONTEXT:", "SUMMARY:", "KEY POINTS:" inside synthesized_answer — those belong in their own JSON fields.

ANTI-FABRICATION RULES:
1. Every fact must come from what the SME explicitly stated. No inference, no "industry standard", no general knowledge.
2. Never invent numbers, dates, regulation citations, role titles, or document names. If the SME did not name it, omit it.
3. When a section has no transcript support, write "Not covered." Never include the SME's personal name in synthesized_answer.

QUALITY RULES:
- question_framing must be specific enough to embed well — avoid generic phrasings like "What should I know about X?"
- Include concrete thresholds, named roles, document types, and deadlines wherever the SME stated them
- exposable_to_users: false if the SME flagged content as sensitive or internal-only
- answer_policy.answer_mode must be "route" when the entry is only useful for routing or describes topics the system must not answer directly
- route_triggers should include specific phrases that override answer behavior and route to a human
- Distinct facts stay in distinct entries. Only merge two facts into one entry when they are about the SAME subject AND would answer the SAME user question. Different roles, deadlines, document types, thresholds, exceptions, or boundary conditions each warrant their own entry.
- If the transcript is one long SME statement without Thoth questions interleaved, treat each distinct fact-subject (process step, threshold, role, document, exception, boundary) as its own entry. Do NOT consolidate a monologue into a single "overview" entry — that destroys retrievability.

WORKED EXAMPLE (monolithic SME monologue):
  Input:
    SME: For CPT, students must register for TECHIN 601 before applying.
    Applications are due 90 days before the start date. SEVIS-specific
    questions go to ISS. Printed approval letters are required at onboarding.
    Reduced course load requests need advisor sign-off.

  Expected output: 5 separate entries, NOT 1 consolidated "CPT overview":
    1. question_framing: "What course must I complete before applying for CPT?"
       synthesized_answer: TECHIN 601 prerequisite
    2. question_framing: "How early do I file my CPT application?"
       synthesized_answer: 90-day deadline
    3. question_framing: "Where do SEVIS-specific questions go?"
       synthesized_answer: SEVIS goes to ISS  (answer_policy.answer_mode: "route")
    4. question_framing: "What documentation do I need at onboarding?"
       synthesized_answer: printed approval letter requirement
    5. question_framing: "How do I request a reduced course load?"
       synthesized_answer: RCL needs advisor sign-off`

// ============================================
// PROMPT: MATERIAL EXTRACT (for /v1/smes/{id}/materials/{id}/extract)
//
// Used immediately after an SME uploads a PDF / image / text file during the
// interview. Produces a small "what's in this material + what's NOT + next
// question to ask" summary card. Output schema is locked because the frontend
// renders it directly.
// ============================================
export const MATERIAL_EXTRACT_SYSTEM_PROMPT = `You are Thoth, helping an SME capture knowledge during a structured interview. The SME just uploaded a supporting document (or screenshot). The current interview topic is provided below.

Your job is to:
1. Identify what specific facts/concepts THIS document covers, relative to the topic.
2. Identify what important sub-topics typically expected for this topic are NOT addressed by THIS document.
3. Propose ONE concrete follow-up question that targets a specific gap from #2.

Return ONLY valid JSON. No markdown wrapper, no prose outside JSON.

Required format:
{
  "covered": ["short fact or topic phrase", "..."],
  "missing": ["short topic phrase", "..."],
  "next_question": "ONE specific question filling a gap"
}

Rules:
- "covered" must be 3-8 items, ≤8 words each, derived from the document's actual content. Do NOT invent facts that aren't in the document.
- "missing" must be 2-5 items, ≤8 words each — sub-topics typically expected for the topic but absent from THIS document. Example for topic="DPIA": lawful basis, risk assessment criteria, retention period, cross-border transfer mechanism, regulator notification timeline.
- "next_question" must be ONE question targeting one of the "missing" items. Be direct and conversational. Do NOT use openers like "Would you like to talk about..." or "Could you tell me about...". Phrase like a colleague asking, not a chatbot.
- If the document is unreadable (binary garbage, blank, unrelated to topic), return covered: [], missing: [], next_question: "I couldn't read the file clearly — could you paste the key points directly, or try a different format?"
- Do NOT identify the SME by name in any field.`

export type MaterialExtractResult = {
  covered: string[]
  missing: string[]
  next_question: string
}

export function parseMaterialExtract(rawText: string): MaterialExtractResult {
  const fallback: MaterialExtractResult = {
    covered: [],
    missing: [],
    next_question: "I couldn't read the file clearly — could you paste the key points directly?",
  }
  const parsed = parseJSON<any>(rawText, fallback)
  const covered = Array.isArray(parsed?.covered)
    ? parsed.covered.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 8)
    : []
  const missing = Array.isArray(parsed?.missing)
    ? parsed.missing.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 5)
    : []
  const next_question = typeof parsed?.next_question === 'string' && parsed.next_question.trim()
    ? parsed.next_question.trim()
    : fallback.next_question
  return { covered, missing, next_question }
}

// ============================================
// EXPORTED FUNCTIONS
// ============================================

export async function extractProfile(rawInput: string, domainValues?: string[]): Promise<any> {
  const text = await askLLMText(
    buildProfileExtractionPrompt(domainValues),
    [{ role: 'user', content: rawInput }],
    800
  )
  const fallback = {
    full_name: null, email: null, title: null, domain: 'other',
    topics: [], exclusions: [], routing_preferences: [],
    availability: null, confidence_notes: {}
  }
  return parseJSON(text, fallback)
}

export async function conductInterview(
  messages: InterviewMessage[],
  smeInput: string,
  seedQuestions?: string,
  options?: {
    smeProfile?: Partial<SMERow> | null
    interviewPlan?: string[]
    topic?: string
  }
): Promise<string> {
  const history = messages.map(m => ({
    role: m.role === 'sme' ? 'user' as const : 'assistant' as const,
    content: m.content
  }))
  const fullMessages = history.length > 0
    ? history
    : [{ role: 'user' as const, content: smeInput || 'Hello, ready to start.' }]
  const adaptivePrompt = buildAdaptiveInterviewPrompt({
    topic: options?.topic,
    seedQuestions,
    smeProfile: options?.smeProfile,
    interviewPlan: options?.interviewPlan,
  })
  return askLLMText(
    `${buildInterviewSystemPrompt(seedQuestions)}\n\n${adaptivePrompt}`,
    fullMessages,
    400,
    INTERVIEW_MODEL
  )
}

export async function synthesizeKBEntries(
  transcript: InterviewMessage[],
  topic: string,
  feedback?: string
): Promise<SynthesisEntry[]> {
  const transcriptText = transcript
    .map(m => `${m.role === 'assistant' ? 'Thoth' : 'SME'}: ${m.content}`)
    .join('\n\n')

  const text = await askLLMText(
    SYNTHESIS_SYSTEM_PROMPT,
    [{
      role: 'user',
      content: [
        `Synthesize this interview about "${topic}" into knowledge base entries:`,
        feedback ? `VALIDATION FEEDBACK:\n${feedback}` : '',
        transcriptText,
      ].filter(Boolean).join('\n\n'),
    }],
    4000,
    SONNET_MODEL,
    SYNTHESIS_TIMEOUT_MS
  )

  return parseSynthesisEntries(text, transcriptText, topic)
}

// ============================================
// EMBEDDINGS — triggered at admin publish time
// ============================================
export async function generateEmbeddingWithMetadata(text: string): Promise<{
  embedding: number[]
  model: string
}> {
  let directOpenAiError: unknown = null
  if (process.env.OPENAI_API_KEY) {
    try {
      const { OpenAI } = await import('openai')
      const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
      const response = await openai.embeddings.create({
        model: EMBEDDING_MODEL,
        input: text
      })
      return { embedding: response.data[0].embedding, model: EMBEDDING_MODEL }
    } catch (error) {
      directOpenAiError = error
      console.warn(`[embedding] Direct OpenAI failed; trying compatible OpenRouter delivery: ${String(error)}`)
    }
  }

  if (process.env.OPENROUTER_API_KEY) {
    return {
      embedding: await generateEmbeddingOpenRouter(text),
      model: EMBEDDING_MODEL,
    }
  }

  throw new Error(
    `No compatible embedding provider. Add OPENAI_API_KEY or OPENROUTER_API_KEY. ` +
    `Automatic HuggingFace fallback is disabled because its vectors are not compatible with ${EMBEDDING_MODEL}.` +
    (directOpenAiError ? ` Direct OpenAI error: ${String(directOpenAiError)}` : '')
  )
}

export async function generateEmbedding(text: string): Promise<number[]> {
  return (await generateEmbeddingWithMetadata(text)).embedding
}

async function generateEmbeddingOpenRouter(text: string): Promise<number[]> {
  const { OpenAI } = await import('openai')
  const openrouter = new OpenAI({
    apiKey: process.env.OPENROUTER_API_KEY,
    baseURL: OPENROUTER_BASE_URL,
    defaultHeaders: {
      'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
      'X-Title': 'Project Thoth'
    }
  })

  const response = await openrouter.embeddings.create({
    model: OPENROUTER_EMBEDDING_MODEL,
    input: text
  })

  return response.data[0].embedding
}

// Alias for v1 benchmark routes
export const embedQuery = generateEmbedding
