import assert from 'node:assert/strict'
import { createValidatedReviewPacket } from '../src/lib/synthesis-validation'
import type { SynthesisEntry } from '../src/lib/claude'

const source = 'Lab inspections are required every six months. Incidents must be reported to the Safety Office within 24 hours.'
let calls = 0

const base = {
  retrieval_metadata: { question_variants: [], keywords: [], entities: [], route_triggers: [] },
  answer_policy: { answer_mode: 'answer' as const, sensitivity: 'low' as const },
  exposable_to_users: true,
  topic_tag: ['lab_safety'],
}

async function main() {
  const retried = await createValidatedReviewPacket({
    source,
    topic: 'lab safety',
    synthesize: async feedback => {
      calls++
      if (!feedback) {
        return [{
          ...base,
          question_framing: 'How are lab inspections handled?',
          synthesized_answer: 'Lab inspections are required.',
          structured_content: { summary: 'Lab inspections are required.', key_points: [], boundaries: null, route_to_sme: null, context: 'lab safety' },
        }] satisfies SynthesisEntry[]
      }
      return [{
        ...base,
        question_framing: 'When are lab inspections and incident reports required?',
        synthesized_answer: 'Lab inspections are required every six months.',
        structured_content: { summary: 'Lab inspections are required every six months.', key_points: ['Incidents must be reported to the Safety Office within 24 hours.'], boundaries: null, route_to_sme: null, context: 'lab safety' },
      }] satisfies SynthesisEntry[]
    },
  })

  assert.equal(calls, 2)
  assert.equal(retried.mode, 'retry')
  assert.equal(retried.validation.valid, true)

  let emptyThenValidCalls = 0
  const emptyThenValid = await createValidatedReviewPacket({
    source,
    topic: 'lab safety',
    synthesize: async () => {
      emptyThenValidCalls++
      return emptyThenValidCalls === 1
        ? []
        : [{
            ...base,
            question_framing: 'When are lab inspections and incident reports required?',
            synthesized_answer: 'Lab inspections are required every six months.',
            structured_content: { summary: 'Lab inspections are required every six months.', key_points: ['Incidents must be reported to the Safety Office within 24 hours.'], boundaries: null, route_to_sme: null, context: 'lab safety' },
          }]
    },
  })
  assert.equal(emptyThenValid.mode, 'retry')
  assert.equal(emptyThenValid.validation.valid, true)

  const fallback = await createValidatedReviewPacket({
    source,
    topic: 'lab safety',
    synthesize: async () => [],
  })
  assert.equal(fallback.mode, 'extractive_fallback')
  assert.ok(fallback.packet.structured_content.key_points.some(point => /24 hours/i.test(point)))
  assert.equal(fallback.packet.exposable_to_users, false)
  assert.equal(fallback.packet.answer_policy.answer_mode, 'route')

  console.log('synthesis validation checks passed')
}

main()
