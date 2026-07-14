// Delete approved KB entries that contain EVAL_FIXTURE:: markers.
// Run via: npx tsx scripts/delete-eval-fixtures.ts
import { createClient } from '@supabase/supabase-js'
import * as dotenv from 'dotenv'

dotenv.config({ path: '.env.local' })

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
const key = process.env.SUPABASE_SERVICE_ROLE_KEY!
const supabase = createClient(url, key)

async function main() {
  const { data, error } = await supabase
    .from('knowledge_entries')
    .select('entry_id, topic_tag, synthesized_answer')
    .ilike('synthesized_answer', '%EVAL_FIXTURE::%')

  if (error) { console.error(error); process.exit(1) }
  console.log(`Found ${data?.length ?? 0} fixture entries`)
  for (const e of data ?? []) {
    console.log(`  ${e.entry_id} :: ${e.topic_tag}`)
  }
  if (!data?.length) return

  const ids = data.map(e => e.entry_id)
  const { error: delErr } = await supabase
    .from('knowledge_entries')
    .delete()
    .in('entry_id', ids)
  if (delErr) { console.error(delErr); process.exit(1) }
  console.log(`Deleted ${ids.length} entries`)
}

main()
