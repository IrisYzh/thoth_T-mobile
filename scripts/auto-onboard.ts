/**
 * scripts/auto-onboard.ts
 *
 * Auto-registers an SME via the existing /api/sme/* + /api/kb/* endpoints,
 * then auto-runs the multi-turn interview by having an "in-character SME"
 * LLM answer Thoth's questions based on a persona blurb, then triggers
 * synthesize + sme_approve + admin_approve so the KB ends up with
 * approved entries.
 *
 * Usage:
 *   tsx scripts/auto-onboard.ts A       # register Ostroff only
 *   tsx scripts/auto-onboard.ts B C D   # register Hanada, Patel, Wei
 *   tsx scripts/auto-onboard.ts ALL     # all 4 profiles
 *
 * Requires .env.local with: NEXT_PUBLIC_SUPABASE_URL, OPENROUTER_API_KEY,
 * BENCHMARK_API_KEY (for API auth). Reads scripts/profiles.json.
 *
 * Assumes a running dev server at API_BASE (default http://localhost:3000).
 */

import fs from 'fs'
import path from 'path'

type Profile = { code: string; topic: string; persona: string; profile_text: string }

const API_BASE = process.env.API_BASE || 'http://localhost:3000'
const OPENROUTER_KEY = process.env.OPENROUTER_API_KEY
const PERSONA_MODEL = process.env.PERSONA_MODEL || 'openai/gpt-4o-mini'
const MAX_TURNS = parseInt(process.env.MAX_TURNS || '12', 10)

if (!OPENROUTER_KEY) {
  console.error('ERROR: OPENROUTER_API_KEY not set (needed for the in-character SME LLM).')
  process.exit(1)
}

const profilesPath = path.join(process.cwd(), 'scripts/profiles.json')
const allProfiles: Profile[] = JSON.parse(fs.readFileSync(profilesPath, 'utf8'))

const args = process.argv.slice(2)
const targetCodes = args.length === 0 || args[0] === 'ALL'
  ? allProfiles.map(p => p.code)
  : args.map(a => a.toUpperCase())
const targets = allProfiles.filter(p => targetCodes.includes(p.code))
if (targets.length === 0) {
  console.error(`No matching profiles for ${targetCodes.join(', ')}`)
  process.exit(1)
}

async function postJSON(url: string, body: any) {
  const res = await fetch(`${API_BASE}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({ _parse_error: 'non-json' }))
  return { status: res.status, json }
}

// "Actor": play the SME in character, answering Thoth's most recent question.
async function inCharacterAnswer(persona: string, conversation: string): Promise<string> {
  const sys = `You are playing the role of an SME being interviewed for a corporate knowledge base.

CHARACTER:
${persona}

You will be shown a conversation transcript between Thoth (the interviewer) and yourself.
Respond to Thoth's most recent message in character, in 2-4 sentences.
Be specific and concrete: cite real-feeling facts, internal numbers, timelines, anti-patterns.
Do NOT break character. Do NOT add meta-commentary about the role-play.
Do NOT explicitly say you are an AI.`

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENROUTER_KEY}` },
    body: JSON.stringify({
      model: PERSONA_MODEL,
      max_tokens: 300,
      temperature: 0.4,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: `TRANSCRIPT SO FAR:\n\n${conversation}\n\nGive your next reply now (in character, 2-4 sentences).` },
      ],
    }),
  })
  const j = await res.json().catch(() => null) as any
  return j?.choices?.[0]?.message?.content?.trim() || '...'
}

