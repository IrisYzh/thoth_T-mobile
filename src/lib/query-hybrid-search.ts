// ============================================
// Hybrid pgvector + metadata pre-filter with cascading fallback
//
// Proposal 1 (Hybrid Search): combine SQL WHERE filter on knowledge_entries.metadata
// with pgvector cosine ranking. Filter narrows the candidate set BEFORE distance
// is computed, dramatically improving precision when the facet extractor lands
// on the right dimensions.
//
// Proposal 3b (Cascading Retrieval): if the strict filter returns nothing or
// top similarity is poor, fall back to global vector search (no WHERE). Safety
// net for the case where facets were wrong / KB entries had no metadata.
//
// Implementation note: we don't modify the match_kb_entries RPC (avoid another
// SQL editor round-trip). Instead we over-fetch from vector RPC + filter in app.
// Trade-off: a single broad vector search rather than a narrowly-filtered one,
// so cost is slightly higher. Latency impact is minimal — both query the same
// pgvector index.
// ============================================

import { supabaseAdmin } from '@/lib/supabase'
import type { QueryFacets } from '@/lib/query-facets'

interface KbCandidate {
  entry_id: string
  sme_id: string
  topic_tag: string[] | string
  question_framing: string
  synthesized_answer: string
  exposable_to_users: boolean
  status: string
  similarity: number
  metadata?: Record<string, string[]>
  [k: string]: any
}

interface HybridSearchResult {
  results: KbCandidate[]
  usedFallback: boolean   // true if strict-filter returned nothing useful and we fell back to global
  filterStats: {
    rawCandidates: number  // how many came back from vector RPC
    afterFilter: number    // how many survived metadata filter
    facetsApplied: string[]
  }
}

/**
 * Run a hybrid pgvector + metadata search.
 *
 * Strategy:
 *   1. Vector RPC with a loose threshold + over-fetch (3x desired limit)
 *   2. Pull metadata for the candidate IDs in a single batched query
 *   3. Strict filter: entry must match ANY facet value in ANY specified dimension
 *      (any-overlap-any-dim wins — this is intentional because facets are noisy)
 *   4. Cascading fallback: if filtered set is too small OR top score is poor,
 *      return the unfiltered vector results instead (Proposal 3b).
 */
export async function hybridSearch(
  embedding: number[],
  facets: QueryFacets,
  options: { threshold?: number; limit?: number; cascadeMinHits?: number; cascadeMinScore?: number } = {}
): Promise<HybridSearchResult> {
  const threshold = options.threshold ?? 0.15
  const limit = options.limit ?? 8
  const cascadeMinHits = options.cascadeMinHits ?? 2
  const cascadeMinScore = options.cascadeMinScore ?? 0.40

  // -------- Step 1: vector RPC --------
  const { data: vectorRows, error } = await supabaseAdmin.rpc('match_kb_entries', {
    query_embedding: embedding,
    match_threshold: threshold,
    match_count: limit * 3,
  })
  if (error) throw error
  const rawCandidates: KbCandidate[] = (vectorRows || []) as KbCandidate[]

  if (rawCandidates.length === 0) {
    return {
      results: [],
      usedFallback: false,
      filterStats: { rawCandidates: 0, afterFilter: 0, facetsApplied: Object.keys(facets) },
    }
  }

  // -------- Step 2: enrich with metadata --------
  const ids = rawCandidates.map(c => c.entry_id)
  const { data: metaRows } = await supabaseAdmin
    .from('knowledge_entries')
    .select('entry_id, metadata')
    .in('entry_id', ids)
  const metaMap = new Map(
    (metaRows || []).map((m: any) => [m.entry_id, (m.metadata || {}) as Record<string, string[]>])
  )
  for (const c of rawCandidates) {
    c.metadata = metaMap.get(c.entry_id) || {}
  }

  // -------- Step 3: strict filter (Proposals 1 + 3a) --------
  const facetDims: [string, string[]][] = Object.entries(facets).filter(
    ([_, vs]) => Array.isArray(vs) && vs.length > 0
  ) as [string, string[]][]
  const facetsApplied = facetDims.map(([dim]) => dim)

  // If facet extractor returned nothing, skip filter entirely — just take vector top-K
  if (facetDims.length === 0) {
    return {
      results: rawCandidates.slice(0, limit),
      usedFallback: false,
      filterStats: { rawCandidates: rawCandidates.length, afterFilter: rawCandidates.length, facetsApplied },
    }
  }

  const filtered = rawCandidates.filter(c => {
    const m = c.metadata || {}
    // Any-overlap-any-dim: the entry matches if its metadata in ANY queried
    // dimension overlaps ANY of the candidate values. This is the loose
    // interpretation; a stricter "must match in every queried dim" would
    // exclude entries that are valid but happen to only carry one dimension.
    return facetDims.some(([dim, values]) => {
      const entryValues = Array.isArray(m[dim]) ? m[dim] : []
      return values.some(v => entryValues.includes(v))
    })
  })

  // -------- Step 4: cascading fallback (Proposal 3b) --------
  const topFilteredScore = filtered[0]?.similarity ?? 0
  const filteredEnough = filtered.length >= cascadeMinHits && topFilteredScore >= cascadeMinScore

  if (filteredEnough) {
    return {
      results: filtered.slice(0, limit),
      usedFallback: false,
      filterStats: { rawCandidates: rawCandidates.length, afterFilter: filtered.length, facetsApplied },
    }
  }

  // Fall back to unfiltered vector top-K. This is Anuj's existing baseline behaviour.
  return {
    results: rawCandidates.slice(0, limit),
    usedFallback: true,
    filterStats: { rawCandidates: rawCandidates.length, afterFilter: filtered.length, facetsApplied },
  }
}
