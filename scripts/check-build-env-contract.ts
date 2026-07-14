import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const supabasePath = path.join(process.cwd(), 'src/lib/supabase.ts')
const supabase = fs.readFileSync(supabasePath, 'utf8')

assert.equal(
  /process\.env\.(NEXT_PUBLIC_SUPABASE_URL|NEXT_PUBLIC_SUPABASE_ANON_KEY|SUPABASE_SERVICE_ROLE_KEY)!/.test(supabase),
  false,
  'supabase.ts must not require env vars at module import time; Next build imports API modules during page-data collection'
)
assert.ok(
  supabase.includes('SUPABASE_URL_FALLBACK') && supabase.includes('SUPABASE_KEY_FALLBACK'),
  'supabase.ts should provide explicit build-time fallbacks for missing Supabase env vars'
)

console.log('build env contract checks passed')
