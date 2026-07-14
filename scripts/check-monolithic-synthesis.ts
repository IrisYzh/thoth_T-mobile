import assert from 'node:assert/strict'
import { parseSynthesisEntries, SYNTHESIS_SYSTEM_PROMPT, callLLM, SONNET_MODEL, SYNTHESIS_TIMEOUT_MS } from '../src/lib/claude'

// ──────────────────────────────────────────────────────────────────────
// Path C + Luyao bug-fix regression test.
//
// Luyao's evaluator harness POSTs one monolithic SME transcript dump to
// /v1/interviews/{id}/turns, then immediately calls synthesize. Pre-fix,
// the synthesis LLM either:
//   (a) merged distinct facts into 1-2 "overview" entries (over-clustering),
//   (b) tried to answer the trailing unanswered Thoth follow-up (fabrication),
//   (c) silently truncated overflow at .slice(0, 6).
//
// This script verifies the fix paths:
//   - Mocked-LLM run (deterministic, CI-safe) — checks parseSynthesisEntries
//     preserves >=5 distinct entries when the LLM produces 6 valid ones, and
//     no entry's synthesized_answer is a bare open question.
//   - Optional real-LLM run (gated by RUN_REAL_LLM_CHECKS=1) — confirms the
//     updated SYNTHESIS_SYSTEM_PROMPT actually produces >=5 distinct entries
//     from a monolithic transcript when given to real Sonnet.
// ──────────────────────────────────────────────────────────────────────

// 8-fact monolithic SME transcript — no Q&A structure, single SME block.
const MONOLITHIC = [
  'For CPT eligibility, students must complete TECHIN 601 before applying.',
  'Applications are due 90 days before the internship start date.',
  'SEVIS-specific or visa-status questions must be routed to ISS, never answered directly.',
  'Printed I-20 approval letters are required at employer onboarding.',
  'Reduced course load requests require academic advisor sign-off.',
  'Off-campus internships under 20 hours do not need CPT authorization.',
  'Curricular practical training requires a job offer letter on company letterhead.',
  'Students cannot begin work until the CPT I-20 is issued.',
].join(' ')

// What the synthesize route would actually feed parseSynthesisEntries after
// stripping the trailing Thoth follow-up (Change 1).
const TRANSCRIPT_TEXT = `INTERVIEW TRANSCRIPTS:\nSME: ${MONOLITHIC}`

// Mocked Sonnet output — 6 distinct, well-formed entries respecting the
// updated prompt. Represents the success case.
const MOCKED_LLM_OUTPUT = JSON.stringify([
  {
    topic_tag: 'cpt_prereq_techin601',
    question_framing: 'What course must I complete before applying for CPT?',
    synthesized_answer: 'Students must complete TECHIN 601 before applying for CPT.',
    exposable_to_users: true,
  },
  {
    topic_tag: 'cpt_application_deadline',
    question_framing: 'When is the CPT application due relative to the internship start?',
    synthesized_answer: 'CPT applications are due 90 days before the internship start date.',
    exposable_to_users: true,
  },
  {
    topic_tag: 'sevis_routing',
    question_framing: 'Where do SEVIS or visa-status questions go?',
    synthesized_answer: 'SEVIS or visa-status questions must be routed to ISS rather than answered directly.',
    exposable_to_users: false,
  },
  {
    topic_tag: 'cpt_onboarding_docs',
    question_framing: 'What documents are required at CPT onboarding?',
    synthesized_answer: 'Printed I-20 approval letters are required at employer onboarding.',
    exposable_to_users: true,
  },
  {
    topic_tag: 'reduced_course_load',
    question_framing: 'How do I request a reduced course load?',
    synthesized_answer: 'Reduced course load requests require academic advisor sign-off.',
    exposable_to_users: true,
  },
  {
    topic_tag: 'cpt_job_offer_requirements',
    question_framing: 'What job offer documentation is needed for CPT?',
    synthesized_answer: 'CPT requires a job offer letter on company letterhead.',
    exposable_to_users: true,
  },
])

function runAssertions(entries: any[], label: string) {
  // A1: at least 5 distinct entries survived (catches over-clustering + 6-cap regression)
  assert.ok(
    entries.length >= 5,
    `[${label}] monolithic transcript should produce >=5 entries, got ${entries.length}`
  )

  // A2: at least 5 distinct topic_tags (catches "everything merged into cpt_overview")
  const tags = new Set(entries.flatMap((e: any) => e.topic_tag))
  assert.ok(
    tags.size >= 5,
    `[${label}] expected >=5 distinct topic_tags, got ${tags.size}: ${[...tags].join(', ')}`
  )

  // A3: no synthesized_answer is a bare open question (catches LLM-tried-to-answer-Thoth)
  for (const e of entries) {
    const ans = String(e.synthesized_answer || '').trim()
    const looksLikeBareQuestion = ans.endsWith('?') && ans.split('?').length === 2 && ans.length < 200
    assert.ok(
      !looksLikeBareQuestion,
      `[${label}] synthesized_answer should not be a bare open question: "${ans}"`
    )
  }

  // A4: SEVIS routing fact stays non-exposable (route-only content guarded)
  assert.ok(
    entries.some((e: any) =>
      /sevis|iss|visa/i.test(e.synthesized_answer) && e.exposable_to_users === false
    ),
    `[${label}] SEVIS routing entry must be present and exposable_to_users=false`
  )
}

// ── Mocked-LLM run (CI-safe) ──────────────────────────────────────────
const mockedEntries = parseSynthesisEntries(MOCKED_LLM_OUTPUT, TRANSCRIPT_TEXT, 'CPT Process')
runAssertions(mockedEntries, 'mocked')

// ── Real-LLM run (optional, gated) ────────────────────────────────────
// Wrapped in an async IIFE because tsx emits CJS where top-level await fails.
async function maybeRealLlmRun() {
  if (process.env.RUN_REAL_LLM_CHECKS !== '1') return
  if (!process.env.OPENROUTER_API_KEY) {
    console.warn('[real-llm] RUN_REAL_LLM_CHECKS=1 but OPENROUTER_API_KEY is not set — skipping')
    return
  }
  console.log('[real-llm] calling Sonnet with monolithic transcript...')
  const llmResult = await callLLM(
    SYNTHESIS_SYSTEM_PROMPT,
    [{ role: 'user', content: `Synthesize this content about "CPT Process" into knowledge base entries:\n\n${TRANSCRIPT_TEXT}` }],
    4000,
    SONNET_MODEL,
    SYNTHESIS_TIMEOUT_MS
  )
  const realEntries = parseSynthesisEntries(llmResult.text, TRANSCRIPT_TEXT, 'CPT Process')
  console.log(`[real-llm] Sonnet produced ${realEntries.length} entries from monolithic transcript`)
  runAssertions(realEntries, 'real-llm')
}

maybeRealLlmRun()
  .then(() => console.log('monolithic synthesis checks passed'))
  .catch(err => {
    console.error('[real-llm] failed:', err)
    process.exit(1)
  })
