import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { parseMaterialExtract, MATERIAL_EXTRACT_SYSTEM_PROMPT } from '../src/lib/claude'

// ──────────────────────────────────────────────────────────────────────
// Contract tests for the material /extract pipeline.
//
// Validates:
//   (a) parseMaterialExtract handles well-formed LLM output (Sonnet happy path)
//   (b) parseMaterialExtract degrades safely on malformed LLM output
//   (c) The prompt explicitly tells the LLM "no opener like 'Would you like to'"
//       (UX contract — Thoth should sound direct, not chatbot-y)
//   (d) The extract route forces runtime='nodejs' (pdf-parse needs it)
//   (e) The extract route uses Sonnet (vision-capable; gpt-oss-20b can't read images)
//   (f) The synthesize route also forces runtime='nodejs' (PDF extraction added there)
//   (g) Materials upload route accepts image MIME types (image/png, jpeg, webp)
//       so the vision path actually has data to read
// ──────────────────────────────────────────────────────────────────────

// (a) Happy path — well-formed JSON from Sonnet
const goodOutput = JSON.stringify({
  covered: [
    'DPIA scope and trigger conditions',
    '30-day retention policy',
    'Privacy SME approval required pre-launch',
  ],
  missing: [
    'Lawful basis selection',
    'Risk assessment criteria',
    'Cross-border transfer mechanisms',
  ],
  next_question: 'What lawful basis does your team cite when launching new customer analytics?',
})
const good = parseMaterialExtract(goodOutput)
assert.equal(good.covered.length, 3)
assert.equal(good.missing.length, 3)
assert.ok(good.next_question.includes('lawful basis'))

// (b) Malformed JSON — degrades to safe fallback
const malformed = parseMaterialExtract('not json at all')
assert.deepEqual(malformed.covered, [])
assert.deepEqual(malformed.missing, [])
assert.ok(malformed.next_question.toLowerCase().includes("couldn't read") || malformed.next_question.toLowerCase().includes('paste'),
  `fallback next_question should suggest pasting, got: "${malformed.next_question}"`)

// (b2) Partial JSON — covered present, missing missing → arrays empty, fallback question
const partial = parseMaterialExtract(JSON.stringify({ covered: ['a', 'b'] }))
assert.deepEqual(partial.covered, ['a', 'b'])
assert.deepEqual(partial.missing, [])
// next_question fallback when not provided
assert.ok(partial.next_question.length > 0)

// (b3) Caps — covered ≤8, missing ≤5
const oversized = parseMaterialExtract(JSON.stringify({
  covered: Array.from({ length: 15 }, (_, i) => `fact-${i}`),
  missing: Array.from({ length: 10 }, (_, i) => `gap-${i}`),
  next_question: 'OK',
}))
assert.ok(oversized.covered.length <= 8, `covered must be capped at 8, got ${oversized.covered.length}`)
assert.ok(oversized.missing.length <= 5, `missing must be capped at 5, got ${oversized.missing.length}`)

// (c) Prompt contract — must explicitly forbid weak openers
const prompt = MATERIAL_EXTRACT_SYSTEM_PROMPT
assert.ok(/would you like|could you tell me about/i.test(prompt),
  'extract prompt must mention the forbidden openers so the LLM knows to avoid them')
assert.ok(/no openers like|do not use openers/i.test(prompt),
  'extract prompt must explicitly forbid soft-opener phrasings')

// (d) Route runtime contract
const extractRoutePath = path.join(
  process.cwd(),
  'src/app/api/v1/smes/[sme_id]/materials/[material_id]/extract/route.ts'
)
const extractRoute = fs.readFileSync(extractRoutePath, 'utf8')
assert.ok(
  extractRoute.includes("export const runtime = 'nodejs'"),
  '/extract route must force Node runtime (pdf-parse needs it)'
)

// (e) Vision-capable model pinned
assert.ok(
  extractRoute.includes('SONNET_MODEL'),
  '/extract route must pin SONNET_MODEL — free chain (gpt-oss-20b) cannot read images'
)

// (f) Synthesize route also got nodejs runtime when we added pdf-parse there
const synthRoutePath = path.join(
  process.cwd(),
  'src/app/api/v1/smes/[sme_id]/knowledge/synthesize/route.ts'
)
const synthRoute = fs.readFileSync(synthRoutePath, 'utf8')
assert.ok(
  synthRoute.includes("export const runtime = 'nodejs'"),
  'synthesize route must force Node runtime now that it uses pdf-parse via materials-extract'
)

// (g) Materials upload accepts image MIME types
const materialsRoutePath = path.join(
  process.cwd(),
  'src/app/api/v1/smes/[sme_id]/materials/route.ts'
)
const materialsRoute = fs.readFileSync(materialsRoutePath, 'utf8')
for (const imageMime of ['image/png', 'image/jpeg', 'image/webp']) {
  assert.ok(
    materialsRoute.includes(`'${imageMime}'`),
    `materials upload must accept ${imageMime} so vision path has data to read`
  )
}

// (h) Materials extract helper enforces the shared 15k char cap (not 2000)
const extractLibPath = path.join(process.cwd(), 'src/lib/materials-extract.ts')
const extractLib = fs.readFileSync(extractLibPath, 'utf8')
assert.ok(
  /MATERIAL_TEXT_CAP\s*=\s*15000/.test(extractLib),
  'materials-extract.ts must use the 15000 char cap (was 2000)'
)

console.log('extract contract checks passed')
