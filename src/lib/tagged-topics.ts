// ============================================
// TaggedTopic — multi-dimensional facet model for SME expertise
// ============================================
//
// Each SME's `sme_profiles.tagged_topics` (jsonb) is an array of these.
// The dimension is CLOSED vocabulary (set per-department in profile-prompts);
// the value is OPEN vocabulary (LLM-extracted or user-entered).

export type TopicDimension =
  | 'practice_area'   // legal only — Trade Compliance, IP, Privacy, ...
  | 'business_action' // legal only — Contract Review, Dispute Resolution, ...
  | 'jurisdiction'    // all depts  — Federal, EU/GDPR, Washington State, ...
  | 'audience'        // all depts  — B2B Enterprise, Internal HR, Consumer, ...
  | 'system'          // it_security only — SaaS Management, Endpoint Security, ...
  | 'function'        // it_security / finance — Incident Response, Audit, ...
  | 'topic'           // catch-all — anything that doesn't fit specific dimensions

export interface TaggedTopic {
  value: string             // the human-readable tag, e.g. "Contract Review"
  dimension: TopicDimension // bucket — backend-only, not shown to user
  is_core: boolean          // true = ⭐ core expertise; false = familiar with
  is_new?: boolean          // true = user introduced (not in suggestion library)
}

// ============================================
// Helpers
// ============================================

/** Derive the legacy `topics: text[]` value from a tagged_topics array.
 *  Backward-compat shim — kept until all callsites read tagged_topics directly. */
export function deriveTopicsArray(tagged: TaggedTopic[] | unknown): string[] {
  if (!Array.isArray(tagged)) return []
  return tagged
    .map(t => (t && typeof t === 'object' && typeof (t as any).value === 'string') ? (t as any).value : null)
    .filter((v): v is string => !!v)
}

/** Promote a string array (e.g. `sub_areas` from /api/v1/smes spec) into
 *  TaggedTopic objects. Used for benchmark API where the evaluator sends
 *  a flat string[] — we default each tag to dimension='topic', is_core=true. */
export function stringArrayToTagged(values: string[] | unknown): TaggedTopic[] {
  if (!Array.isArray(values)) return []
  return values
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map(value => ({
      value: value.trim(),
      dimension: 'topic' as TopicDimension,
      is_core: true,
      is_new: false,
    }))
}

/** Normalize a possibly-malformed tagged_topics blob coming from DB / API. */
export function normalizeTaggedTopics(input: unknown): TaggedTopic[] {
  if (!Array.isArray(input)) return []
  const validDims: TopicDimension[] = [
    'practice_area', 'business_action', 'jurisdiction', 'audience',
    'system', 'function', 'topic',
  ]
  const out: TaggedTopic[] = []
  for (const item of input) {
    if (!item || typeof item !== 'object') continue
    const v = (item as any).value
    if (typeof v !== 'string' || !v.trim()) continue
    const dim = (item as any).dimension
    out.push({
      value: v.trim(),
      dimension: validDims.includes(dim) ? dim : 'topic',
      is_core: Boolean((item as any).is_core),
      is_new: Boolean((item as any).is_new),
    })
  }
  return out
}

/** Group tagged topics by dimension — useful for backend routing logic
 *  (which still cares about practice_area vs jurisdiction etc.). */
export function groupByDimension(tagged: TaggedTopic[]): Record<TopicDimension, TaggedTopic[]> {
  const out: Record<TopicDimension, TaggedTopic[]> = {
    practice_area: [], business_action: [], jurisdiction: [], audience: [],
    system: [], function: [], topic: [],
  }
  for (const t of tagged) {
    if (out[t.dimension]) out[t.dimension].push(t)
  }
  return out
}

// L3 helper: convert an SME's tagged_topics + domain into the per-entry
// metadata blob that synthesize routes pass to kbApi.create. Used by both
// the legacy /api/sme/interview synthesize action AND the v1 contract
// /v1/smes/{id}/knowledge/synthesize route (those were drifted — legacy
// populated metadata, v1 did not, so v1 entries had empty metadata and
// fell out of every facet filter).
export function buildEntryMetadataFromSme(sme: {
  domain?: string
  tagged_topics?: unknown
}): Record<string, string[]> {
  const tagged = normalizeTaggedTopics(sme?.tagged_topics)
  const metadata: Record<string, string[]> = {
    department: sme?.domain ? [sme.domain] : [],
  }
  for (const t of tagged) {
    if (!t?.dimension || !t?.value) continue
    metadata[t.dimension] = metadata[t.dimension] || []
    if (!metadata[t.dimension].includes(t.value)) {
      metadata[t.dimension].push(t.value)
    }
  }
  return metadata
}

