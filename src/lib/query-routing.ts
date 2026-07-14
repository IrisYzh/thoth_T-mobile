type SmeCandidate = {
  full_name?: string
  email?: string
  domain?: string
  topics?: unknown
  exclusions?: unknown
  routing_preferences?: unknown
}

type RouteTarget = {
  type: 'sme' | 'admin'
  sme_name: string | null
  sme_email: string | null
  specialization: string
  reason: string
}

type DeterministicRoute = {
  decision: 'routing'
  routed_to: RouteTarget[]
}

const STOP_WORDS = new Set([
  'a', 'about', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'coordinate',
  'coordinates', 'do', 'does', 'for', 'from', 'handle', 'handles', 'how', 'i',
  'in', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our', 'should', 'that',
  'the', 'this', 'to', 'we', 'what', 'when', 'where', 'who', 'with', 'you',
  'your',
])

const GENERIC_QUESTIONS = [
  /^can you help me\??$/i,
  /^help(?: me)?\??$/i,
  /^tell me more\.?$/i,
  /^what'?s the process\??$/i,
]

function normalizeList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map(item => String(item || '').trim()).filter(Boolean)
}

function tokens(value: string): Set<string> {
  return new Set(value
    .toLowerCase()
    .replace(/[_/-]/g, ' ')
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(token => token.length > 2 && !STOP_WORDS.has(token)))
}

function overlap(left: Set<string>, right: Set<string>): number {
  let count = 0
  for (const token of left) if (right.has(token)) count++
  return count
}

function allPresent(query: Set<string>, phrase: string): boolean {
  const phraseTokens = tokens(phrase)
  return phraseTokens.size > 0 && overlap(query, phraseTokens) === phraseTokens.size
}

function exclusionMatches(query: Set<string>, exclusion: string): boolean {
  const exclusionTokens = tokens(exclusion)
  if (!exclusionTokens.size) return false
  return overlap(query, exclusionTokens) / exclusionTokens.size >= 0.6
}

export function resolveDeterministicRoute(
  question: string,
  smes: SmeCandidate[]
): DeterministicRoute | null {
  const cleanQuestion = question.trim()
  if (!cleanQuestion || GENERIC_QUESTIONS.some(pattern => pattern.test(cleanQuestion))) return null

  const queryTokens = tokens(cleanQuestion)
  if (!queryTokens.size) return null

  const scored = smes.map(sme => {
    const topics = normalizeList(sme.topics)
    const exclusions = normalizeList(sme.exclusions)
    const preferences = normalizeList(sme.routing_preferences)
    const excludedBy = exclusions.find(exclusion => exclusionMatches(queryTokens, exclusion))

    let score = 0
    const matchedTopics: string[] = []
    for (const topic of topics) {
      const topicTokens = tokens(topic)
      const topicOverlap = overlap(queryTokens, topicTokens)
      if (topicOverlap > 0) score += topicOverlap * 2
      if (allPresent(queryTokens, topic)) {
        score += 6
        matchedTopics.push(topic)
      } else if (topicOverlap > 0) {
        matchedTopics.push(topic)
      }
    }

    const domain = String(sme.domain || '').trim()
    if (domain && allPresent(queryTokens, domain)) score += 3

    const preferenceMatch = preferences.find(preference => overlap(queryTokens, tokens(preference)) >= 2)
    if (preferenceMatch) score -= 1

    return { sme, topics, score: excludedBy ? -1 : score, matchedTopics, excludedBy, preferenceMatch }
  })
    .filter(match => match.score >= 4)
    .sort((a, b) => b.score - a.score || String(a.sme.full_name || '').localeCompare(String(b.sme.full_name || '')))

  if (!scored.length) return null

  const best = scored[0].score
  const selected = scored.filter(match => match.score >= best - 2).slice(0, 3)

  return {
    decision: 'routing',
    routed_to: selected.map(match => ({
      type: 'sme',
      sme_name: match.sme.full_name || null,
      sme_email: match.sme.email || null,
      specialization: match.matchedTopics.slice(0, 3).join(', ') || match.sme.domain || 'General',
      reason: match.matchedTopics.length
        ? `Stored SME topics match: ${match.matchedTopics.slice(0, 3).join(', ')}.`
        : `Stored SME domain matches: ${match.sme.domain || 'General'}.`,
    })),
  }
}
