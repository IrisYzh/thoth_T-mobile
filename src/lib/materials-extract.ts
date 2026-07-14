// ============================================
// Material text extraction
// ============================================
//
// Centralized PDF / text / image preparation for downstream LLM consumption.
//
// Two consumers:
//   1. `/v1/smes/{id}/knowledge/synthesize` — pulls TEXT from PDF / .txt / .md
//      materials and joins into combinedText for the synthesis prompt.
//   2. `/v1/smes/{id}/materials/{material_id}/extract` — produces an immediate
//      "what's in this file + what's missing + next question" card during the
//      SME interview UX. Image files get passed through as `image_url` blocks
//      for vision-capable models instead of being OCR'd to text.
//
// The single shared helper avoids two routes drifting on character caps,
// truncation logic, and MIME detection.

import { supabaseAdmin } from '@/lib/supabase'
import type { LlmContentBlock } from '@/lib/claude'

// Per-material text cap (was 2000 — far too small, PDFs are 2-3k chars/page).
// 15k chars ≈ 5-8 PDF pages, fits comfortably in Sonnet's context window
// alongside the rest of the synthesis prompt + interview transcript.
export const MATERIAL_TEXT_CAP = 15000

export type ExtractedTextMaterial = {
  kind: 'text'
  material_id: string
  title: string
  file_type: string                  // MIME
  text: string                       // already capped at MATERIAL_TEXT_CAP
  pages_total?: number               // PDF only
  pages_read?: number                // PDF only — how many pages fit in the cap
  text_truncated: boolean            // true if original content exceeded cap
}

export type ExtractedImageMaterial = {
  kind: 'image'
  material_id: string
  title: string
  file_type: string                  // MIME (image/png, image/jpeg, ...)
  signed_url: string                 // pre-signed Supabase storage URL (valid for ~10 min)
}

export type ExtractFailure = {
  kind: 'failed'
  material_id: string
  reason: string
}

export type ExtractedMaterial = ExtractedTextMaterial | ExtractedImageMaterial | ExtractFailure

const IMAGE_MIME_PREFIX = 'image/'
const PDF_MIME = 'application/pdf'
const TEXT_MIMES = new Set(['text/plain', 'text/markdown'])

const SIGNED_URL_TTL_SECONDS = 10 * 60 // 10 min — generous for the LLM call latency

export function isImageMime(mime: string): boolean {
  return mime.startsWith(IMAGE_MIME_PREFIX)
}

export function isPdfMime(mime: string): boolean {
  return mime === PDF_MIME
}

export function isTextMime(mime: string): boolean {
  return TEXT_MIMES.has(mime)
}

/**
 * Download + extract a single material. Routes by MIME:
 *   - PDF  → pdf-parse (real text extraction, was Blob.text() hack)
 *   - text → buffer.toString('utf-8')
 *   - image → signed URL for vision-LLM passthrough
 * Returns a discriminated union — callers branch on `kind`.
 */
export async function extractMaterial(material: {
  material_id: string
  title: string
  file_type: string
  storage_path: string
}): Promise<ExtractedMaterial> {
  const { material_id, title, file_type, storage_path } = material

  // Image → no text extraction; produce a signed URL for vision.
  if (isImageMime(file_type)) {
    const { data, error } = await supabaseAdmin.storage
      .from('sme-docs')
      .createSignedUrl(storage_path, SIGNED_URL_TTL_SECONDS)
    if (error || !data?.signedUrl) {
      return { kind: 'failed', material_id, reason: `signed-url failed: ${error?.message || 'unknown'}` }
    }
    return { kind: 'image', material_id, title, file_type, signed_url: data.signedUrl }
  }

  // PDF / text → download blob.
  const { data, error } = await supabaseAdmin.storage.from('sme-docs').download(storage_path)
  if (error || !data) {
    return { kind: 'failed', material_id, reason: `download failed: ${error?.message || 'no data'}` }
  }

  if (isPdfMime(file_type)) {
    try {
      // Dynamic import — pdf-parse is Node-only, must be in a `runtime = 'nodejs'`
      // route. Importing at the top would crash Edge bundling.
      const { PDFParse } = await import('pdf-parse')
      const buffer = Buffer.from(await data.arrayBuffer())
      const parser = new PDFParse({ data: buffer })
      try {
        const parsed = await parser.getText()
        const fullText = (parsed.text || '').trim()
        const pagesTotal = parsed.pages?.length ?? 0
        const truncated = fullText.length > MATERIAL_TEXT_CAP
        const text = truncated ? fullText.slice(0, MATERIAL_TEXT_CAP) : fullText
        // Estimate pages_read by character ratio. Imperfect but informative.
        const pagesRead = pagesTotal > 0 && fullText.length > 0
          ? Math.min(pagesTotal, Math.max(1, Math.ceil((text.length / fullText.length) * pagesTotal)))
          : pagesTotal
        return {
          kind: 'text',
          material_id, title, file_type,
          text,
          pages_total: pagesTotal,
          pages_read: pagesRead,
          text_truncated: truncated,
        }
      } finally {
        await parser.destroy()
      }
    } catch (err: any) {
      return { kind: 'failed', material_id, reason: `pdf-parse failed: ${err?.message || 'unknown'}` }
    }
  }

  if (isTextMime(file_type)) {
    const buffer = Buffer.from(await data.arrayBuffer())
    const fullText = buffer.toString('utf-8').trim()
    const truncated = fullText.length > MATERIAL_TEXT_CAP
    const text = truncated ? fullText.slice(0, MATERIAL_TEXT_CAP) : fullText
    return {
      kind: 'text',
      material_id, title, file_type,
      text,
      text_truncated: truncated,
    }
  }

  return { kind: 'failed', material_id, reason: `unsupported file_type: ${file_type}` }
}

/**
 * For the synthesize route: convert extracted material into a short header +
 * text block. Image materials are skipped (synthesize doesn't see images;
 * those flow through the `/extract` endpoint and its summary card instead).
 */
export function formatMaterialForSynthesis(m: ExtractedMaterial): string {
  if (m.kind === 'text') {
    const truncationNote = m.text_truncated ? ' (truncated)' : ''
    const pagesNote = m.pages_total
      ? ` · pages ${m.pages_read ?? '?'} of ${m.pages_total}`
      : ''
    return `[Material: ${m.title}${pagesNote}${truncationNote}]\n${m.text}`
  }
  if (m.kind === 'image') {
    // Image materials don't participate in synthesize's text-only LLM call —
    // they're surfaced via /extract during interview. Include a stub here so
    // the synthesizer at least knows the material exists.
    return `[Material: ${m.title} (image — see /extract summary)]`
  }
  return ''
}
