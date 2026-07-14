import { createClient } from '@supabase/supabase-js'
import * as dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

async function main() {
  const { data } = await supabase
    .from('knowledge_entries')
    .select('topic_tag, synthesized_answer')
    .ilike('synthesized_answer', '%EVAL_FIXTURE::%')

  for (const e of data ?? []) {
    console.log(`=== ${e.topic_tag} ===`)
    console.log(e.synthesized_answer)
    console.log()
  }
}
main()
