import assert from 'node:assert/strict'
import {
  analyzeEvidence,
  buildGroundedEvidenceAnswer,
  validateGroundedAnswer,
} from '../src/lib/query-evidence'

const safety = {
  entry_id: 'kb-1',
  sme_id: 'sme-1',
  similarity: 0.91,
  synthesized_answer: 'Equipment must be inspected before use.',
  structured_content: { key_points: ['Damaged equipment must be removed immediately.'] },
  answer_policy: { answer_mode: 'answer' },
  exposable_to_users: true,
  sme_profiles: { full_name: 'Priya Safety', domain: 'safety', topics: ['equipment inspection'] },
}
const facilities = {
  ...safety,
  entry_id: 'kb-2',
  sme_id: 'sme-2',
  synthesized_answer: 'Equipment requires inspection before use.',
  sme_profiles: { full_name: 'Jordan Facilities', domain: 'facilities', topics: ['equipment checkout'] },
}
const conflict = {
  ...facilities,
  entry_id: 'kb-3',
  synthesized_answer: 'Equipment inspections are required annually.',
  structured_content: { key_points: ['Equipment inspections are required annually.'] },
}
const conflict2 = {
  ...safety,
  entry_id: 'kb-4',
  synthesized_answer: 'Equipment inspections are required every six months.',
  structured_content: { key_points: ['Equipment inspections are required every six months.'] },
}

assert.equal(analyzeEvidence([safety]).relationship, 'single_source')
assert.equal(analyzeEvidence([safety, facilities]).relationship, 'corroborating')
assert.equal(analyzeEvidence([conflict, conflict2]).relationship, 'conflicting')
assert.equal(analyzeEvidence([{ ...safety, conflict_detected: true }]).relationship, 'conflicting')

const answer = buildGroundedEvidenceAnswer([safety, facilities], 'Approved knowledge disclaimer.')
assert.match(answer, /Priya Safety/)
assert.match(answer, /Jordan Facilities/)
assert.match(answer, /\[KB-1/)
assert.equal(validateGroundedAnswer(answer, [safety, facilities], 'Approved knowledge disclaimer.').valid, true)

const unsupported = 'Inspections are required every week. [KB-1]\n\nApproved knowledge disclaimer.'
assert.equal(validateGroundedAnswer(unsupported, [safety], 'Approved knowledge disclaimer.').valid, false)

console.log('query evidence checks passed')
