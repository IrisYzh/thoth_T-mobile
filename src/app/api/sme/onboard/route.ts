// ============================================
// API: /api/sme/onboard
// Actions:
//   POST { action: 'extract', raw_input }  → draft profile (no DB write)
//   POST { action: 'create', ...fields }   → save profile to DB
//   POST { ...fields } (no action)         → create profile (legacy)
//   GET  ?email=                           → fetch by email
//   GET  (no params)                       → list all SMEs
// ============================================

import { NextRequest, NextResponse } from 'next/server'
import { smeApi } from '@/lib/supabase'
import { extractProfile, callLLM } from '@/lib/claude'
import { ensureDomainExists, getDomainValues, normalizeDomainFromDb } from '@/lib/taxonomy-db'
import { buildProfileExtractionPrompt } from '@/lib/profile-prompts'
import { enrichInputWithUrls } from '@/lib/url-extract'
import { normalizeTaggedTopics, deriveTopicsArray, stringArrayToTagged } from '@/lib/tagged-topics'
import type { CreateSMEProfile } from '@/types'
import type { TaggedTopic } from '@/lib/tagged-topics'

// Extract structured TaggedTopic[] from raw SME text using the department-specific prompt.
async function extractTaggedTopics(rawInput: string, department: string): Promise<TaggedTopic[]> {
  const systemPrompt = await buildProfileExtractionPrompt(department)
  // (Anuj's callLLM doesn't yet accept temperature — defaults to 0.3, fine for extraction.)
  const { text } = await callLLM(systemPrompt, [{ role: 'user', content: rawInput }], 1200)
  // LLM returns either a bare JSON array or a JSON object wrapping one. Be tolerant.
  try {
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    const start = cleaned.search(/[[{]/)
    const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'))
    if (start === -1 || end === -1) return []
    const parsed = JSON.parse(cleaned.slice(start, end + 1))
    const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.tags) ? parsed.tags : [])
    return normalizeTaggedTopics(arr)
  } catch {
    return []
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { action } = body

    // --- LLM profile extraction (no DB write) ---
    if (action === 'extract') {
      const { raw_input } = body
      if (!raw_input?.trim()) {
        return NextResponse.json({ error: 'raw_input required' }, { status: 400 })
      }

      // If the input contains URLs (resume link, personal site, LinkedIn…),
      // fetch and inline their readable text so the LLM has real content.
      const enrichedInput = await enrichInputWithUrls(raw_input)

      const domains = await getDomainValues()
      const draft = await extractProfile(enrichedInput, domains)
      const canonicalDomain = await normalizeDomainFromDb(draft.domain) ?? 'general'

      // NEW: per-department structured tag extraction (Phase 2 redesign).
      // Returns TaggedTopic[] with dimension + is_core classification.
      const tagged_topics = await extractTaggedTopics(enrichedInput, canonicalDomain)

      return NextResponse.json({
        draft_profile: {
          ...draft,
          domain: canonicalDomain,
          tagged_topics,
          // Legacy fields for the existing UI (will be removed when register page
          // is fully migrated to TaggedTopicsEditor):
          topics: deriveTopicsArray(tagged_topics),
          raw_topics: draft.topics || [],
        },
        unmatched_topics: [],
      })
    }

    // --- Create / upsert SME profile ---
    const { full_name, email, title, domain, topics, tagged_topics, exclusions, routing_preferences } = body

    if (!full_name || !email || !domain) {
      return NextResponse.json(
        { error: 'full_name, email, and domain are required' },
        { status: 400 }
      )
    }

    const canonicalDomain = await ensureDomainExists(domain)

    const existing = await smeApi.getByEmail(email)
    if (existing) {
      return NextResponse.json({
        profile: existing,
        created: false,
        message: 'Welcome back! Your profile has been loaded.'
      })
    }

    // Normalize tagged_topics input. If caller only sent legacy `topics` string[],
    // promote each to {dimension: 'topic', is_core: true}.
    let finalTagged: TaggedTopic[] = normalizeTaggedTopics(tagged_topics)
    if (finalTagged.length === 0 && Array.isArray(topics) && topics.length > 0) {
      finalTagged = stringArrayToTagged(topics)
    }
    const finalTopics = topics && topics.length > 0 ? topics : deriveTopicsArray(finalTagged)

    const profile = await smeApi.create({
      full_name,
      email,
      title: title || undefined,
      domain: canonicalDomain.value,
      topics: finalTopics,            // legacy (derived)
      tagged_topics: finalTagged,     // new primary storage
      exclusions: exclusions || [],
      routing_preferences: routing_preferences || [],
      availability: 'available',
    } as CreateSMEProfile)

    return NextResponse.json({
      profile,
      created: true,
      message: `Welcome, ${full_name}! Your SME profile has been created.`
    })
  } catch (error: any) {
    console.error('SME onboard error:', error)
    return NextResponse.json(
      { error: error.message || 'Failed to create profile' },
      { status: 500 }
    )
  }
}

export async function GET(req: NextRequest) {
  const email = req.nextUrl.searchParams.get('email')

  if (!email) {
    const smes = await smeApi.getAll()
    return NextResponse.json({ smes })
  }

  const profile = await smeApi.getByEmail(email)
  if (!profile) {
    return NextResponse.json({ error: 'SME not found' }, { status: 404 })
  }

  return NextResponse.json({ profile })
}
