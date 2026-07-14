import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const migrationPath = path.join(process.cwd(), 'supabase/migrations/schema.sql')
const sql = fs.readFileSync(migrationPath, 'utf8')
const lowerSql = sql.toLowerCase()
const allMigrations = fs
  .readdirSync(path.join(process.cwd(), 'supabase/migrations'))
  .filter(file => file.endsWith('.sql'))
  .sort()
  .map(file => fs.readFileSync(path.join(process.cwd(), 'supabase/migrations', file), 'utf8'))
  .join('\n')
const lowerAllMigrations = allMigrations.toLowerCase()

function indexOfRequired(fragment: string): number {
  const index = lowerSql.indexOf(fragment.toLowerCase())
  assert.notEqual(index, -1, `Missing required SQL fragment: ${fragment}`)
  return index
}

assert.equal(
  /not meant to be run|context only|user-defined/i.test(sql),
  false,
  'schema.sql must be an executable migration, not a schema dump'
)

const uuidExtension = indexOfRequired('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"')
const pgcryptoExtension = indexOfRequired('CREATE EXTENSION IF NOT EXISTS pgcrypto')
const vectorExtension = indexOfRequired('CREATE EXTENSION IF NOT EXISTS vector')
const smeProfiles = indexOfRequired('CREATE TABLE IF NOT EXISTS public.sme_profiles')
const interviewSessions = indexOfRequired('CREATE TABLE IF NOT EXISTS public.interview_sessions')
const rawTranscripts = indexOfRequired('CREATE TABLE IF NOT EXISTS public.raw_transcripts')
const knowledgeEntries = indexOfRequired('CREATE TABLE IF NOT EXISTS public.knowledge_entries')
const adminQueue = indexOfRequired('CREATE TABLE IF NOT EXISTS public.admin_queue')
const materials = indexOfRequired('CREATE TABLE IF NOT EXISTS public.materials')
const querySessions = indexOfRequired('CREATE TABLE IF NOT EXISTS public.query_sessions')
const smeDomains = indexOfRequired('CREATE TABLE IF NOT EXISTS public.sme_domains')
const smeDomainAliases = indexOfRequired('CREATE TABLE IF NOT EXISTS public.sme_domain_aliases')
const smeTopics = indexOfRequired('CREATE TABLE IF NOT EXISTS public.sme_topics')

assert.ok(uuidExtension < smeProfiles, 'uuid-ossp extension must be created before uuid_generate_v4() defaults')
assert.ok(pgcryptoExtension < smeProfiles, 'pgcrypto extension must be created before later gen_random_uuid() defaults')
assert.ok(vectorExtension < knowledgeEntries, 'vector extension must be created before vector(1536) columns')
assert.ok(smeProfiles < interviewSessions, 'sme_profiles must be created before interview_sessions FK references it')
assert.ok(interviewSessions < rawTranscripts, 'interview_sessions must be created before raw_transcripts FK references it')
assert.ok(rawTranscripts < knowledgeEntries, 'raw_transcripts must be created before knowledge_entries FK references it')
assert.ok(smeProfiles < adminQueue, 'sme_profiles must be created before admin_queue FK references it')
assert.ok(smeProfiles < materials, 'sme_profiles must be created before materials FK references it')
assert.ok(smeDomains < smeDomainAliases, 'sme_domains must be created before sme_domain_aliases FK references it')
assert.ok(smeDomains < smeTopics, 'sme_domains must be created before sme_topics FK references it')
assert.ok(smeProfiles < smeTopics, 'sme_profiles must be created before sme_topics owner FK references it')

indexOfRequired('embedding vector(1536)')
// topic_tag was dropped (former migration 012); the consolidated schema omits it.
indexOfRequired('retrieval_metadata jsonb')
indexOfRequired('answer_policy jsonb')
indexOfRequired('supporting_doc_ids jsonb')
indexOfRequired('uploaded_doc_ids jsonb')
indexOfRequired('synthesized_entry_ids jsonb')
indexOfRequired('assigned_sme_id uuid')
indexOfRequired('topic_guess text')
indexOfRequired('priority text not null default')
indexOfRequired('occurrence_count int not null default 1')

assert.equal(
  /user-defined/i.test(allMigrations),
  false,
  'Migrations must not contain schema-dump placeholder types'
)
assert.ok(
  lowerAllMigrations.includes('create or replace function public.match_kb_entries')
    || lowerAllMigrations.includes('create function public.match_kb_entries'),
  'Migrations must create match_kb_entries for benchmark query retrieval'
)
assert.ok(
  lowerAllMigrations.includes('retrieval_metadata jsonb') && lowerAllMigrations.includes('answer_policy jsonb'),
  'match_kb_entries must return KB metadata used by query decisions'
)

// Path C: structured_content column must exist across the migration chain
assert.ok(
  lowerAllMigrations.includes('structured_content jsonb'),
  'Migrations must add structured_content jsonb column (Path C)'
)
assert.ok(
  lowerAllMigrations.includes('idx_knowledge_entries_structured_content'),
  'Migrations must create GIN index on structured_content for performance'
)

assert.equal(
  /ALTER TABLE public\.admin_queue\s+DROP COLUMN IF EXISTS\s+(signal_type|payload|resolution)/i.test(allMigrations),
  false,
  'Migrations must not drop admin_queue columns still used by adminQueueApi and AdminDashboard'
)

console.log('migration sanity checks passed')
