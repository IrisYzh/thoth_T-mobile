import assert from 'node:assert/strict'
import { parseSynthesisEntries } from '../src/lib/claude'

// 1) Single-paragraph transcript with no newlines (Layer 2 — sentence splits)
const singleParagraph =
  "Students should register for TECHIN 601 before submitting CPT paperwork. " +
  "They should submit the CPT application 90 days before the internship starts. " +
  "Visa-specific or SEVIS questions should be routed to ISS instead of answered directly. " +
  "Printed approval letters should be brought to employer onboarding."

const r1 = parseSynthesisEntries('not json', singleParagraph, 'CPT Process')
assert.ok(r1.length >= 3, `single-paragraph fallback should produce >=3 entries, got ${r1.length}`)
assert.ok(r1.some(e => /sevis|iss/i.test(e.synthesized_answer)), 'SEVIS sentence must be preserved')
assert.ok(r1.some(e => e.exposable_to_users === false), 'SEVIS route-only sentence should be non-exposable')

// 2) Short transcript (~250 chars, would have failed with old 40-char bar)
const shortTranscript = "SME: Use the dashboard. Click Approve. Wait 2 days."
const r2 = parseSynthesisEntries('not json', shortTranscript, 'Approval Process')
assert.ok(r2.length >= 1, 'short transcript should still produce >=1 entry')

// 3) Statement starting with "What" should NOT be auto-filtered any more
const withWhatPrefix =
  "What you need to know first is that submissions close on March 1. " +
  "What teams should do is to upload the materials and notify the reviewer."
const r3 = parseSynthesisEntries('not json', withWhatPrefix, 'Submission Process')
assert.ok(r3.length >= 2, `statements starting with What should not be filtered, got ${r3.length}`)

// 4) "route" appearing inside an answer shouldn't auto-mark route-only
const routeWordInAnswer =
  "The standard route involves checking the queue every morning at nine. " +
  "Reviewers should follow the established route from intake to approval."
const r4 = parseSynthesisEntries('not json', routeWordInAnswer, 'Queue Routine')
assert.ok(r4.every(e => e.exposable_to_users === true),
  'sentences using "route" as a noun should not be flagged route-only')

// 5) Run-on text with no separators at all (Layer 3 — chunking)
const runOn = 'a'.repeat(20) + ' ' +
  ('Filing requirements include the submission form completed in full with named approver listed on each page. ').repeat(4)
const r5 = parseSynthesisEntries('not json', runOn, 'Filing Requirements')
assert.ok(r5.length >= 2, `run-on text should chunk into >=2 entries, got ${r5.length}`)

// 6) Explicit routing language should still be detected
const explicitRoute =
  "All breach notifications should be routed to the Privacy SME within one business day. " +
  "Never answer specific case escalations directly — refer them to Legal."
const r6 = parseSynthesisEntries('not json', explicitRoute, 'Breach Notification')
assert.ok(r6.some(e => e.exposable_to_users === false),
  'explicit "routed to X" sentence should be flagged route-only')

console.log('fallback robustness checks passed')
