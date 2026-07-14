import type { SynthesisEntry } from '@/lib/claude'
import { buildKnowledgeMetadata } from '@/lib/kb-metadata'
import {
  buildConservativeKnowledgePacket,
  validateKnowledgePacket,
} from '@/lib/knowledge-packet'

function unique(values: string[]): string[] {
  const seen = new Set<string>()
  return values.filter(value => {
    const clean = value.replace(/\s+/g, ' ').trim()
    const key = clean.toLowerCase()
    if (!clean || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'general_knowledge'
}

function consolidate(entries: SynthesisEntry[], source: string, topic: string): SynthesisEntry | null {
  if (!entries.length) return null

  const conservative = buildConservativeKnowledgePacket(source, topic)
  const specificQuestion = entries
    .map(entry => entry.question_framing)
    .find(question => question && !/^what should i know about/i.test(question))
    || conservative.question_framing
  const keyPoints = unique(entries.flatMap(entry => [
    entry.synthesized_answer,
    ...(entry.structured_content?.key_points || []),
  ])).slice(0, 24)
  const summary = entries[0].synthesized_answer || keyPoints[0] || conservative.synthesized_answer
  const topicTags = unique(entries.flatMap(entry => entry.topic_tag || []).concat(slugify(topic))).slice(0, 8)
  const exposable = entries.some(entry => entry.exposable_to_users)
  const routeOnly = entries.every(entry => entry.answer_policy?.answer_mode === 'route' || !entry.exposable_to_users)
  const boundaries = unique(entries.map(entry => entry.structured_content?.boundaries || '')).join(' ') || null
  const routeToSme = unique(entries.map(entry => entry.structured_content?.route_to_sme || '')).join(' ') || null

  const metadata = buildKnowledgeMetadata({
    topicTags,
    question: specificQuestion,
    answer: [summary, ...keyPoints].join(' '),
    exposableToUsers: exposable,
    rawMetadata: {
      question_variants: unique(entries.flatMap(entry => entry.retrieval_metadata?.question_variants || [])),
      keywords: unique(entries.flatMap(entry => entry.retrieval_metadata?.keywords || [])),
      entities: unique(entries.flatMap(entry => entry.retrieval_metadata?.entities || [])),
      route_triggers: unique(entries.flatMap(entry => entry.retrieval_metadata?.route_triggers || [])),
    },
    rawPolicy: {
      answer_mode: routeOnly ? 'route' : 'answer',
      sensitivity: entries.some(entry => entry.answer_policy?.sensitivity === 'high') ? 'high' : 'low',
      route_reason: unique(entries.map(entry => entry.answer_policy?.route_reason || '')).join(' ') || undefined,
    },
  })

  return {
    topic_tag: topicTags,
    question_framing: specificQuestion,
    synthesized_answer: summary,
    exposable_to_users: exposable,
    structured_content: {
      summary,
      key_points: keyPoints,
      boundaries,
      route_to_sme: routeToSme,
      context: unique(entries.map(entry => entry.structured_content?.context || '')).join(' ') || topic,
    },
    ...metadata,
  }
}

function conservativeEntry(source: string, topic: string): SynthesisEntry {
  const packet = buildConservativeKnowledgePacket(source, topic)
  const topicTags = [slugify(topic)]
  const metadata = buildKnowledgeMetadata({
    topicTags,
    question: packet.question_framing,
    answer: [packet.synthesized_answer, ...packet.structured_content.key_points].join(' '),
    exposableToUsers: false,
    rawPolicy: {
      answer_mode: 'route',
      sensitivity: 'high',
      route_reason: 'Extractive fallback requires explicit human exposure approval.',
    },
  })
  return {
    ...packet,
    topic_tag: topicTags,
    exposable_to_users: false,
    ...metadata,
  }
}

function feedbackText(validation: ReturnType<typeof validateKnowledgePacket>): string {
  return [
    'The previous synthesis failed source-faithfulness validation.',
    validation.missing.length
      ? `Preserve these missing source anchors exactly: ${validation.missing.map(anchor => anchor.text).join(' | ')}`
      : '',
    validation.unsupported.length
      ? `Remove these unsupported anchors: ${validation.unsupported.map(anchor => anchor.text).join(' | ')}`
      : '',
    'Return a corrected structured synthesis using only the source.',
  ].filter(Boolean).join('\n')
}

export async function createValidatedReviewPacket(input: {
  source: string
  topic: string
  synthesize: (feedback?: string) => Promise<SynthesisEntry[]>
}): Promise<{
  packet: SynthesisEntry
  validation: ReturnType<typeof validateKnowledgePacket>
  mode: 'initial' | 'retry' | 'extractive_fallback'
}> {
  const initialPacket = consolidate(await input.synthesize(), input.source, input.topic)
  if (initialPacket) {
    const validation = validateKnowledgePacket(input.source, initialPacket)
    if (validation.valid) return { packet: initialPacket, validation, mode: 'initial' }

    const retryPacket = consolidate(
      await input.synthesize(feedbackText(validation)),
      input.source,
      input.topic
    )
    if (retryPacket) {
      const retryValidation = validateKnowledgePacket(input.source, retryPacket)
      if (retryValidation.valid) return { packet: retryPacket, validation: retryValidation, mode: 'retry' }
    }
  } else {
    const retryPacket = consolidate(
      await input.synthesize('Return a source-faithful structured synthesis. The previous response contained no usable entries.'),
      input.source,
      input.topic
    )
    if (retryPacket) {
      const retryValidation = validateKnowledgePacket(input.source, retryPacket)
      if (retryValidation.valid) return { packet: retryPacket, validation: retryValidation, mode: 'retry' }
    }
  }

  const packet = conservativeEntry(input.source, input.topic)
  return {
    packet,
    validation: validateKnowledgePacket(input.source, packet),
    mode: 'extractive_fallback',
  }
}
