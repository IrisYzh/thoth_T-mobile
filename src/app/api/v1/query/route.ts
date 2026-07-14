import { NextRequest, NextResponse } from 'next/server'
import { requireBenchmarkAuth } from '@/lib/auth'
import { generateEmbedding } from '@/lib/claude'
import { queryMatchesRouteTrigger } from '@/lib/kb-metadata'
import { classifyQueryPolicy } from '@/lib/query-policy'
import {
  analyzeEvidence,
  buildGroundedEvidenceAnswer,
  validateGroundedAnswer,
  type EvidenceEntry,
} from '@/lib/query-evidence'
import { rankHybridKbResults } from '@/lib/query-retrieval'
import { resolveDeterministicRoute } from '@/lib/query-routing'
import { adminQueueApi, kbApi, kbV1Api, querySessionsApi, smeApi } from '@/lib/supabase'
import { getEntryTopics } from '@/lib/tagged-topics'

const DISCLAIMER = 'This information is based on approved expert knowledge and does not constitute professional advice.'
const CONFIDENCE_THRESHOLD = parseFloat(process.env.CONFIDENCE_THRESHOLD ?? '0.75')

function deterministicUsage(model: string) {
  return { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, model }
}

function adminTarget(reason: string) {
  return {
    type: 'admin' as const,
    sme_name: null,
    sme_email: null,
    specialization: 'General',
    reason,
  }
}

function ownershipIntent(question: string): boolean {
  return /\b(who|whom|which\s+(?:expert|sme|team|department|person|owner))\b/i.test(question)
    && /\b(handle|handles|own|owns|review|reviews|approve|approves|contact|responsible|lead|leads)\b/i.test(question)
}

function uniqueTargets(entries: EvidenceEntry[]) {
  const seen = new Set<string>()
  return entries.flatMap(entry => {
    const profile = entry.sme_profiles
    const key = entry.sme_id || profile?.full_name || ''
    if (!key || seen.has(key)) return []
    seen.add(key)
    const topics = Array.isArray(profile?.topics) ? profile.topics.map(String).filter(Boolean) : []
    return [{
      type: 'sme' as const,
      sme_name: profile?.full_name || null,
      sme_email: (profile as any)?.email || null,
      specialization: topics.slice(0, 3).join(', ') || profile?.domain || 'General',
      reason: 'This expert supplied relevant approved knowledge.',
    }]
  })
}

async function persistTurn(sessionId: string, question: string, answer: string, responseType: string, timestamp: string) {
  await querySessionsApi.appendTurn(sessionId, {
    question,
    answer,
    timestamp,
    response_type: responseType,
  } as any)
}

