// ============================================
// POST /v1/smes/{sme_id}/materials/{material_id}/extract
//
// Called by the SME interview UI immediately after a PDF / text / image
// upload. Reads the material, asks Sonnet to summarize "what's in this file"
// + "what's NOT here relative to the interview topic" + "next question to
// ask the SME", and returns a small structured payload that the chat
// renders as a single Thoth message + follow-up question.
//
// Single material per call. The frontend aggregates covered/missing across
// multiple uploads client-side (keeps server stateless).
// ============================================

import { NextRequest, NextResponse } from 'next/server'
import { requireBenchmarkAuth } from '@/lib/auth'
import { smeApi, materialsApi } from '@/lib/supabase'
import {
  callLLM,
  parseMaterialExtract,
  MATERIAL_EXTRACT_SYSTEM_PROMPT,
  SONNET_MODEL,
  SYNTHESIS_TIMEOUT_MS,
  type LlmMessage,
  type LlmContentBlock,
} from '@/lib/claude'
import { extractMaterial } from '@/lib/materials-extract'

// pdf-parse requires Node runtime (Buffer + native binary). Vision requests
// are also large multipart-ish payloads that benefit from Node's body limits.
export const runtime = 'nodejs'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ sme_id: string; material_id: string }> }
) {
  const authError = requireBenchmarkAuth(req)
  if (authError) return authError

  try {
    const { sme_id, material_id } = await params

    const sme = await smeApi.getById(sme_id)
    if (!sme) {
      return NextResponse.json({ error: 'SME not found', code: 'NOT_FOUND' }, { status: 404 })
    }

    const material = await materialsApi.getById(material_id)
    if (!material || material.sme_id !== sme_id) {
      return NextResponse.json({ error: 'Material not found', code: 'NOT_FOUND' }, { status: 404 })
    }

    const body = await req.json().catch(() => ({}))
    const topic = typeof body.topic === 'string' && body.topic.trim()
      ? body.topic.trim()
      : (sme.domain || 'this domain')

    const extracted = await extractMaterial({
      material_id: material.material_id,
      title: material.title,
      file_type: material.file_type,
      storage_path: material.storage_path,
    })

    if (extracted.kind === 'failed') {
      return NextResponse.json({
        error: `Could not extract material: ${extracted.reason}`,
        code: 'EXTRACT_FAILED',
        material_id,
      }, { status: 422 })
    }

    // Build the LLM messages. Two shapes:
    //   - text materials: a single text prompt with the extracted text inline
    //   - image materials: a content-block message with the signed URL so the
    //     vision-capable model can read the image directly
    const userPrompt = `Interview topic: "${topic}"\n\nMaterial uploaded: "${material.title}"\n` +
      (extracted.kind === 'text'
        ? `Material content (extracted text):\n"""\n${extracted.text}\n"""`
        : `Material content: a screenshot/image is attached below.`)

    const messages: LlmMessage[] = extracted.kind === 'text'
      ? [{ role: 'user', content: userPrompt }]
      : [{
          role: 'user',
          content: [
            { type: 'text', text: userPrompt },
            { type: 'image_url', image_url: { url: extracted.signed_url } },
          ] as LlmContentBlock[],
        }]

    const llmResult = await callLLM(
      MATERIAL_EXTRACT_SYSTEM_PROMPT,
      messages,
      1200,
      SONNET_MODEL,
      SYNTHESIS_TIMEOUT_MS
    )
    const result = parseMaterialExtract(llmResult.text)

    // Common response shape — frontend renders this directly. Includes a
    // file_type hint so UI can show the right icon/label.
    const fileTypeLabel = extracted.kind === 'image'
      ? 'image'
      : material.file_type === 'application/pdf'
        ? 'pdf'
        : 'text'

    const pagesRead = extracted.kind === 'text' && extracted.pages_total
      ? `${extracted.pages_read ?? '?'} of ${extracted.pages_total}`
      : extracted.kind === 'image'
        ? '1 of 1'
        : null

    return NextResponse.json({
      material_id: material.material_id,
      filename: material.title,
      file_type: fileTypeLabel,
      pages_read: pagesRead,
      text_truncated: extracted.kind === 'text' ? extracted.text_truncated : false,
      covered: result.covered,
      missing: result.missing,
      next_question: result.next_question,
      usage: llmResult.usage,
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message, code: 'INTERNAL_ERROR' }, { status: 500 })
  }
}
