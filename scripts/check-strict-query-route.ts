import assert from 'node:assert/strict'
import fs from 'node:fs'

const routes = [
  fs.readFileSync('src/app/api/v1/query/route.ts', 'utf8'),
  fs.readFileSync('src/app/api/query/route.ts', 'utf8'),
]
const claude = fs.readFileSync('src/lib/claude.ts', 'utf8')

for (const route of routes) {
  assert.doesNotMatch(route, /isGeneralAnswerQuestion|handleUserQuery/)
  assert.doesNotMatch(route, /general_answer/)
  assert.doesNotMatch(route, /SPECIFIC_TERMS|hasLegalAnswerAnchor|isRegulationArticleQuery|DOMAIN_PATTERNS/)
  assert.doesNotMatch(route, /Math\.min\(CONFIDENCE_THRESHOLD,\s*0\.35\)/)
  assert.doesNotMatch(route, /buildGroundedFastAnswer/)
  assert.match(route, /signal_type:\s*['"]knowledge_conflict['"]/)
  assert.match(route, /classifyQueryPolicy/)
  assert.match(route, /validateGroundedAnswer/)
}
assert.doesNotMatch(claude, /handleUserQuery|buildQueryPrompt/)

console.log('strict query route checks passed')
