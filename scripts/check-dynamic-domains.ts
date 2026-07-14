import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const taxonomyDb = fs.readFileSync(path.join(root, 'src/lib/taxonomy-db.ts'), 'utf8')
const v1SmesRoute = fs.readFileSync(path.join(root, 'src/app/api/v1/smes/route.ts'), 'utf8')
const onboardRoute = fs.readFileSync(path.join(root, 'src/app/api/sme/onboard/route.ts'), 'utf8')

assert.ok(
  taxonomyDb.includes('export async function ensureDomainExists'),
  'taxonomy-db must export ensureDomainExists for free-form benchmark specializations'
)

assert.ok(
  taxonomyDb.includes('.from(\'sme_domains\')') && taxonomyDb.includes('upsert'),
  'ensureDomainExists must persist novel domains into sme_domains'
)

assert.ok(
  taxonomyDb.includes('.from(\'sme_domain_aliases\')') && taxonomyDb.includes('domain_value'),
  'ensureDomainExists must persist aliases into sme_domain_aliases'
)

assert.ok(
  v1SmesRoute.includes('ensureDomainExists(specialization)'),
  'POST /api/v1/smes must create unknown specialization domains instead of returning 400'
)

assert.ok(
  onboardRoute.includes('ensureDomainExists(domain)'),
  'normal SME onboarding create path should use the same domain source of truth'
)

assert.equal(
  /Invalid specialization/.test(v1SmesRoute),
  false,
  'benchmark SME creation must not reject unknown free-form specialization values'
)

console.log('dynamic domain checks passed')