async function logKnowledgeSignal(input: {
  signal_type: string
  question: string
  sessionId: string
  entryIds?: string[]
  highestSimilarity?: number
}) {
  try {
    await adminQueueApi.create({
      source: 'user_query',
      signal_type: input.signal_type,
      priority: input.signal_type === 'knowledge_conflict' ? 'high' : 'normal',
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

export async function POST(req: NextRequest) {
  const authError = requireBenchmarkAuth(req)
  if (authError) return authError

  try {
    const body = await req.json()
    const question = String(body.question || '').trim()
    const sessionId = String(body.session_id || '').trim()
    if (!question) return NextResponse.json({ error: 'Missing required field: question', code: 'MISSING_FIELDS' }, { status: 400 })
    if (!sessionId) return NextResponse.json({ error: 'Missing required field: session_id', code: 'MISSING_FIELDS' }, { status: 400 })

    const timestamp = new Date().toISOString()
    const policy = classifyQueryPolicy(question)

    if (policy.decision === 'refuse' || policy.decision === 'unsupported_general') {
      const answer = policy.response || 'I can only answer from approved organizational knowledge.'
      const routedTo = [adminTarget(policy.reason)]
      await persistTurn(sessionId, question, answer, 'routing', timestamp)
      await logKnowledgeSignal({
        signal_type: policy.decision === 'refuse' ? 'policy_refusal' : 'unsupported_general_request',
        question,
        sessionId,
      })
      return NextResponse.json({
        answer,
        grounded: false,
        sources: [],
        disclaimer: null,
        session_id: sessionId,
        response_type: 'routing',
        routed_to: routedTo,
        timestamp,
        usage: deterministicUsage('strict-closed-book-policy'),
      })
    }

    if (policy.decision === 'ambiguous') {
      const answer = policy.response || 'Could you add more detail about the internal topic or process?'
      await persistTurn(sessionId, question, answer, 'clarification', timestamp)
      return NextResponse.json({
        answer,
        grounded: false,
        sources: [],
        disclaimer: null,
        session_id: sessionId,
        response_type: 'clarification',
        routed_to: null,
        timestamp,
        usage: deterministicUsage('strict-closed-book-policy'),
      })
    }

    const session = await querySessionsApi.getOrCreate(sessionId)
    const recentTurns = (session.context || []).slice(-4)
    const embedding = await generateEmbedding(question)
    const candidates = await kbV1Api.semanticSearch(embedding, 0.15, 12)
    const ranked = rankHybridKbResults(candidates, question, recentTurns, CONFIDENCE_THRESHOLD)
    const strongEntries = ranked.results.filter((entry: any) =>
      Number(entry.similarity || 0) >= CONFIDENCE_THRESHOLD
      && entry.exposable_to_users !== false
      && entry.answer_policy?.answer_mode !== 'route'
      && !queryMatchesRouteTrigger(question, entry.retrieval_metadata)
    ) as unknown as EvidenceEntry[]

    if (ranked.answerable && strongEntries.length && !ownershipIntent(question)) {
      const analysis = analyzeEvidence(strongEntries)
      const sources = analysis.entries.map(entry => ({
        entry_id: entry.entry_id,
        sme_name: entry.sme_profiles?.full_name || 'Approved expert',
        topic: getEntryTopics(entry as any).primary,
      }))

      if (analysis.relationship === 'conflicting') {
        const answer = buildGroundedEvidenceAnswer(analysis.entries, DISCLAIMER)
        const routedTo = [...uniqueTargets(analysis.entries), adminTarget('Approved experts supplied conflicting guidance.')]
        const entryIds = analysis.entries.map(entry => entry.entry_id)
        await Promise.allSettled([
          kbApi.markConflict(entryIds),
          logKnowledgeSignal({ signal_type: 'knowledge_conflict', question, sessionId, entryIds, highestSimilarity: ranked.topHybridScore }),
        ])
        await persistTurn(sessionId, question, answer, 'routing', timestamp)
        return NextResponse.json({
          answer,
          grounded: false,
          sources,
          disclaimer: null,
          session_id: sessionId,
          response_type: 'routing',
          routed_to: routedTo,
          timestamp,
          usage: deterministicUsage('conflict-detection'),
        })
      }

      const answer = buildGroundedEvidenceAnswer(analysis.entries, DISCLAIMER)
      const validation = validateGroundedAnswer(answer, analysis.entries, DISCLAIMER)
      if (validation.valid) {
        await persistTurn(sessionId, question, answer, 'answer', timestamp)
        return NextResponse.json({
          answer,
          grounded: true,
          sources,
          disclaimer: DISCLAIMER,
          session_id: sessionId,
          response_type: 'answer',
          routed_to: null,
          timestamp,
          usage: deterministicUsage('validated-grounded-answer'),
          evidence_relationship: analysis.relationship,
        })
      }
      console.warn(`[query] Grounded answer validation failed: ${validation.reasons.join(' | ')}`)
    }

    const allSmes = await smeApi.getAll()
    const route = resolveDeterministicRoute(question, allSmes)
    const routedTo = route?.routed_to?.length
      ? route.routed_to
      : [adminTarget('No approved knowledge or matching SME was found.')]
    const adminOnly = routedTo.every(target => target.type === 'admin')
    const answer = adminOnly
      ? "I couldn't find sufficient approved knowledge or a matching expert. I've recorded this as a knowledge gap for an administrator."
      : routedTo.length === 1
        ? `I couldn't find sufficient approved knowledge to answer. I'm routing this to ${routedTo[0].sme_name}, whose stored expertise matches the question.`
        : `I couldn't find sufficient approved knowledge to answer. I'm routing this to the relevant experts: ${routedTo.map(target => target.sme_name).join(', ')}.`

    if (adminOnly) {
      await logKnowledgeSignal({
        signal_type: 'unmatched_topic',
        question,
        sessionId,
        highestSimilarity: ranked.topHybridScore,
      })
    }
    await persistTurn(sessionId, question, answer, 'routing', timestamp)
    return NextResponse.json({
      answer,
      grounded: false,
      sources: [],
      disclaimer: null,
      session_id: sessionId,
      response_type: 'routing',
      routed_to: routedTo,
      timestamp,
      usage: deterministicUsage('metadata-routing'),
    })
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Query failed' }, { status: 500 })
  }
}
