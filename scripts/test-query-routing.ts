import assert from 'node:assert/strict'
import fs from 'node:fs'
import { resolveDeterministicRoute } from '../src/lib/query-routing'

const smes = [
  {
    full_name: 'Jordan Facilities',
    email: 'jordan@example.com',
    domain: 'facilities',
    topics: ['equipment checkout', 'room access'],
    exclusions: ['chemical spill response'],
    routing_preferences: ['route damaged equipment questions to Safety'],
  },
  {
    full_name: 'Priya Safety',
    email: 'priya@example.com',
    domain: 'safety',
    topics: ['equipment inspection', 'chemical spill response'],
    exclusions: [],
    routing_preferences: [],
  },
]

assert.deepEqual(
  resolveDeterministicRoute('Who handles equipment inspection?', smes)?.routed_to.map(route => route.sme_name),
  ['Priya Safety'],
)
assert.equal(
  resolveDeterministicRoute('Who handles chemical spill response?', smes)?.routed_to[0].sme_name,
  'Priya Safety',
)
assert.deepEqual(
  resolveDeterministicRoute('Who coordinates equipment checkout and inspection?', smes)?.routed_to.map(route => route.sme_name).sort(),
  ['Jordan Facilities', 'Priya Safety'],
)
assert.equal(resolveDeterministicRoute('Can you help me?', smes), null)
assert.equal(resolveDeterministicRoute('Where is the closest coffee shop?', smes), null)

const source = fs.readFileSync('src/lib/query-routing.ts', 'utf8')
assert.doesNotMatch(source, /LEGAL_SCOPE_HINTS|commercial_contracts|GDPR|ADMIN_KEYWORDS/)

console.log('query routing checks passed')
