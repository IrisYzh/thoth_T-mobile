// ============================================
// SEED SCRIPT: T-Mobile Legal SME + one approved KB entry
//
// Drives the same shape the real onboarding → approve → publish flow
// produces, so the landing-page demo chips resolve to three distinct
// pipeline outcomes:
//
//   1. routed_sme   — "Can I sign a vendor contract that caps T-Mobile's
//                      liability at 12 months of fees?"  (legal SME owns
//                      contracts/liability, but no KB answer exists)
//   2. answered     — "What is T-Mobile's required retention period for
//                      signed customer contracts?"  (matches the approved
//                      KB entry seeded below)
//   3. routed_admin — "What is T-Mobile's process for sponsoring an H-1B
//                      work visa for a new hire?"  (no coverage → escalate)
//
// Embeddings are generated with the project's own generateEmbedding() so
// the stored vector matches what /api/query uses at query time (no
// zero-padding mismatch). The entry is inserted already-approved with the
// embedding — exactly the end state admin-publish produces.
//
// Run with:
//   npx dotenv -e .env.local -- tsx src/scripts/seed-legal-sme.ts
// ============================================

import { createClient } from '@supabase/supabase-js'
import { generateEmbedding } from '../lib/claude'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceKey) {
  throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (source .env.local)')
}

const supabase = createClient(supabaseUrl, serviceKey)

// ─── Legal SME profile ──────────────────────────────────────────────
// `topics` drives deterministic token-overlap routing; `tagged_topics`
// is the newer facet model used by the SME UI. `exclusions` lists what
// this SME does NOT cover — immigration/visas are excluded so the H-1B
// chip clearly escalates to admin rather than routing here.
const legalSme = {
  full_name: 'Dana Whitfield',
  email: 'dana.legal@t-mobile.com',
  title: 'Senior Counsel — Commercial Contracts & Privacy',
  domain: 'legal',
  topics: [
    'vendor_contracts',
    'contract_liability',
    'indemnity',
    'msa_review',
    'records_retention',
    'data_retention',
    'privacy',
    'ccpa',
  ],
  tagged_topics: [
    { value: 'Commercial Contracts', dimension: 'practice_area', is_core: true, is_new: false },
    { value: 'Privacy', dimension: 'practice_area', is_core: true, is_new: false },
    { value: 'Contract Review', dimension: 'business_action', is_core: true, is_new: false },
    { value: 'Records Retention', dimension: 'topic', is_core: true, is_new: false },
    { value: 'Liability & Indemnity', dimension: 'topic', is_core: true, is_new: false },
  ],
  exclusions: ['immigration', 'employment_visas', 'h1b', 'personal_legal_advice'],
  routing_preferences: [{ channel: 'email', priority: 1 }],
  availability: 'T-Mobile Legal — commercial contracts & privacy. Demo SME for Project Thoth.',
}

// ─── The one answerable KB entry (chip #2 → answered) ───────────────
const kbEntry = {
  question_framing: 'How long must T-Mobile retain signed customer contracts?',
  synthesized_answer:
    "T-Mobile retains signed customer contracts for a minimum of seven (7) years after the agreement terminates or expires, consistent with the company's records-retention schedule and the statute of limitations for commercial agreements. Contracts tied to regulated services (for example, those subject to FCC or state PUC recordkeeping rules) may need to be held longer where a specific regulation requires it. Never destroy a contract that is under a legal hold, regardless of the standard retention period. Once the retention period lapses, dispose of records only through the Legal-approved destruction process and log the disposal.",
  metadata: {
    practice_area: ['Commercial Contracts'],
    topic: ['Records Retention'],
  } as Record<string, string[]>,
}

const transcriptMessages = [
  { role: 'assistant', content: 'How long do we have to keep signed customer contracts before they can be disposed of?' },
  { role: 'sme', content: 'Minimum seven years after termination or expiry, longer if a regulation or legal hold applies. Disposal only via the Legal-approved destruction process.' },
]

async function main() {
  // 1. Upsert the SME (idempotent on email).
  const { data: sme, error: smeError } = await supabase
    .from('sme_profiles')
    .upsert(legalSme, { onConflict: 'email' })
    .select()
    .single()
  if (smeError) throw smeError
  console.log(`✓ SME ready: ${sme.full_name} (${sme.sme_id})`)

  const embedding = await generateEmbedding(`${kbEntry.question_framing}\n\n${kbEntry.synthesized_answer}`)
  console.log(`✓ Embedding generated (${embedding.length} dims)`)

  const now = new Date().toISOString()
  const nextReviewDue = new Date(Date.now() + 1000 * 60 * 60 * 24 * 180).toISOString()

  // 2. Idempotency: if this entry already exists for the SME, re-embed in place.
  const { data: existingRows, error: existErr } = await supabase
    .from('knowledge_entries')
    .select('entry_id')
    .eq('sme_id', sme.sme_id)
    .eq('question_framing', kbEntry.question_framing)
    .limit(1)
  if (existErr) throw existErr

  if (existingRows && existingRows.length > 0) {
    const entryId = existingRows[0].entry_id
    const { error } = await supabase
      .from('knowledge_entries')
      .update({
        synthesized_answer: kbEntry.synthesized_answer,
        metadata: kbEntry.metadata,
        embedding,
        exposable_to_users: true,
        status: 'approved',
        approved_by_sme_id: sme.sme_id,
        approved_at: now,
        next_review_due: nextReviewDue,
      })
      .eq('entry_id', entryId)
    if (error) throw error
    console.log(`✓ Updated existing KB entry in place: ${entryId}`)
    console.log('\nDone. Re-ran idempotently — no duplicate session/transcript created.')
    return
  }

  // 3. Fresh seed: session → transcript → approved entry (mirrors the real flow).
  const { data: session, error: sessionError } = await supabase
    .from('interview_sessions')
    .insert({
      sme_id: sme.sme_id,
      stage: 'completed',
      message_history: transcriptMessages,
      draft_profile: { domain: 'legal' },
      draft_entries: [],
    })
    .select()
    .single()
  if (sessionError) throw sessionError

  const { data: transcript, error: transcriptError } = await supabase
    .from('raw_transcripts')
    .insert({
      sme_id: sme.sme_id,
      session_id: session.session_id,
      messages: transcriptMessages,
      uploaded_doc_ids: [],
      synthesized_entry_ids: [],
    })
    .select()
    .single()
  if (transcriptError) throw transcriptError

  const { data: created, error: entryError } = await supabase
    .from('knowledge_entries')
    .insert({
      sme_id: sme.sme_id,
      question_framing: kbEntry.question_framing,
      synthesized_answer: kbEntry.synthesized_answer,
      metadata: kbEntry.metadata,
      supporting_doc_ids: [],
      exposable_to_users: true,
      raw_transcript_id: transcript.transcript_id,
      embedding,
      status: 'approved',
      approved_by_sme_id: sme.sme_id,
      approved_at: now,
      next_review_due: nextReviewDue,
    })
    .select()
    .single()
  if (entryError) throw entryError

  await supabase
    .from('raw_transcripts')
    .update({ synthesized_entry_ids: [created.entry_id] })
    .eq('transcript_id', transcript.transcript_id)

  console.log(`✓ Approved KB entry created: ${created.entry_id}`)
  console.log('\nDone. Demo chips should now resolve to routed_sme / answered / routed_admin.')
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
