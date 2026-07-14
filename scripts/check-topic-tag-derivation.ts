import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  buildEntryMetadataFromSme,
  deriveTopicTagFromMetadata,
  getEntryTopics,
} from '../src/lib/tagged-topics'

// ──────────────────────────────────────────────────────────────────────
// L3 (Steps A–D) contract tests.
//
// Validates:
//   1. deriveTopicTagFromMetadata produces consistent output from any
//      shape of metadata input (full / partial / empty / null).
//   2. buildEntryMetadataFromSme handles SMEs with no tagged_topics yet
//      (just-signed-up edge case).
//   3. getEntryTopics prefers metadata, falls back to legacy topic_tag,
//      and always returns at least 'untagged' (never empty / undefined).
//   4. Step D migration (012) drops the topic_tag column.
//   5. kbApi.create defensively strips topic_tag from payloads (no crash
//      on column-not-found after migration runs).
//   6. SYNTHESIS_SYSTEM_PROMPT no longer asks the LLM for topic_tag.
// ──────────────────────────────────────────────────────────────────────

// (1) Derivation function
assert.deepEqual(
  deriveTopicTagFromMetadata({
    practice_area: ['privacy'],
    topic: ['dpia'],
    jurisdiction: ['eu'],
  }),
  ['privacy', 'dpia'],
  'practice_area + topic combine; jurisdiction excluded from chip set'
)

assert.deepEqual(
  deriveTopicTagFromMetadata({}),
  ['untagged'],
  'empty metadata falls back to "untagged"'
)

assert.deepEqual(
  deriveTopicTagFromMetadata(null),
  ['untagged'],
  'null metadata falls back to "untagged"'
)

assert.deepEqual(
  deriveTopicTagFromMetadata({
    practice_area: ['privacy', 'privacy', 'employment'],
    topic: ['dpia'],
  }),
  ['privacy', 'employment', 'dpia'],
  'duplicates de-duplicated; order preserved'
)

const lots = deriveTopicTagFromMetadata({
  practice_area: ['a', 'b', 'c'],
  topic: ['d', 'e', 'f', 'g'],
})
assert.ok(lots.length <= 5, `cap at 5 tags, got ${lots.length}`)

// (2) buildEntryMetadataFromSme
const fromSmeFull = buildEntryMetadataFromSme({
  domain: 'legal',
  tagged_topics: [
    { dimension: 'practice_area', value: 'privacy' },
    { dimension: 'topic', value: 'dpia' },
    { dimension: 'jurisdiction', value: 'eu' },
  ],
})
assert.deepEqual(fromSmeFull.department, ['legal'])
assert.deepEqual(fromSmeFull.practice_area, ['privacy'])
assert.deepEqual(fromSmeFull.topic, ['dpia'])
assert.deepEqual(fromSmeFull.jurisdiction, ['eu'])

const fromSmeEmpty = buildEntryMetadataFromSme({ domain: 'general' })
assert.deepEqual(fromSmeEmpty.department, ['general'])
assert.equal(fromSmeEmpty.practice_area, undefined,
  'SME with no tagged_topics → no practice_area key')

// (3) getEntryTopics with various input shapes
const topicsFromMetadata = getEntryTopics({
  metadata: { practice_area: ['privacy'], topic: ['dpia'] },
  topic_tag: ['this_should_be_ignored'],  // metadata wins
})
assert.equal(topicsFromMetadata.primary, 'privacy',
  'when metadata is populated, primary comes from practice_area[0] — legacy topic_tag is ignored')
assert.deepEqual(topicsFromMetadata.all, ['privacy', 'dpia'])

const topicsFromLegacy = getEntryTopics({
  metadata: {},
  topic_tag: ['some_legacy_tag', 'other_legacy'],
})
assert.equal(topicsFromLegacy.primary, 'some_legacy_tag',
  'empty metadata → fall back to legacy topic_tag')

const topicsFromNothing = getEntryTopics({})
assert.equal(topicsFromNothing.primary, 'untagged',
  'no metadata, no topic_tag → always return "untagged" floor')

// (4) Step D migration file exists and drops the column
const migrationsDir = path.join(process.cwd(), 'supabase/migrations')
const migrations = fs.readdirSync(migrationsDir)
  .filter(f => f.endsWith('.sql'))
  .map(f => fs.readFileSync(path.join(migrationsDir, f), 'utf8'))
  .join('\n')
assert.ok(
  /DROP COLUMN (IF EXISTS )?topic_tag/i.test(migrations),
  'a migration must DROP COLUMN topic_tag (L3 Step D)'
)

// (5) kbApi.create strips topic_tag defensively
const supabaseLib = fs.readFileSync(path.join(process.cwd(), 'src/lib/supabase.ts'), 'utf8')
assert.ok(
  /topic_tag:\s*_ignored/.test(supabaseLib),
  'kbApi.create must strip topic_tag from the insert payload to survive post-migration'
)

// (6) SYNTHESIS_SYSTEM_PROMPT must not request topic_tag from the LLM
const claudeLib = fs.readFileSync(path.join(process.cwd(), 'src/lib/claude.ts'), 'utf8')
// The prompt text shouldn't include a `"topic_tag":` field in the required-format JSON.
// (References inside comments / type definitions are fine — narrow the test to the prompt block.)
const promptMatch = claudeLib.match(/export const SYNTHESIS_SYSTEM_PROMPT = `([\s\S]*?)`/)
assert.ok(promptMatch, 'SYNTHESIS_SYSTEM_PROMPT must be defined')
const promptBody = promptMatch![1]
assert.equal(
  /"topic_tag"\s*:/i.test(promptBody),
  false,
  'SYNTHESIS_SYSTEM_PROMPT must not request topic_tag (L3 Step A)'
)
assert.equal(
  /topic_tag must be snake_case/i.test(promptBody),
  false,
  'SYNTHESIS_SYSTEM_PROMPT must not have the "topic_tag must be snake_case" rule (L3 Step A)'
)

console.log('L3 topic_tag derivation contract checks passed')
