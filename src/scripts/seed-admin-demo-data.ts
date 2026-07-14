// ============================================
// SEED SCRIPT: populate the Admin Dashboard for demo
//
// Without this the dashboard reads 0/0/0 — fine for a clean dev DB,
// terrible for a sponsor demo. We seed three classes of signal so all
// three stat cards light up + the two tabs have content:
//
//   Pending Review    — knowledge_entries with status = 'pending_review'
//                       (Dana approved them; admin hasn't published yet).
//                       These need an `approved_by_sme_id` set so the UI
//                       knows who pushed them up the chain.
//   Open Gaps         — admin_queue rows with status='pending'
//                       (real questions users asked that fell to admin
//                       because no SME owns the area).
//   Repeated Qs       — admin_queue rows with occurrence_count > 1
//                       (the same question asked by multiple users, so
//                       admin sees the urgency).
//
// Idempotent: re-running upserts on stable keys, won't double-seed.
//
// Run with:
//   npx dotenv -e .env.local -- tsx src/scripts/seed-admin-demo-data.ts
// ============================================

import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey  = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!supabaseUrl || !serviceKey) {
  throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (source .env.local)')
}
const supabase = createClient(supabaseUrl, serviceKey)

// ─── Pending review entries (3) ─────────────────────────────────────────
// Dana drafted + approved these; they sit in `pending_review` waiting
// for admin to publish. The synthesized_answer is short — these are
// demo seeds, not real production content.
const PENDING_ENTRIES = [
  {
    question_framing: 'What is the standard liability cap clause for vendor MSAs?',
    synthesized_answer:
      "Vendor MSAs default to a liability cap equal to 12 months of fees paid under the agreement. " +
      "Caps below 6 months should be escalated to Legal. Uncapped liability terms require VP Legal sign-off.",
    metadata: { practice_area: ['Commercial Contracts'], topic: ['Liability & Indemnity'] },
  },
  {
    question_framing: 'Does T-Mobile need a DPA when vendor data is fully anonymized?',
    synthesized_answer:
      "If the data is truly anonymized under CCPA's definition (cannot reasonably be linked back to an individual), " +
      "no DPA is required. In practice, request the vendor's anonymization method in writing and have Privacy review " +
      "before relying on the exemption — re-identification risk shows up often.",
    metadata: { practice_area: ['Privacy'], topic: ['Vendor Contracts'] },
  },
  {
    question_framing: 'When does the 7-year contract retention clock start?',
    synthesized_answer:
      "The 7-year retention period begins on the date the agreement terminates or expires — not the signed date, " +
      "not the effective date. Renewals reset the clock for the renewal term but do not reset for the prior term unless " +
      "the language explicitly carries forward.",
    metadata: { practice_area: ['Commercial Contracts'], topic: ['Records Retention'] },
  },
]

// ─── Admin queue entries (4) ────────────────────────────────────────────
// Mix of singleton coverage gaps (Open Gaps) and one repeated question
// (occurrence_count = 4 — bumps Repeated Questions count from 0 → 1).
const QUEUE_ENTRIES = [
  {
    question: 'How do I request a new MacBook for my team?',
    routing_reason: 'No SME owns IT equipment requests yet.',
    topic_guess: 'it_equipment',
    occurrence_count: 1,
  },
  {
    question: "What's T-Mobile's 2026 holiday calendar?",
    routing_reason: 'No HR / People Ops SME has been onboarded.',
    topic_guess: 'hr_calendar',
    occurrence_count: 4,    // repeated — 4 different users hit this
  },
  {
    question: 'Where do I park at the Bellevue HQ as a contractor?',
    routing_reason: 'No Facilities SME has been onboarded.',
    topic_guess: 'facilities_parking',
    occurrence_count: 1,
  },
]

async function main() {
  // 1. Look up Dana — seed-legal-sme.ts must have run first.
  const { data: dana, error: smeErr } = await supabase
    .from('sme_profiles')
    .select('sme_id, full_name')
    .eq('email', 'dana.legal@t-mobile.com')
    .maybeSingle()
  if (smeErr) throw smeErr
  if (!dana) {
    throw new Error("Dana Whitfield not found. Run `tsx src/scripts/seed-legal-sme.ts` first.")
  }
  console.log(`✓ Found Dana: ${dana.full_name} (${dana.sme_id})`)

  // 2. Pending review entries — upsert by (sme_id, question_framing)
  for (const e of PENDING_ENTRIES) {
    const { data: existing } = await supabase
      .from('knowledge_entries')
      .select('entry_id')
      .eq('sme_id', dana.sme_id)
      .eq('question_framing', e.question_framing)
      .maybeSingle()

    if (existing) {
      console.log(`  · already present: ${e.question_framing.slice(0, 50)}…`)
      continue
    }

    const { error: insertErr } = await supabase
      .from('knowledge_entries')
      .insert({
        sme_id: dana.sme_id,
        question_framing: e.question_framing,
        synthesized_answer: e.synthesized_answer,
        metadata: e.metadata,
        supporting_doc_ids: [],
        exposable_to_users: true,
        status: 'pending_review',
        approved_by_sme_id: dana.sme_id,
        approved_at: new Date().toISOString(),
        // embedding intentionally null — admin publish is what produces the embedding
      })
    if (insertErr) throw insertErr
    console.log(`  ✓ pending: ${e.question_framing}`)
  }

  // 3. Admin queue entries — upsert by normalized_question
  for (const q of QUEUE_ENTRIES) {
    const normalized = q.question.toLowerCase().replace(/\s+/g, ' ').trim()

    const { data: existing } = await supabase
      .from('admin_queue')
      .select('queue_id')
      .eq('source', 'user_query')
      .eq('signal_type', 'routed_admin')
      .eq('payload->>normalized_question', normalized)
      .in('status', ['pending', 'in_review', 'needs_sme'])
      .maybeSingle()

    if (existing) {
      console.log(`  · queue already has: ${q.question.slice(0, 50)}…`)
      continue
    }

    const { error: insertErr } = await supabase
      .from('admin_queue')
      .insert({
        source: 'user_query',
        signal_type: 'routed_admin',
        payload: {
          question: q.question,
          normalized_question: normalized,
          latest_question: q.question,
          routing_reason: q.routing_reason,
          user_visible_reason: q.routing_reason,
          kb_matches_found: 0,
          highest_similarity: 0,
          confidence_score: 0,
        },
        topic_guess: q.topic_guess,
        priority: q.occurrence_count > 1 ? 'high' : 'normal',
        status: 'pending',
        occurrence_count: q.occurrence_count,
        last_seen_at: new Date().toISOString(),
      })
    if (insertErr) throw insertErr
    console.log(`  ✓ queue: ${q.question} (occ=${q.occurrence_count})`)
  }

  console.log('\nDone. Admin Dashboard should now show:')
  console.log(`  Pending Review : 3`)
  console.log(`  Open Gaps      : 3`)
  console.log(`  Repeated Qs    : 1`)
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
