// ============================================
// API: /api/query
// Main user-facing strict closed-book endpoint
// ============================================

import { NextRequest, NextResponse } from 'next/server'
import { generateEmbedding } from '@/lib/claude'
import { queryMatchesRouteTrigger } from '@/lib/kb-metadata'
import { analyzeEvidence, buildGroundedEvidenceAnswer, validateGroundedAnswer, type EvidenceEntry } from '@/lib/query-evidence'
import { classifyQueryPolicy } from '@/lib/query-policy'
import { rankHybridKbResults } from '@/lib/query-retrieval'
import { resolveDeterministicRoute } from '@/lib/query-routing'
import { adminQueueApi, kbApi, smeApi } from '@/lib/supabase'
import { getEntryTopics } from '@/lib/tagged-topics'
import { v4 as uuidv4 } from 'uuid'

const DISCLAIMER = 'This information is based on approved expert knowledge and does not constitute professional advice.'
const CONFIDENCE_THRESHOLD = parseFloat(process.env.CONFIDENCE_THRESHOLD ?? '0.75')

function ownershipIntent(question: string): boolean {
  return /\b(who|whom|which\s+(?:expert|sme|team|department|person|owner))\b/i.test(question)
    && /\b(handle|handles|own|owns|review|reviews|approve|approves|contact|responsible|lead|leads)\b/i.test(question)
}

async function logSignal(input: {
  signal_type: string
  question: string
  sessionId: string
  entryIds?: string[]
  highestSimilarity?: number
  priority?: 'normal' | 'high'
}) {
  try {
    await adminQueueApi.create({
      source: 'user_query',
      signal_type: input.signal_type,
      priority: input.priority || 'normal',
      payload: {
        question: input.question,
        session_id: input.sessionId,
        entry_ids: input.entryIds || [],
        highest_similarity: input.highestSimilarity || 0,
      },
    })
  } catch (error) {
    console.warn(`[query] Failed to log ${input.signal_type}: ${String(error)}`)
  }
}

function sourceRows(entries: EvidenceEntry[]) {
  return entries.map(entry => ({
    entry_id: entry.entry_id,
    topic_tag: getEntryTopics(entry as any).primary,
    exposable_to_users: true,
    sme_name: entry.sme_profiles?.full_name || 'Approved expert',
  }))
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const question = String(body.question || '').trim()
    if (!question) return NextResponse.json({ error: 'question is required' }, { status: 400 })

    const sessionId = String(body.session_id || uuidv4())
    const policy = classifyQueryPolicy(question)

    if (policy.decision === 'refuse' || policy.decision === 'unsupported_general') {
      await logSignal({
        signal_type: policy.decision === 'refuse' ? 'policy_refusal' : 'unsupported_general_request',
        question,
        sessionId,
      })
      return NextResponse.json({
        result: {
          action: 'routed_admin',
          answer: policy.response,
          routing_reason: policy.reason,
          kb_entries_used: [],
          confidence_score: 0,
          sources: [],
        },
        session_id: sessionId,
      })
    }

    if (policy.decision === 'ambiguous') {
      return NextResponse.json({
        result: {
          action: 'clarified',
          clarifying_question: policy.response,
          routing_reason: policy.reason,
          kb_entries_used: [],
          confidence_score: 0,
          sources: [],
        },
        session_id: sessionId,
      })
    }

    const embedding = await generateEmbedding(question)
    const candidates = await kbApi.semanticSearch(embedding, 0.15, 12)
    const ranked = rankHybridKbResults(candidates, question, [], CONFIDENCE_THRESHOLD)
    const strongEntries = ranked.results.filter((entry: any) =>
      Number(entry.similarity || 0) >= CONFIDENCE_THRESHOLD
      && entry.exposable_to_users !== false
      && entry.answer_policy?.answer_mode !== 'route'
      && !queryMatchesRouteTrigger(question, entry.retrieval_metadata)
    ) as unknown as EvidenceEntry[]
    const confidence = Number(strongEntries[0]?.similarity || 0)

    if (ranked.answerable && strongEntries.length && !ownershipIntent(question)) {
      const analysis = analyzeEvidence(strongEntries)
      const sources = sourceRows(analysis.entries)

      if (analysis.relationship === 'conflicting') {
        const entryIds = analysis.entries.map(entry => entry.entry_id)
        const allSMEs = await smeApi.getAll()
        const involvedIds = new Set(analysis.entries.map(entry => entry.sme_id))
        const involvedSMEs = allSMEs.filter(sme => involvedIds.has(sme.sme_id))
        await Promise.allSettled([
          kbApi.markConflict(entryIds),
          logSignal({
            signal_type: 'knowledge_conflict',
            question,
            sessionId,
            entryIds,
            highestSimilarity: confidence,
            priority: 'high',
          }),
        ])
        return NextResponse.json({
          result: {
            action: involvedSMEs.length ? 'routed_sme' : 'routed_admin',
            answer: buildGroundedEvidenceAnswer(analysis.entries, DISCLAIMER),
            routed_sme: involvedSMEs[0],
            routed_smes: involvedSMEs,
            routing_reason: 'Approved experts supplied conflicting guidance. The conflict was recorded for admin review.',
            kb_entries_used: entryIds,
            confidence_score: confidence,
            sources,
          },
          session_id: sessionId,
        })
      }

      const answer = buildGroundedEvidenceAnswer(analysis.entries, DISCLAIMER)
      const validation = validateGroundedAnswer(answer, analysis.entries, DISCLAIMER)
      if (validation.valid) {
        return NextResponse.json({
          result: {
            action: 'answered',
            answer,
            routing_reason: `${analysis.relationship} approved evidence`,
            kb_entries_used: analysis.entries.map(entry => entry.entry_id),
            confidence_score: confidence,
            sources,
          },
          session_id: sessionId,
        })
      }
      console.warn(`[query] Grounded answer validation failed: ${validation.reasons.join(' | ')}`)
    }

    const allSMEs = await smeApi.getAll()
    const route = resolveDeterministicRoute(question, allSMEs)
    const routedEmails = new Set((route?.routed_to || []).map(target => target.sme_email).filter(Boolean))
    const routedSMEs = allSMEs.filter(sme => routedEmails.has(sme.email))
    if (routedSMEs.length) {
      return NextResponse.json({
        result: {
          action: 'routed_sme',
          routed_sme: routedSMEs[0],
          routed_smes: routedSMEs,
          routing_reason: route?.routed_to.map(target => target.reason).join(' ') || 'Stored SME metadata matches the question.',
          kb_entries_used: [],
          confidence_score: confidence,
          sources: [],
        },
        session_id: sessionId,
      })
    }

    await logSignal({
      signal_type: 'unmatched_topic',
      question,
      sessionId,
      highestSimilarity: confidence,
      priority: 'high',
    })
    return NextResponse.json({
      result: {
        action: 'routed_admin',
        routing_reason: 'No approved knowledge or matching SME was found.',
        kb_entries_used: [],
        confidence_score: confidence,
        sources: [],
      },
      session_id: sessionId,
    })
  } catch (error: any) {
    console.error('Query API error:', error)
    return NextResponse.json({ error: error.message || 'Query failed' }, { status: 500 })
  }
}
