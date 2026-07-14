// ============================================
// POST /api/sme/interview-resume
//
// Called by:
//   - /sme/dashboard on mount → "do I have unfinished work?"
//   - /sme/register on mount with ?resume=1 → hydrate state from last session
//
// Body: { email: string }
//
// Returns one of:
//   { has_in_progress: true, sme_id, full_name, interview_id, stage, screen,
//     draft_profile, message_history, draft_entries, topic, updated_at,
//     kb_entry_counts: { draft, pending_review, approved, rejected } }
//   { has_in_progress: false, sme_id?, full_name?,
//     kb_entry_counts?: {...} }
//
// kb_entry_counts is computed from knowledge_entries.status — gives the
// dashboard the numbers to render without a second round-trip.
// ============================================

import { NextRequest, NextResponse } from 'next/server'
import { interviewApi, kbApi } from '@/lib/supabase'

// Frontend screen IDs in /sme/register correspond 1:1 to DB stage values
// except for the transient `extracting` / `synthesizing` LLM-call states.
// `paste` is the initial screen, used when stage === 'input_received'.
const STAGE_TO_SCREEN: Record<string, string> = {
  input_received: 'paste',
  extracting: 'paste',                  // recover into the paste screen — extraction will be re-run
  profile_review: 'profile_review',
  boundaries_routing: 'boundaries',
  interview_active: 'interview',
  synthesis_review: 'synthesis_review',
  completed: 'done',
}

export async function POST(req: NextRequest) {
  try {
    const { email } = await req.json()
    if (!email || typeof email !== 'string') {
      return NextResponse.json({ error: 'Missing required field: email' }, { status: 400 })
    }

    const normalizedEmail = email.trim().toLowerCase()
    const { sme, session } = await interviewApi.getInProgressByEmail(normalizedEmail)

    // Brand-new sign-up: credential exists, no sme_profile yet (no /onboard
    // call has been made). Dashboard renders an empty state + "start your
    // first interview" CTA.
    if (!sme) {
      return NextResponse.json({ has_in_progress: false })
    }

    // Always include KB entry status counts so the dashboard has totals
    // without needing a second request.
    const allEntries = await kbApi.getBySME(sme.sme_id)
    const kb_entry_counts = {
      draft: 0,
      pending_review: 0,
      approved: 0,
      rejected: 0,
    }
    for (const e of allEntries) {
      const s = e.status as keyof typeof kb_entry_counts
      if (s in kb_entry_counts) kb_entry_counts[s]++
    }

    if (!session) {
      return NextResponse.json({
        has_in_progress: false,
        sme_id: sme.sme_id,
        full_name: sme.full_name,
        kb_entry_counts,
      })
    }

    const stage = String(session.stage || 'input_received')
    const screen = STAGE_TO_SCREEN[stage] || 'paste'

    return NextResponse.json({
      has_in_progress: true,
      sme_id: sme.sme_id,
      full_name: sme.full_name,
      interview_id: session.session_id,
      stage,
      screen,
      draft_profile: session.draft_profile ?? null,
      message_history: session.message_history ?? [],
      draft_entries: session.draft_entries ?? [],
      topic: (session as any).topic ?? null,
      updated_at: session.updated_at,
      kb_entry_counts,
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
