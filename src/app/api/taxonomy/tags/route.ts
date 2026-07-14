// ============================================
// API: GET /api/taxonomy/tags?q=<prefix>
// Returns existing TaggedTopic values across all SMEs, optionally filtered
// by prefix substring. Powers the combobox auto-suggest in the
// TaggedTopicsEditor — prevents synonym pollution by surfacing existing tags
// before the user types a new one.
// ============================================

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { normalizeTaggedTopics } from '@/lib/tagged-topics'
import type { TaggedTopic } from '@/lib/tagged-topics'

export async function GET(req: NextRequest) {
  try {
    const q = (req.nextUrl.searchParams.get('q') || '').trim().toLowerCase()
    const dimension = req.nextUrl.searchParams.get('dimension') || null

    const { data, error } = await supabaseAdmin
      .from('sme_profiles')
      .select('tagged_topics, domain')

    if (error) throw error

    // Build a histogram: tag value → { dimension(s) seen, count, departments seen }
    type Stat = { value: string; dimension: string; count: number; departments: Set<string> }
    const stats = new Map<string, Stat>()
    for (const row of (data || [])) {
      const tagged = normalizeTaggedTopics(row.tagged_topics)
      for (const t of tagged) {
        if (dimension && t.dimension !== dimension) continue
        // Key by value+dimension since the same value can theoretically appear under different dims
        const key = `${t.value}::${t.dimension}`
        let s = stats.get(key)
        if (!s) {
          s = { value: t.value, dimension: t.dimension, count: 0, departments: new Set() }
          stats.set(key, s)
        }
        s.count++
        if (row.domain) s.departments.add(row.domain)
      }
    }

    let results = Array.from(stats.values())
    if (q) results = results.filter(s => s.value.toLowerCase().includes(q))
    results.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))

    return NextResponse.json({
      tags: results.slice(0, 20).map(s => ({
        value: s.value,
        dimension: s.dimension,
        count: s.count,
        departments: Array.from(s.departments),
      })),
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
