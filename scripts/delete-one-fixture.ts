import { createClient } from '@supabase/supabase-js'
import * as dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

async function main() {
  const marker = process.argv[2] || 'EVAL_FIXTURE::commercial_contracts'
  const { data } = await supabase
    .from('knowledge_entries')
    .select('entry_id, topic_tag')
    .ilike('synthesized_answer', `%${marker}%`)
  console.log(`Found ${data?.length ?? 0} entries matching ${marker}`)
  if (!data?.length) return
  const ids = data.map(e => e.entry_id)
  await supabase.from('knowledge_entries').delete().in('entry_id', ids)
  console.log(`Deleted: ${ids.join(', ')}`)
}
main()
