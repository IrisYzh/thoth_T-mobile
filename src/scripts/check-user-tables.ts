// Quick diagnostic: does the Supabase project the APP connects to actually
// have the user-account tables? Run:
//   npx dotenv -e .env.local -- tsx src/scripts/check-user-tables.ts

import { createClient } from '@supabase/supabase-js'

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local')
  process.exit(1)
}

const ref = url.replace(/^https?:\/\//, '').split('.')[0]
console.log(`\nApp is configured to use Supabase project: ${ref}`)
console.log(`(${url})\n`)

const supa = createClient(url, key)

async function main() {
  for (const table of ['app_users', 'user_conversations']) {
    const { error, count } = await supa.from(table).select('*', { count: 'exact', head: true })
    if (error) {
      console.log(`❌ ${table}: ${error.message}`)
    } else {
      console.log(`✅ ${table}: exists (rows = ${count ?? 0})`)
    }
  }
  console.log('')
}

main()
