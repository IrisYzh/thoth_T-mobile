import { NextRequest, NextResponse } from 'next/server'
import { requireBenchmarkAuth } from '@/lib/auth'
import { kbApi, kbV1Api } from '@/lib/supabase'
import { generateEmbeddingWithMetadata } from '@/lib/claude'

export async function POST(req: NextRequest, { params }: { params: Promise<{ entry_id: string }> }) {
  const authError = requireBenchmarkAuth(req)
  if (authError) return authError

  try {
    const { entry_id } = await params
    const entry = await kbApi.getById(entry_id)
    if (!entry) return NextResponse.json({ error: 'Entry not found', code: 'NOT_FOUND' }, { status: 404 })
    if (entry.status !== 'pending_review') {
      return NextResponse.json({ error: 'Invalid state transition: entry must be in sme_approved status (pending_review in DB)', code: 'INVALID_TRANSITION' }, { status: 409 })
    }

    // Generate embedding at admin-approve time (matches our two-tier flow).
    // Path C: build clean embedding text from question_framing + synthesized_answer
    // (= SUMMARY, no structure labels) + structured_content.key_points (specific
    // facts that boost recall on detail-heavy queries). Skip empty key_points
    // for legacy entries — falls back to Anuj's simple-narrative behavior.
    const structured = (entry as any).structured_content as
      | { key_points?: string[] } | null | undefined
    const keyPointsText = Array.isArray(structured?.key_points) && structured.key_points.length > 0
      ? ' ' + structured.key_points.join('. ')
      : ''
    const embeddingText = `${entry.question_framing}\n${entry.synthesized_answer}${keyPointsText}`

    // Fail loud: silent embedding failure produced approved-but-unsearchable
    // entries during Luyao's E2E eval, sinking CAR scores invisibly. Retry
    // up to 3 times; on persistent failure, return 503 so fixture setup
    // notices and stops rather than producing half-broken KB.
    let embedding: number[] | null = null
    let embedding_model: string | null = null
    let lastErr: any = null
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const generated = await generateEmbeddingWithMetadata(embeddingText)
        embedding = generated.embedding
        embedding_model = generated.model
        break
      } catch (err: any) {
        lastErr = err
        console.warn(`[v1 admin-approve] Embedding attempt ${attempt}/3 failed: ${err?.message || err}`)
        if (attempt < 3) await new Promise(r => setTimeout(r, 500 * attempt)) // 0.5s, 1s
      }
    }
    if (!embedding) {
      return NextResponse.json({
        error: `Embedding generation failed after 3 attempts: ${lastErr?.message || 'unknown'}`,
        code: 'EMBEDDING_FAILED',
        entry_id,
      }, { status: 503 })
    }
    await kbApi.storeEmbedding(entry_id, { embedding, embedding_model: embedding_model! })

    const now = new Date().toISOString()
    await kbV1Api.adminApprove(entry_id)

    return NextResponse.json({ entry_id, status: 'approved', admin_approved_at: now })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
