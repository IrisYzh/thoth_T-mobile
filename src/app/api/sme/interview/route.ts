// ============================================
// API: /api/sme/interview
// Conduct and save SME knowledge interviews
// ============================================

import { NextRequest, NextResponse } from 'next/server'
import { conductInterview, generateInterviewPlan, synthesizeKBEntries } from '@/lib/claude'
import { loadSeedQuestionLibrary } from '@/lib/interview-seeds'
import { interviewApi, kbApi, transcriptApi, smeApi } from '@/lib/supabase'
import type { InterviewMessage } from '@/types'
import { buildEntryMetadataFromSme, deriveTopicTagFromMetadata } from '@/lib/tagged-topics'
import { createValidatedReviewPacket } from '@/lib/synthesis-validation'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { action, sme_id, topic, interview_id, message, uploaded_doc_ids } = body

    // --- Start a new interview ---
    if (action === 'start') {
      if (!sme_id || !topic) {
        return NextResponse.json(
          { error: 'sme_id and topic required' },
          { status: 400 }
        )
      }

      const session = await interviewApi.create(sme_id)
      const sme = await smeApi.getById(sme_id)
      const seedLibrary = loadSeedQuestionLibrary(sme?.domain || 'general_sme')
      const interviewPlan = await generateInterviewPlan(sme, topic, seedLibrary.content)

      // Get first question from Claude
      const firstMessage = await conductInterview(
        [],
        `We are capturing knowledge about "${topic}".`,
        seedLibrary.content,
        { smeProfile: sme, interviewPlan, topic }
      )

      const messages: InterviewMessage[] = [{
        role: 'assistant',
        content: firstMessage,
        timestamp: new Date().toISOString()
      }]

      // Store topic in draft_profile; move to active stage
      await interviewApi.update(session.session_id, {
        draft_profile: {
          topic,
          seed_questions: seedLibrary.content,
          seed_source: seedLibrary.source,
          generated_interview_plan: interviewPlan
        },
        stage: 'interview_active',
        message_history: messages
      })

      return NextResponse.json({
        interview_id: session.session_id,
        message: firstMessage,
        status: 'in_progress'
      })
    }

    // --- Continue interview ---
    if (action === 'message') {
      if (!interview_id || !message) {
        return NextResponse.json(
          { error: 'interview_id and message required' },
          { status: 400 }
        )
      }

      const session = await interviewApi.getById(interview_id)
      if (!session) {
        return NextResponse.json({ error: 'Interview not found' }, { status: 404 })
      }

      const updatedMessages: InterviewMessage[] = [
        ...(session.message_history || []),
        {
          role: 'sme',
          content: message,
          timestamp: new Date().toISOString()
        }
      ]

      const sme = await smeApi.getById(session.sme_id)
      const draftProfile = session.draft_profile as any
      const seedQuestions = draftProfile?.seed_questions || loadSeedQuestionLibrary(sme?.domain || 'general_sme').content
      const assistantResponse = await conductInterview(
        updatedMessages,
        '',
        seedQuestions,
        {
          smeProfile: sme,
          interviewPlan: draftProfile?.generated_interview_plan || [],
          topic: draftProfile?.topic
        }
      )

      const isComplete = assistantResponse.toLowerCase().includes('let me prepare a summary')
        || assistantResponse.toLowerCase().includes('solid understanding')

      const finalMessages: InterviewMessage[] = [
        ...updatedMessages,
        {
          role: 'assistant',
          content: assistantResponse,
          timestamp: new Date().toISOString()
        }
      ]

      await interviewApi.update(interview_id, {
        message_history: finalMessages,
        stage: isComplete ? 'synthesis_review' : 'interview_active'
      })

      return NextResponse.json({
        message: assistantResponse,
        status: isComplete ? 'completed' : 'in_progress',
        interview_id
      })
    }

    // --- Synthesize and create KB drafts ---
    if (action === 'synthesize') {
      if (!interview_id || !sme_id) {
        return NextResponse.json(
          { error: 'interview_id and sme_id required' },
          { status: 400 }
        )
      }

      const session = await interviewApi.getById(interview_id)
      if (!session) {
        return NextResponse.json({ error: 'Interview not found' }, { status: 404 })
      }

      const topic: string = session.draft_profile?.topic || 'General Knowledge'
      const messageHistory: InterviewMessage[] = session.message_history || []

      // Save raw transcript (never exposed to end users)
      const docIds: string[] = Array.isArray(uploaded_doc_ids) ? uploaded_doc_ids : []
      const transcript = await transcriptApi.create(sme_id, interview_id, messageHistory, docIds)

      const sourceText = messageHistory
        .map(item => `${item.role === 'assistant' ? 'Thoth' : 'SME'}: ${item.content}`)
        .join('\n\n')
      let granularEntries = [] as Awaited<ReturnType<typeof synthesizeKBEntries>>
      const validated = await createValidatedReviewPacket({
        source: sourceText,
        topic,
        synthesize: async feedback => {
          granularEntries = await synthesizeKBEntries(messageHistory, topic, feedback)
          return granularEntries
        },
      })
      const synthesized = [
        validated.packet,
        ...granularEntries.filter(entry =>
          entry.question_framing !== validated.packet.question_framing
          || entry.synthesized_answer !== validated.packet.synthesized_answer
        ),
      ]

      // L3: metadata is the single source of truth for routing tags. Build
      // it from the SME's tagged_topics (using the shared helper that v1
      // synthesize also uses — no more drift between legacy and v1 paths).
      const sme = await smeApi.getById(sme_id)
      const defaultMetadata = buildEntryMetadataFromSme(sme as any)

      // L3 Step A: topic_tag derived deterministically from metadata, not
      // from whatever the LLM emitted. Single source of truth. SME refines
      // metadata per-entry on the review screen; topic_tag follows.
      const createdEntries = await Promise.all(
        synthesized.map(entry =>
          kbApi.create({
            sme_id,
            topic_tag: deriveTopicTagFromMetadata(defaultMetadata),
            question_framing: entry.question_framing,
            synthesized_answer: entry.synthesized_answer,
            exposable_to_users: entry.exposable_to_users,
            retrieval_metadata: entry.retrieval_metadata,
            answer_policy: entry.answer_policy,
            structured_content: entry.structured_content,
            supporting_doc_ids: docIds.length > 0 ? docIds : undefined,
            raw_transcript_id: transcript.transcript_id,
            status: 'draft',
            metadata: defaultMetadata,
          })
        )
      )

      // Update session: mark completed, store entry refs
      await interviewApi.update(interview_id, {
        stage: 'completed',
        draft_entries: createdEntries.map(e => ({
          entry_id: e.entry_id,
          topic_tag: e.topic_tag
        }))
      })

      return NextResponse.json({
        kb_entries: createdEntries,
        count: createdEntries.length,
        synthesis_validation: {
          mode: validated.mode,
          valid: validated.validation.valid,
          missing_anchor_count: validated.validation.missing.length,
          unsupported_anchor_count: validated.validation.unsupported.length,
        },
        message: 'Knowledge entries synthesized. Please review and approve each entry.'
      })
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })

  } catch (error: any) {
    console.error('Interview API error:', error)
    return NextResponse.json(
      { error: error.message || 'Interview failed' },
      { status: 500 }
    )
  }
}
