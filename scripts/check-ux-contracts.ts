import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const userChat = fs.readFileSync(path.join(process.cwd(), 'src/components/user/UserChat.tsx'), 'utf8')
const smeOnboarding = fs.readFileSync(path.join(process.cwd(), 'src/components/sme/SMEOnboarding.tsx'), 'utf8')

assert.ok(
  userChat.includes('Why this answer'),
  'User chat should expose an understandable "Why this answer" panel'
)
assert.ok(
  userChat.includes('Route details') && userChat.includes('Include this context'),
  'Routing UX should explain why the SME/admin route is useful and what to send next'
)
assert.ok(
  smeOnboarding.includes('What users will see')
    && smeOnboarding.includes('Facts captured')
    && smeOnboarding.includes('Boundaries and routing')
    && smeOnboarding.includes('Review cadence'),
  'SME review should separate user-facing answer, captured facts, boundaries, and review freshness'
)

console.log('UX contract checks passed')