// L3 helper: derive the legacy topic_tag column value from the per-entry
// metadata. Single source of truth — topic_tag is no longer LLM-emitted.
// Returns ['untagged'] when metadata is empty so the column NOT NULL
// constraint is satisfied and downstream displays show a sensible fallback.
export function deriveTopicTagFromMetadata(
  metadata: Record<string, string[]> | null | undefined
): string[] {
  if (!metadata) return ['untagged']
  const practice = Array.isArray(metadata.practice_area) ? metadata.practice_area : []
  const topic = Array.isArray(metadata.topic) ? metadata.topic : []
  const tags = Array.from(new Set([...practice, ...topic])).filter(Boolean)
  return tags.length > 0 ? tags.slice(0, 5) : ['untagged']
}

// Design-handoff status taxonomy — what an SME sees in the dashboard /
// review screens. Mirrors the README's 5-status set, mapped from our DB.
//
//   DB status         | UI label             | Color role
//   ------------------+----------------------+------------------
//   draft             | Pending              | warning (amber)
//   pending_review    | Approved             | info (blue)  — SME approved, with admin
//   approved          | Published            | success (green) — live in KB
//   rejected          | Changes requested    | error (red)  — admin needs SME to revise
//   stale             | Stale                | neutral gray — review_due fired
//
// Keeping "Approved" semantically aligned with the green Approve button the
// SME clicks on the review screen — when she clicks it, the entry shows up
// as "Approved" everywhere downstream until admin publishes ("Published").
export type DesignStatus = 'pending' | 'approved' | 'published' | 'changes_requested' | 'stale'

export function mapEntryStatus(
  dbStatus: string | null | undefined
): { status: DesignStatus; label: string; tone: 'warning' | 'info' | 'success' | 'error' | 'neutral' } {
  switch (dbStatus) {
    case 'pending_review':
      return { status: 'approved',          label: 'Approved',          tone: 'info' }
    case 'approved':
      return { status: 'published',         label: 'Published',         tone: 'success' }
    case 'rejected':
      return { status: 'changes_requested', label: 'Changes requested', tone: 'error' }
    case 'stale':
      return { status: 'stale',             label: 'Stale',             tone: 'neutral' }
    case 'draft':
    default:
      return { status: 'pending',           label: 'Pending',           tone: 'warning' }
  }
}

// Convert a per-entry metadata blob into the display structure the design
// expects on review / library cards. Maps the 7 backend dimensions onto the
// 5 visible categories from the design handoff:
//
//   Top chips:           practice_area[0] (★) + topic[0]
//   "Where this applies": Action (business_action) · Jurisdiction · Audience
//
// The two dimensions NOT shown to SMEs (`system`, `function`) stay in the
// DB blob untouched — they're consumed by query-time hybrid retrieval, not
// surfaced in the review UI. Returning empty arrays for missing fields
// lets callers `.map()` without guarding.
export type EntryDisplayTags = {
  practiceArea: string | null    // top ★ chip
  topic: string | null            // top › chip
  action: string[]                // "Action" row (rocket icon)
  jurisdiction: string[]          // "Jurisdiction" row (globe icon, multi-value)
  audience: string[]              // "Audience" row (users icon)
}

export function metadataToDisplayTags(
  metadata: Record<string, string[]> | null | undefined
): EntryDisplayTags {
  const m = metadata || {}
  const arr = (key: string) => Array.isArray(m[key]) ? m[key].filter(Boolean) : []
  return {
    practiceArea: arr('practice_area')[0] ?? null,
    topic:        arr('topic')[0] ?? null,
    action:       arr('business_action'),
    jurisdiction: arr('jurisdiction'),
    audience:     arr('audience'),
  }
}

// L3 Step C: every UI / API surface that used to read e.topic_tag should
// route through this helper. It prefers the structured metadata source of
// truth and only falls back to the legacy topic_tag column for entries
// created before Step A (LLM-emitted) and not yet covered by the Step B
// backfill (e.g. legacy v1 entries with metadata = {}).
//
// Returns:
//   { primary: string, secondary: string[], all: string[] }
//
// `primary` is what UIs render as the ★ chip and APIs as `topic`. It is
// guaranteed non-empty ('untagged' is the floor).
export function getEntryTopics(entry: {
  metadata?: Record<string, string[]> | null
  topic_tag?: string[] | string | null
}): { primary: string; secondary: string[]; all: string[] } {
  const metadata = entry.metadata || {}
  const fromMetadata = [
    ...(Array.isArray(metadata.practice_area) ? metadata.practice_area : []),
    ...(Array.isArray(metadata.topic) ? metadata.topic : []),
  ].filter(Boolean)

  // Legacy fallback for entries created before L3 Step A whose metadata
  // wasn't populated. Step B's backfill script handles entries with
  // metadata; this fallback covers ones with truly empty metadata.
  const fromLegacy = Array.isArray(entry.topic_tag)
    ? entry.topic_tag.filter(Boolean)
    : entry.topic_tag ? [entry.topic_tag].filter(Boolean) : []

  const merged = fromMetadata.length > 0 ? fromMetadata : fromLegacy
  const unique = Array.from(new Set(merged))
  const primary = unique[0] || 'untagged'
  const secondary = unique.slice(1)
  return { primary, secondary, all: unique.length > 0 ? unique : ['untagged'] }
}