async function processProfile(p: Profile) {
  console.log(`\n══════════════════════════════════════════════════════════════`)
  console.log(`Profile ${p.code}: ${p.persona.slice(0, 60)}...`)
  console.log(`══════════════════════════════════════════════════════════════`)

  // 1. EXTRACT — POST /api/sme/onboard { action: 'extract' }
  console.log('[1/6] Extracting profile via LLM...')
  const extractRes = await postJSON('/api/sme/onboard', {
    action: 'extract',
    raw_input: p.profile_text,
  })
  if (extractRes.status !== 200) {
    console.error(`  ❌ extract failed: ${JSON.stringify(extractRes.json).slice(0, 200)}`)
    return false
  }
  const draft = extractRes.json.draft_profile
  console.log(`  ✓ extracted: ${draft.full_name} (${draft.domain}), ${draft.topics?.length || 0} topics matched`)

  // 2. CREATE — POST /api/sme/onboard with profile fields
  console.log('[2/6] Saving SME profile...')
  const createRes = await postJSON('/api/sme/onboard', {
    full_name: draft.full_name,
    email: draft.email,
    title: draft.title,
    domain: draft.domain,
    topics: draft.topics,
    exclusions: draft.exclusions,
    routing_preferences: draft.routing_preferences,
  })
  if (createRes.status !== 200) {
    console.error(`  ❌ create failed: ${JSON.stringify(createRes.json).slice(0, 200)}`)
    return false
  }
  const sme = createRes.json.profile
  console.log(`  ✓ SME created: ${sme.sme_id}`)

  // 3. START INTERVIEW
  console.log(`[3/6] Starting interview on topic "${p.topic}"...`)
  const startRes = await postJSON('/api/sme/interview', {
    action: 'start',
    sme_id: sme.sme_id,
    topic: p.topic,
  })
  if (startRes.status !== 200) {
    console.error(`  ❌ interview start failed: ${JSON.stringify(startRes.json).slice(0, 200)}`)
    return false
  }
  const interviewId = startRes.json.interview_id
  let lastThothMessage: string = startRes.json.message
  console.log(`  ✓ interview started: ${interviewId}`)
  console.log(`  Q1: ${lastThothMessage.slice(0, 120)}${lastThothMessage.length > 120 ? '...' : ''}`)

  // 4. MULTI-TURN: SME-in-character answers Thoth's questions
  const transcript: Array<{ role: string; content: string }> = [
    { role: 'thoth', content: lastThothMessage },
  ]

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    // Generate in-character answer
    const conv = transcript.map(t =>
      `${t.role === 'thoth' ? 'Thoth' : 'SME'}: ${t.content}`,
    ).join('\n\n')
    const answer = await inCharacterAnswer(p.persona, conv)
    transcript.push({ role: 'sme', content: answer })
    console.log(`  A${turn}: ${answer.slice(0, 120)}${answer.length > 120 ? '...' : ''}`)

    // Post to interview
    const msgRes = await postJSON('/api/sme/interview', {
      action: 'message',
      interview_id: interviewId,
      message: answer,
    })
    if (msgRes.status !== 200) {
      console.error(`  ❌ turn ${turn} failed: ${JSON.stringify(msgRes.json).slice(0, 200)}`)
      return false
    }
    lastThothMessage = msgRes.json.message
    transcript.push({ role: 'thoth', content: lastThothMessage })
    console.log(`  Q${turn + 1}: ${lastThothMessage.slice(0, 120)}${lastThothMessage.length > 120 ? '...' : ''}`)

    if (msgRes.json.status === 'completed') {
      console.log(`  ✓ Interview ended naturally at turn ${turn + 1}`)
      break
    }
  }

  // 5. SYNTHESIZE
  console.log('[4/6] Synthesizing knowledge entries...')
  const synthRes = await postJSON('/api/sme/interview', {
    action: 'synthesize',
    interview_id: interviewId,
    sme_id: sme.sme_id,
  })
  if (synthRes.status !== 200) {
    console.error(`  ❌ synthesize failed: ${JSON.stringify(synthRes.json).slice(0, 300)}`)
    return false
  }
  const entries = synthRes.json.kb_entries || synthRes.json.entries || synthRes.json.knowledge_entries || []
  console.log(`  ✓ synthesized ${entries.length} entries`)

  // 6. APPROVE — sme_approve + admin_approve for each entry
  console.log('[5/6] SME-approving entries...')
  let approvedCount = 0
  for (const entry of entries) {
    const ar = await postJSON('/api/kb/approve', {
      action: 'sme_approve',
      kb_entry_id: entry.entry_id,
      sme_id: sme.sme_id,
    })
    if (ar.status === 200) approvedCount += 1
    else console.error(`    ! sme_approve failed for ${entry.entry_id}: ${ar.status} ${JSON.stringify(ar.json).slice(0, 200)}`)
  }
  console.log(`  ✓ ${approvedCount}/${entries.length} SME-approved`)

  console.log('[6/6] Admin-publishing entries...')
  let publishedCount = 0
  for (const entry of entries) {
    const ap = await postJSON('/api/kb/approve', {
      action: 'admin_approve',
      kb_entry_id: entry.entry_id,
    })
    if (ap.status === 200) publishedCount += 1
    else console.error(`    ! admin_approve failed for ${entry.entry_id}: ${ap.status} ${JSON.stringify(ap.json).slice(0, 200)}`)
  }
  console.log(`  ✓ ${publishedCount}/${entries.length} admin-published\n`)

  return true
}

;(async () => {
  console.log(`\nThoth auto-onboard`)
  console.log(`API_BASE:        ${API_BASE}`)
  console.log(`PERSONA_MODEL:   ${PERSONA_MODEL}`)
  console.log(`Targets:         ${targets.map(t => t.code).join(', ')}`)

  let ok = 0
  for (const p of targets) {
    const success = await processProfile(p)
    if (success) ok += 1
  }

  console.log(`\n══════════════════════════════════════════════════════════════`)
  console.log(`Done. ${ok}/${targets.length} profiles completed successfully.`)
  console.log(`══════════════════════════════════════════════════════════════\n`)
  process.exit(ok === targets.length ? 0 : 1)
})().catch(err => {
  console.error('FATAL:', err)
  process.exit(2)
})
