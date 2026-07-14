import assert from 'node:assert/strict'
import {
  rankHybridKbResults,
  shouldFallbackToApprovedKb,
} from '../src/lib/query-retrieval'

const approvedEntry = {
  entry_id: 'entry-1',
  topic_tag: ['customer_data_consent'],
  question_framing: 'When do we need customer data consent?',
  synthesized_answer: 'Customer consent is required before using personal data for a new purpose.',
  exposable_to_users: true,
  similarity: 0.81,
}

const unrelatedEntry = {
  entry_id: 'entry-2',
  topic_tag: ['vacation_policy'],
  question_framing: 'What is the company vacation policy?',
  synthesized_answer: 'Vacation requests are handled by HR.',
  exposable_to_users: true,
  similarity: 0.48,
}

const ranked = rankHybridKbResults(
  [unrelatedEntry, approvedEntry],
  'When do we need customer data consent?',
  [],
  0.75
)
assert.equal(ranked.answerable, true)
assert.equal(ranked.results[0].entry_id, 'entry-1')

const belowThreshold = rankHybridKbResults(
  [{ ...approvedEntry, similarity: 0.74 }],
  'When do we need customer data consent?',
  [],
  0.75
)
assert.equal(belowThreshold.answerable, false, 'configured confidence threshold must be authoritative')

const followUp = rankHybridKbResults(
  [approvedEntry],
  'Does that change for a new purpose?',
  [{ question: 'When do we need customer data consent?', answer: approvedEntry.synthesized_answer }],
  0.75
)
assert.equal(followUp.answerable, true)
assert.equal(followUp.results[0].entry_id, 'entry-1')

assert.equal(shouldFallbackToApprovedKb([], false), true)
assert.equal(shouldFallbackToApprovedKb([approvedEntry], true), false)

console.log('query retrieval checks passed')
