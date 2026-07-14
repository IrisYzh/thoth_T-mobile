// ============================================
// API: /api/sme/parse-resume
// Extract plain text from an uploaded resume file (PDF or TXT).
// Returns { text: string } — caller populates rawInput with it.
// ============================================

import { NextRequest, NextResponse } from 'next/server'

export const runtime = 'nodejs'

// PDF text extraction via unpdf — a serverless-first pdfjs wrapper that runs
// without any worker setup (pdf-parse's worker fails in the Vercel runtime and
// crashed this route to an HTML 500, seen client-side as "Unexpected token '<'").
// Imported lazily so the route module always loads even if extraction fails.
async function extractPdfText(buffer: Buffer): Promise<string> {
  const { getDocumentProxy, extractText } = await import('unpdf')
  const pdf = await getDocumentProxy(new Uint8Array(buffer))
  const { text } = await extractText(pdf, { mergePages: true })
  return (Array.isArray(text) ? text.join('\n') : text).trim()
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData()
    const file = formData.get('file') as File | null

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    const MAX_BYTES = 10 * 1024 * 1024 // 10 MB
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: 'File too large (max 10 MB)' }, { status: 400 })
    }

    const name = file.name.toLowerCase()
    const bytes = await file.arrayBuffer()
    const buffer = Buffer.from(bytes)

    let text = ''

    if (name.endsWith('.pdf')) {
      try {
        text = await extractPdfText(buffer)
      } catch (pdfErr: any) {
        console.error('parse-resume PDF error:', pdfErr)
        return NextResponse.json(
          { error: 'Could not read this PDF. Please paste your text directly, or try a .txt file.' },
          { status: 422 }
        )
      }
    } else {
      // Treat everything else (txt, md, rtf…) as UTF-8 text
      text = buffer.toString('utf-8').trim()
    }

    if (!text) {
      return NextResponse.json({ error: 'Could not extract any text from the file. Try a different format or paste your info directly.' }, { status: 422 })
    }

    return NextResponse.json({ text })
  } catch (error: any) {
    console.error('parse-resume error:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to parse file' },
      { status: 500 }
    )
  }
}
