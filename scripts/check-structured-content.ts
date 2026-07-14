import assert from 'node:assert/strict'
import { parseSynthesisEntries } from '../src/lib/claude'

// ──────────────────────────────────────────────────────────────────────
// Path C: structured_content must populate across three input shapes.
// (1) LLM returns proper JSON with structured_content field
// (2) LLM stuffs structured text into synthesized_answer (reverse-parse)
// (3) LLM totally fails → fallback degraded mode (synthesized_answer only,
//     empty structured fields, but at least 4 entries from transcript)
// ──────────────────────────────────────────────────────────────────────

const transcript = [
  'Thoth: What should students know about CPT?',
  'SME: Students must register for TECHIN 601 before submitting CPT paperwork.',
  'SME: They must submit the CPT application 90 days before the internship starts.',
  'SME: Visa-specific or SEVIS questions should be routed to ISS instead of answered directly.',
  'SME: Printed approval letters should be brought to employer onboarding.',
].join('\n\n')

// ── Case 1: LLM returns proper JSON with structured_content ─────────
const properJson = JSON.stringify({
  entries: [
    {
      topic_tag: 'cpt_timing',
      question_framing: 'How early should I apply for CPT?',
      synthesized_answer: 'Submit the CPT application 90 days before the internship starts.',
      exposable_to_users: true,
      structured_content: {
        summary: 'Submit the CPT application 90 days before the internship starts.',
        key_points: [
          '90-day lead time before internship start',
          'Register TECHIN 601 first',
          'Bring printed approval letters to onboarding',
        ],
        boundaries: 'Does not cover visa or SEVIS questions — those go to ISS.',
        route_to_sme: 'Route SEVIS / visa questions to ISS.',
        context: 'Academics > CPT > pre-internship registration',
      },
    },
  ],
})

const r1 = parseSynthesisEntries(properJson, transcript, 'CPT Process')
assert.equal(r1.length, 1, 'should produce 1 entry from proper JSON')
assert.equal(r1[0].synthesized_answer, 'Submit the CPT application 90 days before the internship starts.',
  'synthesized_answer should be clean SUMMARY only')
assert.ok(r1[0].structured_content, 'structured_content must be populated')
assert.equal(r1[0].structured_content.key_points.length, 3, 'all key_points should be preserved')
assert.ok(r1[0].structured_content.boundaries?.includes('SEVIS'), 'boundaries preserved')
assert.equal(r1[0].structured_content.context, 'Academics > CPT > pre-internship registration')

// ── Case 2: LLM stuffs full structured text into synthesized_answer ──
//   (Path C must reverse-parse it correctly)
const stuffedAnswer = `CONTEXT: Privacy > DPIA > customer analytics
SUMMARY: A DPIA must be completed before launching customer analytics.
KEY POINTS:
- Document processing purpose
- List categories of personal data
- Lawful basis and retention period
- Privacy SME approval before launch
BOUNDARIES: Does not cover international transfers
ROUTE TO SME: Send specific case approvals to Privacy SME`

const stuffedJson = JSON.stringify({
  entries: [{
    topic_tag: 'dpia_requirements',
    question_framing: 'What must be included in a DPIA?',
    synthesized_answer: stuffedAnswer,
    exposable_to_users: true,
  }],
})

const r2 = parseSynthesisEntries(stuffedJson, transcript, 'DPIA Process')
assert.equal(r2.length, 1, 'reverse-parse should produce 1 entry')
assert.ok(
  /must be completed before launching/i.test(r2[0].synthesized_answer),
  `synthesized_answer should contain just the SUMMARY; got: ${r2[0].synthesized_answer}`
)
assert.ok(
  !r2[0].synthesized_answer.includes('KEY POINTS:'),
  'synthesized_answer must NOT contain "KEY POINTS:" label'
)
assert.ok(
  !r2[0].synthesized_answer.includes('CONTEXT:'),
  'synthesized_answer must NOT contain "CONTEXT:" label'
)
assert.equal(r2[0].structured_content.key_points.length, 4, 'reverse-parsed key_points should be 4')
assert.ok(r2[0].structured_content.boundaries?.includes('international transfers'),
  'reverse-parsed boundaries preserved')
assert.equal(r2[0].structured_content.context, 'Privacy > DPIA > customer analytics')

// ── Case 3: LLM totally fails — pure transcript fallback ─────────────
const r3 = parseSynthesisEntries('not json', transcript, 'CPT Process')
assert.ok(r3.length >= 4, `fallback should produce >=4 entries, got ${r3.length}`)
// In degraded mode, structured_content exists but is mostly empty
for (const entry of r3) {
  assert.ok(entry.structured_content, 'every fallback entry must have structured_content field')
  // key_points may be empty (degraded), but the type must be array
  assert.ok(Array.isArray(entry.structured_content.key_points),
    'structured_content.key_points must always be an array')
}
// At least one SEVIS sentence should be flagged route-only (non-exposable)
assert.ok(r3.some(e => e.exposable_to_users === false),
  'SEVIS routing sentence should be non-exposable in fallback')

// ── Case 4: LLM uses non-standard labels (Highlights / Main Points) ──
const altLabels = JSON.stringify({
  entries: [{
    topic_tag: 'patent_filing',
    question_framing: 'How do I file a patent?',
    synthesized_answer: `Summary: Submit the patent filing form with required attachments.
Highlights:
- Inventor declaration form
- Prior art search
- Detailed claims section
Caveats: Provisional vs non-provisional choice depends on timeline.`,
    exposable_to_users: true,
  }],
})

const r4 = parseSynthesisEntries(altLabels, transcript, 'Patent Filing')
assert.equal(r4.length, 1)
assert.ok(r4[0].synthesized_answer.toLowerCase().includes('patent filing form'),
  'alt-label SUMMARY should be extracted')
assert.equal(r4[0].structured_content.key_points.length, 3,
  'Highlights: should be recognized as key_points alias')
assert.ok(r4[0].structured_content.boundaries?.toLowerCase().includes('provisional'),
  'Caveats: should be recognized as boundaries alias')

// ── Case 5: synthesized_answer is short plain text (no structure) ────
//   Should pass through unchanged — empty structured fields = degraded mode
const plainJson = JSON.stringify({
  entries: [{
    topic_tag: 'simple_topic',
    question_framing: 'What is the deadline?',
    synthesized_answer: 'The submission deadline is March 1st every year, no exceptions.',
    exposable_to_users: true,
  }],
})
const r5 = parseSynthesisEntries(plainJson, transcript, 'Submission Deadline')
assert.equal(r5.length, 1)
assert.equal(r5[0].synthesized_answer,
  'The submission deadline is March 1st every year, no exceptions.',
  'plain text answer should pass through unchanged')
assert.equal(r5[0].structured_content.key_points.length, 0,
  'plain text answer should produce empty key_points (degraded mode)')

console.log('structured-content (Path C) checks passed')
