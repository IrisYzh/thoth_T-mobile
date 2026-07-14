// ============================================
// GET /api/sme/entries?email=...
//
// Called by /sme/dashboard and /sme/knowledge to render the SME's library
// table. Returns the full set of knowledge_entries owned by the SME whose
// email is supplied (looked up via smeApi.getByEmail), shaped down to the
// fields the table actually displays so we don't ship raw embeddings or
// supporting_doc_ids over the wire.
//
// Output shape:
//   {
//     sme_id, full_name,
//     entries: Array<{
//       entry_id, question_framing, synthesized_answer,
//       status, metadata, topic_tag,
//       created_at, approved_at, next_review_due
//     }>
//   }
//
// 404 if email is unknown (no sme_profiles row). The legacy POST
// /api/sme/interview-resume endpoint still owns kb_entry_counts;
// callers that already have counts skip this call and use those.
// ============================================

import { NextRequest, NextResponse } from 'next/server'
import { smeApi, kbApi } from '@/lib/supabase'

export async function GET(req: NextRequest) {
  try {
    const email = req.nextUrl.searchParams.get('email')
    if (!email) {
      return NextResponse.json({ error: 'Missing query parameter: email' }, { status: 400 })
    }

    const normalizedEmail = email.trim().toLowerCase()
    const sme = await smeApi.getByEmail(normalizedEmail)
    if (!sme) {
      return NextResponse.json({ error: 'No SME profile for that email' }, { status: 404 })
    }

    const allEntries = await kbApi.getBySME(sme.sme_id)

    // Project to the fields the SME UI actually consumes. Keeping this list
    // explicit makes the contract auditable and prevents accidental shipping
    // of embedding/raw_transcript_id (raw_transcripts are never SME-visible).
    const entries = allEntries.map((e: any) => ({
      entry_id: e.entry_id,
      question_framing: e.question_framing,
      synthesized_answer: e.synthesized_answer,
      status: e.status,
      metadata: e.metadata ?? null,
      topic_tag: e.topic_tag ?? null,
      exposable_to_users: !!e.exposable_to_users,
      created_at: e.created_at,
      approved_at: e.approved_at ?? null,
      next_review_due: e.next_review_due ?? null,
    }))

    return NextResponse.json({
      sme_id: sme.sme_id,
      full_name: sme.full_name,
      entries,
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
