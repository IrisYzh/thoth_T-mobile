// ============================================
// L3 Step B: backfill historical entries' topic_tag from metadata
//
// Before L3: topic_tag was LLM-emitted, free-form, sometimes inconsistent
// with the entry's own metadata (LLM might add "customer_analytics" tag
// even when SME's profile never included that facet).
//
// After L3 Step A: NEW entries derive topic_tag deterministically from
// metadata at insert time. But OLD entries still carry whatever the LLM
// produced — leaving the column inconsistent across the table.
//
// This script recomputes topic_tag = [...practice_area, ...topic] for
// every entry whose current value differs from the derived one. Idempotent
// (running twice is a no-op after the first pass). Defaults to dry-run;
// pass --apply to actually write.
//
// Usage:
//   tsx scripts/backfill-topic-tag-from-metadata.ts            (dry-run, prints diffs)
//   tsx scripts/backfill-topic-tag-from-metadata.ts --apply    (writes)
//   tsx scripts/backfill-topic-tag-from-metadata.ts --apply --limit=50  (cap for safety)
// ============================================

import { createClient } from '@supabase/supabase-js'
import { deriveTopicTagFromMetadata } from '../src/lib/tagged-topics'

const DRY_RUN = !process.argv.includes('--apply')
const limitArg = process.argv.find(a => a.startsWith('--limit='))
const LIMIT = limitArg ? parseInt(limitArg.split('=')[1], 10) : null

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in env.')
  console.error('Source .env.local first: `set -a; source .env.local; set +a; tsx scripts/backfill-topic-tag-from-metadata.ts`')
  process.exit(1)
}

const supabase = createClient(url, key)

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const sa = [...a].sort()
  const sb = [...b].sort()
  return sa.every((v, i) => v === sb[i])
}

async function main() {
  console.log(`[backfill] mode = ${DRY_RUN ? 'DRY RUN (no writes)' : 'APPLY (will write)'}`)
  if (LIMIT) console.log(`[backfill] limit = ${LIMIT} entries`)

  let query = supabase
    .from('knowledge_entries')
    .select('entry_id, topic_tag, metadata')
    .order('created_at', { ascending: true })
  if (LIMIT) query = query.limit(LIMIT)

  const { data: entries, error } = await query
  if (error) {
    console.error('[backfill] failed to load entries:', error)
    process.exit(1)
  }
  if (!entries || entries.length === 0) {
    console.log('[backfill] no entries found — nothing to do')
    return
  }

  let changedCount = 0
  let alreadyConsistent = 0
  let metadataEmptyCount = 0
  const samplesShown = { changed: 0, max: 5 }

  for (const e of entries) {
    const currentTags: string[] = Array.isArray(e.topic_tag) ? e.topic_tag : []
    const derivedTags = deriveTopicTagFromMetadata(e.metadata as any)
    const isMetadataEmpty = !e.metadata || Object.keys(e.metadata).length === 0
      || Object.values(e.metadata).every((v: any) => !Array.isArray(v) || v.length === 0)

    if (isMetadataEmpty) {
      metadataEmptyCount++
      continue  // skip — backfill would just produce ['untagged'], probably worse than existing LLM tag
    }

    if (arraysEqual(currentTags, derivedTags)) {
      alreadyConsistent++
      continue
    }

    changedCount++
    if (samplesShown.changed < samplesShown.max) {
      console.log(`  ${e.entry_id}: [${currentTags.join(', ')}] -> [${derivedTags.join(', ')}]`)
      samplesShown.changed++
    }

    if (!DRY_RUN) {
      const { error: updateError } = await supabase
        .from('knowledge_entries')
        .update({ topic_tag: derivedTags })
        .eq('entry_id', e.entry_id)
      if (updateError) {
        console.error(`[backfill] update failed for ${e.entry_id}:`, updateError)
      }
    }
  }

  console.log(`\n[backfill] scanned ${entries.length} entries`)
  console.log(`  already consistent:   ${alreadyConsistent}`)
  console.log(`  metadata empty (skipped): ${metadataEmptyCount}`)
  console.log(`  would change:         ${changedCount}`)
  if (DRY_RUN) {
    console.log(`\nRun with --apply to actually write these changes.`)
  } else {
    console.log(`\n[backfill] writes complete.`)
  }
}

main().catch(err => {
  console.error('[backfill] crashed:', err)
  process.exit(1)
})
