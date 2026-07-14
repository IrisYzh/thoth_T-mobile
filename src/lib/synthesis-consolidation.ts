import { buildKnowledgeMetadata } from '@/lib/kb-metadata'
import type { SynthesisEntry, StructuredContent } from '@/lib/claude'

function slugifyTopic(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'general_knowledge'
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.map(value => value.trim()).filter(Boolean)))
}

function sentence(value: string): string {
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (!trimmed) return ''
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

function collectKeyPoints(entries: SynthesisEntry[]): string[] {
  return unique(entries.flatMap(entry => [
    entry.synthesized_answer,
    ...(entry.structured_content?.key_points || []),
  ])).slice(0, 18)
}

export function buildBenchmarkSynthesisEntry(entries: SynthesisEntry[], topic: string): SynthesisEntry {
  if (entries.length === 0) {
    throw new Error('Cannot consolidate an empty synthesis result')
  }

  const topicSlug = slugifyTopic(topic)
  const topicTags = unique([
    topicSlug,
    ...entries.flatMap(entry => entry.topic_tag || []),
  ]).slice(0, 8)
  const keyPoints = collectKeyPoints(entries)
  const answer = keyPoints.map(sentence).join(' ').trim()
  const exposable = entries.some(entry => entry.exposable_to_users)

  const structured: StructuredContent = {
    summary: answer,
    key_points: keyPoints,
    boundaries: unique(entries.map(entry => entry.structured_content?.boundaries || '')).join(' ') || null,
    route_to_sme: unique(entries.map(entry => entry.structured_content?.route_to_sme || '')).join(' ') || null,
    context: `${topic} consolidated benchmark synthesis`,
  }

  const routeOnly = entries.every(entry => entry.answer_policy.answer_mode === 'route' || !entry.exposable_to_users)
  const metadata = buildKnowledgeMetadata({
    topicTags,
    question: `What should I know about ${topic}?`,
    answer: [answer, ...keyPoints].join(' '),
    exposableToUsers: exposable,
    rawMetadata: {
      question_variants: unique(entries.flatMap(entry => entry.retrieval_metadata.question_variants || [])),
      keywords: unique(entries.flatMap(entry => entry.retrieval_metadata.keywords || [])),
      entities: unique(entries.flatMap(entry => entry.retrieval_metadata.entities || [])),
      route_triggers: unique(entries.flatMap(entry => entry.retrieval_metadata.route_triggers || [])),
    },
    rawPolicy: {
      answer_mode: routeOnly ? 'route' : 'answer',
      sensitivity: entries.some(entry => entry.answer_policy.sensitivity === 'high') ? 'high' : 'low',
      route_reason: unique(entries.map(entry => entry.answer_policy.route_reason || '')).join(' ') || undefined,
    },
  })

  return {
    topic_tag: topicTags,
    question_framing: `What should I know about ${topic}?`,
    synthesized_answer: answer,
    exposable_to_users: exposable,
    structured_content: structured,
    ...metadata,
  }
}
