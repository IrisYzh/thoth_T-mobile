// API: /api/title
// Generates a short (≤4 word) topic label for a conversation from the
// user's first question. Used by the user-side chat history sidebar.

import { NextRequest, NextResponse } from 'next/server'
import { callLLM, HAIKU_MODEL } from '@/lib/claude'

export const runtime = 'nodejs'

const SYSTEM_PROMPT = `You label a conversation with a short topic based on the user's first question.

Rules:
- Maximum 4 words (prefer 2-3).
- Title Case.
- No punctuation, no quotes, no trailing period.
- Summarize the subject, do not answer the question.
- Output ONLY the label, nothing else.

Examples:
Q: "How do I set up my work laptop and accounts?" -> Laptop And Account Setup
Q: "What benefits am I eligible for on day one?" -> Day One Benefits
Q: "每组讲几分钟" -> Presentation Time Per Group`

/** Trim an LLM/raw string down to a clean ≤4-word label. */
function sanitizeLabel(raw: string): string {
  return raw
    .replace(/["'`]/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[.。!！?？,，;；:：]+$/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join(' ')
    .trim()
}

export async function POST(req: NextRequest) {
  try {
    const { question } = await req.json()
    if (typeof question !== 'string' || !question.trim()) {
      return NextResponse.json({ error: 'question is required' }, { status: 400 })
    }

    const trimmed = question.trim().slice(0, 500)
    // Fallback label from the first words of the question if the LLM is down.
    const fallback = sanitizeLabel(trimmed) || 'New Chat'

    try {
      const res = await callLLM(
        SYSTEM_PROMPT,
        [{ role: 'user', content: trimmed }],
        20,
        HAIKU_MODEL
      )
      const label = sanitizeLabel(res.text)
      return NextResponse.json({ title: label || fallback })
    } catch {
      return NextResponse.json({ title: fallback })
    }
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
}
