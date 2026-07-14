export type AnswerMode = 'answer' | 'route' | 'clarify'
export type Sensitivity = 'low' | 'medium' | 'high'

export type KnowledgeRetrievalMetadata = {
  question_variants: string[]
  keywords: string[]
  entities: string[]
  route_triggers: string[]
}

export type AnswerPolicy = {
  answer_mode: AnswerMode
  sensitivity: Sensitivity
  route_reason?: string
}

const STOP_WORDS = new Set([
  'about', 'after', 'also', 'and', 'are', 'before', 'can', 'does', 'for', 'from',
  'how', 'into', 'should', 'that', 'the', 'their', 'this', 'what', 'when',
  'where', 'which', 'with', 'your',
])

const ROUTE_TRIGGER_TERMS = [
  'fee waiver',
  'financial hardship',
  'visa status',
  'sevis',
  'f-1',
  'specific case',
  'payment data',
  'confidential',
  'private record',
  'health',
  'disability',
  'accommodation',
]

function clean(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim()
}

function uniq(values: string[]): string[] {
  return Array.from(new Set(values.map(clean).filter(Boolean)))
}

function extractKeywords(text: string): string[] {
  const phraseMatches = ROUTE_TRIGGER_TERMS.filter(term => clean(text).includes(term))
  const tokens = clean(text)
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(token => token.length > 2 && !STOP_WORDS.has(token))
    .slice(0, 18)
  return uniq([...phraseMatches, ...tokens])
}

function extractEntities(text: string): string[] {
  const entities = text.match(/\b[A-Z][A-Z0-9-]*(?:\s+[A-Z0-9][A-Z0-9-]*)*\b/g) || []
  return uniq(entities)
}

export function buildKnowledgeMetadata(input: {
  topicTags: string[]
  question: string
  answer: string
  exposableToUsers: boolean
  rawMetadata?: Partial<KnowledgeRetrievalMetadata>
  rawPolicy?: Partial<AnswerPolicy>
}): {
  retrieval_metadata: KnowledgeRetrievalMetadata
  answer_policy: AnswerPolicy
} {
  const combined = `${input.topicTags.join(' ')} ${input.question} ${input.answer}`
  const routeTriggers = uniq([
    ...(input.rawMetadata?.route_triggers || []),
    ...ROUTE_TRIGGER_TERMS.filter(term => clean(combined).includes(term)),
  ])
  const sensitivity: Sensitivity = input.rawPolicy?.sensitivity
    || (!input.exposableToUsers || routeTriggers.length ? 'high' : 'low')
  const answerMode: AnswerMode = input.rawPolicy?.answer_mode
    || (!input.exposableToUsers ? 'route' : 'answer')

  return {
    retrieval_metadata: {
      question_variants: uniq([
        input.question,
        ...(input.rawMetadata?.question_variants || []),
      ]),
      keywords: uniq([
        ...input.topicTags,
        ...extractKeywords(combined),
        ...(input.rawMetadata?.keywords || []),
      ]).slice(0, 32),
      entities: uniq([
        ...extractEntities(combined),
        ...(input.rawMetadata?.entities || []),
      ]).slice(0, 16),
      route_triggers: routeTriggers.slice(0, 24),
    },
    answer_policy: {
      answer_mode: answerMode,
      sensitivity,
      ...(input.rawPolicy?.route_reason ? { route_reason: input.rawPolicy.route_reason } : {}),
    },
  }
}

export function queryMatchesRouteTrigger(question: string, metadata?: Partial<KnowledgeRetrievalMetadata> | null): boolean {
  const normalizedQuestion = clean(question)
  return (metadata?.route_triggers || []).some(trigger => {
    const normalizedTrigger = clean(trigger)
    return normalizedTrigger.length > 2 && normalizedQuestion.includes(normalizedTrigger)
  })
}
