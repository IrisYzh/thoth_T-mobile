import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const initialSchema = fs.readFileSync(path.join(root, 'supabase/migrations/schema.sql'), 'utf8')
const taxonomySeed = initialSchema
const registerPage = fs.readFileSync(path.join(root, 'src/app/sme/register/page.tsx'), 'utf8')

assert.equal(
  /domain\s+text\s+not\s+null\s+check/i.test(initialSchema),
  false,
  'sme_profiles.domain must not use a hardcoded CHECK enum; sme_domains is the source of truth'
)

assert.equal(
  /TMOBILE_SUPPLEMENT_DOMAINS|GIX_EXCLUDED_DOMAIN_VALUES/.test(registerPage),
  false,
  'SME registration UI must not invent/filter domain values outside sme_domains'
)

const requiredDomains = [
  'business_markets',
  'consumer_markets',
  'customer_experience',
  'finance_operations',
  'legal_privacy',
  'legal_trade_compliance',
  'network_technology',
  'people_talent',
  'pt_recruiting',
  'nt_cybersecurity',
]

for (const domain of requiredDomains) {
  assert.ok(
    taxonomySeed.includes(`('${domain}'`),
    `sme_domains seed must include eval domain "${domain}"`
  )
}

const requiredAliases = [
  'privacy',
  'trade compliance',
  'business markets',
  'consumer markets',
  'cybersecurity',
  'recruiting',
]

for (const alias of requiredAliases) {
  assert.ok(
    taxonomySeed.includes(`('${alias}'`),
    `sme_domain_aliases seed must include alias "${alias}"`
  )
}

assert.ok(
  /foreign key\s*\(domain\)\s*references\s+sme_domains\(value\)/i.test(taxonomySeed),
  'sme_profiles.domain must be constrained by a foreign key to sme_domains(value)'
)

console.log('domain source-of-truth checks passed')
