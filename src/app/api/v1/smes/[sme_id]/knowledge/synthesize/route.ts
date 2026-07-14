import { NextRequest, NextResponse } from 'next/server'
import { requireBenchmarkAuth } from '@/lib/auth'
import { smeApi, kbApi, interviewApi, materialsApi } from '@/lib/supabase'
import { callLLM, parseSynthesisEntries, SYNTHESIS_SYSTEM_PROMPT, SONNET_MODEL, SYNTHESIS_TIMEOUT_MS } from '@/lib/claude'
import { dbEntryToSpec } from '@/lib/v1-mappers'
import { extractMaterial, formatMaterialForSynthesis } from '@/lib/materials-extract'
import { buildEntryMetadataFromSme, deriveTopicTagFromMetadata } from '@/lib/tagged-topics'
import { createValidatedReviewPacket } from '@/lib/synthesis-validation'

// pdf-parse runs in Node only (uses Buffer + native binary). Force Node runtime
// so the materials-extract helper (dynamically imports pdf-parse for PDFs)
// works on Vercel.
export const runtime = 'nodejs'

export async function POST(req: NextRequest, { params }: { params: Promise<{ sme_id: string }> }) {
  const authError = requireBenchmarkAuth(req)
  if (authError) return authError

  try {
    const { sme_id } = await params
    const sme = await smeApi.getById(sme_id)
    if (!sme) return NextResponse.json({ error: 'SME not found', code: 'NOT_FOUND' }, { status: 404 })

    const body = await req.json()
    const interview_ids = Array.isArray(body.interview_ids) ? body.interview_ids : []
    const material_ids = Array.isArray(body.material_ids) ? body.material_ids : []
    const { topic } = body
    if (!topic) return NextResponse.json({ error: 'Missing required field: topic', code: 'MISSING_FIELDS' }, { status: 400 })

    // Load interview transcripts.
    //
    // Strip a trailing `role: 'assistant'` turn (an open Thoth follow-up
    // with no SME answer) before joining. Evaluator harnesses that POST one
    // big SME dump and immediately synthesize would otherwise leave the
    // synthesis LLM staring at an unanswered question, which invites
    // fabrication and wastes entry slots. Normal multi-turn interviews end
    // on `role: 'user'` and are unaffected.
    const interviewTexts = (await Promise.all(interview_ids.map(async (id: string) => {
      const session = await interviewApi.getById(id)
      if (session?.message_history) {
        const history = session.message_history as any[]
        const trimmed = history.length && history[history.length - 1]?.role === 'assistant'
          ? history.slice(0, -1)
          : history
        return trimmed.map((m: any) =>
          `${m.role === 'assistant' ? 'Thoth' : 'SME'}: ${m.content}`
        ).join('\n')
      }
      return ''
    }))).filter(Boolean)

    // Load material content via the shared extractor.
    //   - PDFs are parsed with pdf-parse (real text), not Blob.text() (which
    //     produces binary garbage for real PDFs).
    //   - Per-material char cap raised from 2000 -> 15000 (MATERIAL_TEXT_CAP) so
    //     a typical 5-8 page PDF actually fits.
    //   - Image materials don't get text-extracted here; they flow through the
    //     /extract endpoint's vision LLM during interview UX. We log a stub
    //     so synthesizer at least knows the material exists.
    //   - Extraction failures land as `kind: 'failed'` — surfaced via
    //     console.warn so problems are visible in Vercel logs.
    const materialTexts: string[] = []
    for (const mid of material_ids) {
      const mat = await materialsApi.getById(mid)
      if (!mat) continue
      const extracted = await extractMaterial({
        material_id: mat.material_id,
        title: mat.title,
        file_type: mat.file_type,
        storage_path: mat.storage_path,
      })
      if (extracted.kind === 'failed') {
        console.warn(`[synthesize] material ${mid} extract failed: ${extracted.reason}`)
        continue
      }
      const formatted = formatMaterialForSynthesis(extracted)
      if (formatted) materialTexts.push(formatted)
    }

    const combinedText = [
      interviewTexts.length ? `INTERVIEW TRANSCRIPTS:\n${interviewTexts.join('\n\n---\n\n')}` : '',
      materialTexts.length ? `SUPPORTING MATERIALS:\n${materialTexts.join('\n\n---\n\n')}` : '',
    ].filter(Boolean).join('\n\n')

    if (!combinedText.trim()) {
      return NextResponse.json({ error: 'No content found from the provided interview_ids or material_ids', code: 'NO_CONTENT' }, { status: 400 })
    }

    let granularEntries = [] as ReturnType<typeof parseSynthesisEntries>
    let synthesisUsage: any = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, model: SONNET_MODEL }
    const validated = await createValidatedReviewPacket({
      source: combinedText,
      topic,
      synthesize: async feedback => {
        const request = [
          `Synthesize this content about "${topic}" into knowledge base entries:`,
          feedback ? `VALIDATION FEEDBACK:\n${feedback}` : '',
          combinedText,
        ].filter(Boolean).join('\n\n')
        const result = await callLLM(
          SYNTHESIS_SYSTEM_PROMPT,
          [{ role: 'user', content: request }],
          4000,
          SONNET_MODEL,
          SYNTHESIS_TIMEOUT_MS
        )
        synthesisUsage = result.usage
        granularEntries = parseSynthesisEntries(result.text, combinedText, topic)
        return granularEntries
      },
    })

    // Store source IDs as a structured object in supporting_doc_ids so GET /knowledge/{id}
    // can reconstruct sources correctly (spec requires interviews[] and materials[]).
    const sourceDocs = { interviews: interview_ids, materials: material_ids }

    // L3 Step 0: inherit SME's tagged_topics into per-entry metadata. Was
    // missing on the v1 path (legacy /api/sme/interview had it) so v1 entries
    // landed with metadata = {}, falling out of every facet filter and forcing
    // the LLM topic_tag to be the only routing signal.
    //
    // L3 Step A: topic_tag is no longer LLM-emitted. Derive deterministically
    // from the same metadata each entry was seeded with — single source of
    // truth, no more drift between SME-confirmed facets and LLM free-form tags.
    const entryMetadata = buildEntryMetadataFromSme(sme as any)

    // v1 benchmark clients approve only the entry_id returned by this endpoint.
    // Store a consolidated first entry so the approved row contains every
    // critical SME fact; keep granular drafts behind it for the product review UI.
    const entriesForStorage = [
      validated.packet,
      ...granularEntries.filter(entry =>
        entry.question_framing !== validated.packet.question_framing ||
        entry.synthesized_answer !== validated.packet.synthesized_answer
      ),
    ]
    const createdRows = await Promise.all(entriesForStorage.map(e =>
      kbApi.create({
        sme_id,
        topic_tag: deriveTopicTagFromMetadata(entryMetadata),
        question_framing: e.question_framing,
        synthesized_answer: e.synthesized_answer,
        retrieval_metadata: e.retrieval_metadata,
        answer_policy: e.answer_policy,
        structured_content: e.structured_content,
        exposable_to_users: e.exposable_to_users,
        status: 'draft',
        supporting_doc_ids: sourceDocs as any,
        metadata: entryMetadata,
      })
    ))
    const insertedIds = createdRows.map(row => row.entry_id)
    const bestRow = await kbApi.getById(insertedIds[0])

    return NextResponse.json({
      ...dbEntryToSpec(bestRow),
      usage: synthesisUsage,
      synthesis_validation: {
        mode: validated.mode,
        valid: validated.validation.valid,
        missing_anchor_count: validated.validation.missing.length,
        unsupported_anchor_count: validated.validation.unsupported.length,
      },
    }, { status: 201 })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
