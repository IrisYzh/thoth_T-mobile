import assert from 'node:assert/strict'
import {
  buildConservativeKnowledgePacket,
  extractCriticalAnchors,
  validateKnowledgePacket,
} from '../src/lib/knowledge-packet'

const source = [
  'Safety requires equipment inspection every six months.',
  'Damaged equipment must never be used.',
  'Report incidents to the Safety Office within 24 hours.',
].join(' ')

const anchors = extractCriticalAnchors(source)
assert.ok(anchors.some(anchor => anchor.text === 'six months'))
assert.ok(anchors.some(anchor => anchor.text === '24 hours'))
assert.ok(anchors.some(anchor => /Safety Office/i.test(anchor.text)))
assert.ok(anchors.some(anchor => /must never be used/i.test(anchor.text)))

const incomplete = validateKnowledgePacket(source, {
  question_framing: 'How should equipment be handled?',
  synthesized_answer: 'Equipment must be inspected.',
  structured_content: {
    summary: 'Equipment must be inspected.',
    key_points: [],
    boundaries: null,
    route_to_sme: null,
    context: 'equipment safety',
  },
})
assert.equal(incomplete.valid, false)
assert.ok(incomplete.missing.some(anchor => anchor.text === 'six months'))
assert.ok(incomplete.missing.some(anchor => anchor.text === '24 hours'))

const invented = validateKnowledgePacket(source, {
  question_framing: 'How should equipment be handled?',
  synthesized_answer: 'Equipment must be inspected every week.',
  structured_content: {
    summary: 'Equipment must be inspected every week.',
    key_points: [],
    boundaries: null,
    route_to_sme: null,
    context: 'equipment safety',
  },
})
assert.equal(invented.valid, false)
assert.ok(invented.unsupported.some(anchor => anchor.text === 'every week'))

const fallback = buildConservativeKnowledgePacket(source, 'equipment safety')
assert.ok(fallback.structured_content.key_points.some(point => /six months/i.test(point)))
assert.ok(fallback.structured_content.key_points.some(point => /24 hours/i.test(point)))
assert.doesNotMatch(fallback.question_framing, /^What should I know about/i)

const transcript = [
  'Thoth: Must inspections happen every week?',
  'SME: Lab inspections are required every six months.',
  'SME: Incidents must be reported to the Safety Office within 24 hours.',
].join('\n')
const transcriptAnchors = extractCriticalAnchors(transcript)
assert.ok(transcriptAnchors.some(anchor => anchor.text === 'six months'))
assert.ok(transcriptAnchors.some(anchor => anchor.text === '24 hours'))
assert.ok(!transcriptAnchors.some(anchor => /week/i.test(anchor.text)))
const transcriptFallback = buildConservativeKnowledgePacket(transcript, 'lab safety')
assert.ok(transcriptFallback.structured_content.key_points.every(point => !/^(SME|Thoth):/i.test(point)))

console.log('knowledge packet checks passed')
