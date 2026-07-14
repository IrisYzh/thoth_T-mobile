type QueryTurn = {
  question?: string
  answer?: string
}

type KbCandidate = {
  topic_tag?: string | string[]
  question_framing?: string
  synthesized_answer?: string
  exposable_to_users?: boolean
  similarity?: number
  [key: string]: any
}

type RankedCandidate<T extends KbCandidate> = T & {
  hybrid_score: number
  lexical_score: number
  topic_score: number
}

const STOP_WORDS = new Set([
  'a', 'about', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'can',
  'do', 'does', 'for', 'from', 'get', 'have', 'how', 'i', 'if', 'in', 'is',
  'it', 'me', 'my', 'need', 'of', 'on', 'or', 'our', 'should', 'that', 'the',
  'this', 'to', 'we', 'what', 'when', 'where', 'who', 'why', 'with', 'you',
  'your',
])

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[_-]/g, ' ')
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(token => token.length > 2 && !STOP_WORDS.has(token))
}

function uniqueTokens(text: string): Set<string> {
  return new Set(tokenize(text))
}

function topicText(entry: KbCandidate): string {
  const raw = entry.topic_tag
  return Array.isArray(raw) ? raw.join(' ') : String(raw || '')
}

function candidateText(entry: KbCandidate): string {
  return [
    topicText(entry),
    entry.question_framing || '',
    entry.synthesized_answer || '',
  ].join(' ')
}

function overlapScore(queryTokens: Set<string>, candidateTokens: Set<string>): number {
  if (!queryTokens.size || !candidateTokens.size) return 0
  let overlap = 0
  queryTokens.forEach(token => {
    if (candidateTokens.has(token)) overlap++
  })
  return overlap / queryTokens.size
}

function buildQueryText(question: string, recentTurns: QueryTurn[]): string {
  const context = recentTurns
    .slice(-2)
    .flatMap(turn => [turn.question || '', turn.answer || ''])
    .join(' ')
  return `${context} ${question}`
}

export function shouldFallbackToApprovedKb(
  candidates: KbCandidate[],
  answerable: boolean
): boolean {
  return !answerable && candidates.length === 0
}

export function rankHybridKbResults<T extends KbCandidate>(
  candidates: T[],
  question: string,
  recentTurns: QueryTurn[],
  confidenceThreshold: number
): {
  answerable: boolean
  topHybridScore: number
  results: Array<RankedCandidate<T>>
} {
  const queryTokens = uniqueTokens(buildQueryText(question, recentTurns))

  const ranked = candidates
    .filter(entry => entry.exposable_to_users !== false)
    .map(entry => {
      const lexicalScore = overlapScore(queryTokens, uniqueTokens(candidateText(entry)))
      const topicScore = overlapScore(queryTokens, uniqueTokens(topicText(entry)))
      const vectorScore = Math.max(0, Math.min(1, entry.similarity ?? 0))
      const hybridScore = Math.max(
        vectorScore,
        Math.min(1, vectorScore + lexicalScore * 0.45 + topicScore * 0.25),
        lexicalScore >= 0.55 ? 0.82 : 0,
        topicScore >= 0.5 && lexicalScore >= 0.35 ? 0.78 : 0
      )

      return {
        ...entry,
        lexical_score: lexicalScore,
        topic_score: topicScore,
        hybrid_score: hybridScore,
      }
    })
    .sort((a, b) => b.hybrid_score - a.hybrid_score)

  const topHybridScore = ranked[0]?.hybrid_score ?? 0
  const topVectorScore = Math.max(0, Math.min(1, ranked[0]?.similarity ?? 0))

  return {
    answerable: topVectorScore >= confidenceThreshold,
    topHybridScore,
    results: ranked,
  }
}
