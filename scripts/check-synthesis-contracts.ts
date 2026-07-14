import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parseSynthesisEntries } from '../src/lib/claude'
import { buildBenchmarkSynthesisEntry } from '../src/lib/synthesis-consolidation'

const transcriptText = [
  'Thoth: What should students know about CPT?',
  'SME: Students should register for TECHIN 601 before submitting CPT paperwork.',
  'SME: They should submit the CPT application 90 days before the internship starts.',
  'SME: Visa-specific or SEVIS questions should be routed to ISS instead of answered directly.',
  'SME: Students often forget to bring printed approval letters to employer onboarding.',
].join('\n\n')

const wrappedJson = JSON.stringify({
  entries: [
    {
      topic_tag: 'CPT Steps',
      question_framing: 'How do I prepare for CPT?',
      synthesized_answer: 'Register for TECHIN 601 before submitting CPT paperwork. Submit the CPT application 90 days before the internship starts.',
      exposable_to_users: true,
    },
  ],
})

const parsed = parseSynthesisEntries(wrappedJson, transcriptText, 'CPT Process')
assert.equal(parsed.length, 1)
assert.deepEqual(parsed[0].topic_tag, ['cpt_steps'])
assert.equal(parsed[0].question_framing, 'How do I prepare for CPT?')
assert.ok(parsed[0].retrieval_metadata.question_variants.includes('how do i prepare for cpt?'))
assert.ok(parsed[0].retrieval_metadata.keywords.includes('cpt'))
assert.equal(parsed[0].answer_policy.answer_mode, 'answer')

const fallback = parseSynthesisEntries('not json', transcriptText, 'CPT Process')
assert.ok(fallback.length >= 4, 'malformed LLM output should still produce multiple useful draft entries')
assert.ok(
  fallback.every(entry => entry.topic_tag.length > 0 && entry.synthesized_answer.length > 40),
  'fallback entries should be normalized and substantive enough for downstream review'
)
assert.ok(
  fallback.some(entry => entry.exposable_to_users === false),
  'fallback should mark route-only or sensitive content as non-exposable when transcript indicates routing'
)
assert.ok(
  fallback.some(entry => entry.answer_policy.answer_mode === 'route'),
  'fallback should create route policy metadata for route-only transcript content'
)

const fragmentedEntries = parseSynthesisEntries('not json', [
  'SME: Vendor MSAs need Legal review when limitation of liability is uncapped.',
  'SME: Legal review is also required when confidentiality or data breach claims are excluded.',
  'SME: Review is required if the liability cap is below twelve months of fees.',
].join('\n'), 'Commercial Contracts')

const benchmarkEntry = buildBenchmarkSynthesisEntry(fragmentedEntries, 'Commercial Contracts')
assert.ok(
  /uncapped/i.test(benchmarkEntry.synthesized_answer)
    && /confidentiality/i.test(benchmarkEntry.synthesized_answer)
    && /data breach/i.test(benchmarkEntry.synthesized_answer)
    && /twelve months/i.test(benchmarkEntry.synthesized_answer),
  'benchmark-facing synthesis entry should preserve critical facts across fragmented draft entries'
)
assert.ok(
  benchmarkEntry.structured_content.key_points.length >= fragmentedEntries.length,
  'benchmark-facing synthesis entry should keep fragmented facts as retrieval key points'
)

const legacyRoute = fs.readFileSync('src/app/api/sme/interview/route.ts', 'utf8')
assert.match(legacyRoute, /createValidatedReviewPacket/)
assert.match(legacyRoute, /retrieval_metadata:\s*entry\.retrieval_metadata/)
assert.match(legacyRoute, /structured_content:\s*entry\.structured_content/)

console.log('synthesis contract checks passed')
