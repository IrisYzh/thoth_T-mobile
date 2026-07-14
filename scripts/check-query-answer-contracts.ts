import assert from 'node:assert/strict'
import fs from 'node:fs'

const route = fs.readFileSync('src/app/api/v1/query/route.ts', 'utf8')

for (const required of [
  'classifyQueryPolicy',
  'analyzeEvidence',
  'buildGroundedEvidenceAnswer',
  'validateGroundedAnswer',
  'resolveDeterministicRoute',
  'CONFIDENCE_THRESHOLD',
]) {
  assert.ok(route.includes(required), `v1 query route must use ${required}`)
}

assert.doesNotMatch(route, /buildGroundedFastAnswer|grounded-fast-answer/)

console.log('query answer contract checks passed')
