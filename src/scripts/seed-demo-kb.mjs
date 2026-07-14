import fs from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const openAiKey = process.env.OPENAI_API_KEY
const openRouterKey = process.env.OPENROUTER_API_KEY
const EMBEDDING_MODEL = 'text-embedding-3-small'

if (!supabaseUrl || !serviceKey) {
  throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
}

const supabase = createClient(supabaseUrl, serviceKey)
const root = process.cwd()
const kbEntries = JSON.parse(fs.readFileSync(path.join(root, 'src/scripts/last-kb-entries.json'), 'utf8'))
const transcriptData = JSON.parse(fs.readFileSync(path.join(root, 'src/scripts/last-transcript.json'), 'utf8'))

const demoSme = {
  full_name: 'Patrick Chidsey',
  email: 'patrick.demo@gix.uw.edu',
  title: 'Assistant Director, Career Services & Industry Engagement',
  domain: 'career_services',
  topics: ['cpt', 'internship', 'techin_601', 'internship_search', 'career_coaching'],
  exclusions: ['fee_waiver', 'course_petitions', 'transcripts'],
  routing_preferences: [{ channel: 'email', priority: 1 }],
  availability: 'Demo SME for Project Thoth career services flow',
}

async function generateDemoEmbedding(text) {
  const apiKey = openAiKey || openRouterKey
  if (!apiKey) throw new Error('Missing OPENAI_API_KEY or OPENROUTER_API_KEY')
  const openRouter = !openAiKey
  const response = await fetch(openRouter
    ? 'https://openrouter.ai/api/v1/embeddings'
    : 'https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(openRouter ? { 'HTTP-Referer': 'http://localhost:3000', 'X-Title': 'Project Thoth' } : {}),
    },
    body: JSON.stringify({
      model: openRouter ? `openai/${EMBEDDING_MODEL}` : EMBEDDING_MODEL,
      input: text,
    }),
  })
  if (!response.ok) throw new Error(`Embedding generation failed: HTTP ${response.status}`)
  const data = await response.json()
  const embedding = data.data?.[0]?.embedding
  if (!Array.isArray(embedding) || embedding.length !== 1536) {
    throw new Error(`Unexpected ${EMBEDDING_MODEL} embedding response`)
  }
  return embedding
}

async function main() {
  const { data: sme, error: smeError } = await supabase
    .from('sme_profiles')
    .upsert(demoSme, { onConflict: 'email' })
    .select()
    .single()
  if (smeError) throw smeError

  const { data: session, error: sessionError } = await supabase
    .from('interview_sessions')
    .insert({
      sme_id: sme.sme_id,
      stage: 'completed',
      message_history: transcriptData.transcript,
      draft_profile: { topic: 'career_services' },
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
      messages: transcriptData.transcript,
      uploaded_doc_ids: [],
      synthesized_entry_ids: [],
    })
    .select()
    .single()
  if (transcriptError) throw transcriptError

  const createdIds = []

  for (const entry of kbEntries) {
    const textToEmbed = `${entry.question_framing}\n\n${entry.synthesized_answer}`
    const embedding = await generateDemoEmbedding(textToEmbed)

    const { data: created, error } = await supabase
      .from('knowledge_entries')
      .insert({
        sme_id: sme.sme_id,
        topic_tag: [entry.topic_tag],
        question_framing: entry.question_framing,
        synthesized_answer: entry.synthesized_answer,
        supporting_doc_ids: [],
        exposable_to_users: entry.exposable_to_users,
        raw_transcript_id: transcript.transcript_id,
        embedding,
        embedding_model: EMBEDDING_MODEL,
        status: 'approved',
        approved_by_sme_id: sme.sme_id,
        approved_at: new Date().toISOString(),
        next_review_due: new Date(Date.now() + 1000 * 60 * 60 * 24 * 180).toISOString(),
      })
      .select()
      .single()

    if (error) throw error
    createdIds.push(created.entry_id)
  }

  await supabase
    .from('raw_transcripts')
    .update({ synthesized_entry_ids: createdIds })
    .eq('transcript_id', transcript.transcript_id)

  console.log(`Seeded ${createdIds.length} approved KB entries for ${sme.full_name}.`)
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
