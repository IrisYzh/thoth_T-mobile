'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Search, Filter, AlertCircle, Plus, X } from 'lucide-react'
import { DashboardShell } from '@/components/sme/journey/DashboardShell'
import { StatusPill } from '@/components/sme/journey/StatusPill'
import { metadataToDisplayTags, mapEntryStatus } from '@/lib/tagged-topics'

// ============================================
// /sme/knowledge — "My knowledge" library
//
// SME's full library of knowledge_entries (no 6-row cap unlike the
// dashboard). Three controls along the top:
//   - text search   → matches against question_framing + synthesized_answer
//   - status filter → all / pending / approved / published / changes /
//                     stale; counts shown next to each
//   - count chip    → showing N of M after filters
//
// Each card row shows: practice_area › topic chip pair, question_framing,
// status pill, action chips ("Where this applies" trio). Click → opens the
// future single-entry view (stubbed as a router.push for now).
// ============================================

type EntryRow = {
  entry_id: string
  question_framing: string
  synthesized_answer: string
  status: string
  metadata: Record<string, string[]> | null
  topic_tag: string[] | string | null
  created_at: string
  approved_at: string | null
}

const STATUS_FILTERS: Array<{ key: string; label: string; matches: (s: string) => boolean }> = [
  { key: 'all',       label: 'All',                matches: () => true },
  { key: 'pending',   label: 'Pending',            matches: s => s === 'draft' },
  { key: 'approved',  label: 'Approved',           matches: s => s === 'pending_review' },
  { key: 'published', label: 'Published',          matches: s => s === 'approved' },
  { key: 'changes',   label: 'Changes requested',  matches: s => s === 'rejected' },
  { key: 'stale',     label: 'Stale',              matches: s => s === 'stale' },
]

export default function SMEKnowledgePage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [profileName, setProfileName] = useState('')
  const [entries, setEntries] = useState<EntryRow[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string>('all')

  useEffect(() => {
    const storedEmail = sessionStorage.getItem('sme_email')
    if (!storedEmail) {
      router.replace('/sme/login')
      return
    }
    setEmail(storedEmail)

    let active = true
    fetch(`/api/sme/entries?email=${encodeURIComponent(storedEmail)}`)
      .then(async r => {
        if (!r.ok) {
          const body = await r.json().catch(() => ({}))
          throw new Error(body.error || `Could not load entries (HTTP ${r.status})`)
        }
        return r.json()
      })
      .then(data => {
        if (!active) return
        setEntries(data.entries || [])
        setProfileName(data.full_name || '')
      })
      .catch(err => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [router])

  // Pre-compute counts per filter key once so the filter buttons can show
  // them without recomputing on every keystroke into the search box.
  const counts = useMemo(() => {
    const out: Record<string, number> = {}
    for (const f of STATUS_FILTERS) {
      out[f.key] = entries.filter(e => f.matches(e.status)).length
    }
    return out
  }, [entries])

  const filteredEntries = useMemo(() => {
    const filterFn = STATUS_FILTERS.find(f => f.key === filter)?.matches || (() => true)
    const q = query.trim().toLowerCase()
    return entries.filter(e => {
      if (!filterFn(e.status)) return false
      if (!q) return true
      return (
        e.question_framing?.toLowerCase().includes(q) ||
        e.synthesized_answer?.toLowerCase().includes(q)
      )
    })
  }, [entries, query, filter])

  const displayName = profileName?.trim() || email.split('@')[0] || 'there'

  return (
    <DashboardShell
      activeNav="knowledge"
      user={{ name: displayName, title: 'Subject matter expert' }}
    >
      <div className="mb-6 flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="font-tmo text-[28px] font-extrabold text-tmo-ink tracking-tight">My knowledge</h1>
          <p className="mt-1 text-sm text-tmo-gray-600">
            Everything you've taught Thoth. Filter, search, and review.
          </p>
        </div>
        <button
          type="button"
          onClick={() => router.push('/sme/register')}
          className="inline-flex items-center gap-2 px-4 py-2 bg-tmo-magenta hover:bg-tmo-magenta-press text-white text-sm font-semibold rounded-full transition-colors"
        >
          <Plus size={14} />
          New interview
        </button>
      </div>

      {/* Search + filter bar */}
      <div className="mb-5 flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-tmo-gray-400" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search your knowledge…"
            className="w-full pl-9 pr-9 py-2 rounded-tmo-input border border-tmo-gray-300 bg-white text-sm focus:border-tmo-magenta focus:outline-none focus:ring-1 focus:ring-tmo-magenta font-tmo"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-tmo-gray-400 hover:text-tmo-ink"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <span className="text-xs text-tmo-gray-500 font-tmo">
          <Filter size={12} className="inline mr-1" />
          Showing {filteredEntries.length} of {entries.length}
        </span>
      </div>

      {/* Status filter chips */}
      <div className="mb-6 flex items-center gap-2 flex-wrap">
        {STATUS_FILTERS.map(f => {
          const isActive = filter === f.key
          const n = counts[f.key] ?? 0
          // Hide filters that match no entries (except "All") so the bar
          // doesn't clutter with stale/changes when there aren't any.
          if (f.key !== 'all' && n === 0) return null
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full border transition-colors font-tmo ${
                isActive
                  ? 'bg-tmo-ink text-white border-tmo-ink'
                  : 'bg-white text-tmo-gray-800 border-tmo-gray-300 hover:border-tmo-ink'
              }`}
            >
              {f.label}
              <span className={`text-[11px] ${isActive ? 'text-white/70' : 'text-tmo-gray-500'}`}>{n}</span>
            </button>
          )
        })}
      </div>

      {error && (
        <div className="mb-5 p-3 rounded-tmo-card bg-tmo-error-bg border border-tmo-error/30 text-sm text-tmo-error flex items-center gap-2 font-tmo">
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-tmo-gray-400 font-tmo">Loading your knowledge…</div>
      ) : filteredEntries.length === 0 ? (
        <div className="rounded-tmo-card border border-dashed border-tmo-gray-300 bg-white p-10 text-center">
          {entries.length === 0 ? (
            <>
              <p className="text-sm text-tmo-gray-600 mb-4">
                You haven't captured any knowledge yet.
              </p>
              <button
                type="button"
                onClick={() => router.push('/sme/register')}
                className="inline-flex items-center gap-2 px-4 py-2 bg-tmo-magenta hover:bg-tmo-magenta-press text-white text-sm font-semibold rounded-full transition-colors"
              >
                <Plus size={14} />
                Start your first interview
              </button>
            </>
          ) : (
            <p className="text-sm text-tmo-gray-600">No entries match that filter or search.</p>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {filteredEntries.map(entry => (
            <LibraryRow
              key={entry.entry_id}
              entry={entry}
              onClick={() => {
                // Reserved for future single-entry view; for now, dashboard.
                router.push('/sme/dashboard')
              }}
            />
          ))}
        </ul>
      )}
    </DashboardShell>
  )
}

function LibraryRow({ entry, onClick }: { entry: EntryRow; onClick: () => void }) {
  const tags = metadataToDisplayTags(entry.metadata)
  const tone = mapEntryStatus(entry.status).tone

  // Left rail color hints at status so a fast scan picks up state without
  // needing to read the pill. Matches the per-status tone tokens.
  const railClass = {
    warning: 'bg-tmo-warning',
    info: 'bg-tmo-info',
    success: 'bg-tmo-success',
    error: 'bg-tmo-error',
    neutral: 'bg-tmo-gray-300',
  }[tone] ?? 'bg-tmo-gray-300'

  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left rounded-tmo-card border border-tmo-gray-200 bg-white hover:border-tmo-magenta hover:shadow-tmo-card transition-all overflow-hidden flex"
      >
        <div className={`w-1 shrink-0 ${railClass}`} aria-hidden="true" />
        <div className="flex-1 p-4">
          <div className="flex items-start justify-between gap-3 mb-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              {tags.practiceArea && (
                <span className="text-[11px] font-semibold text-tmo-magenta-dark bg-tmo-magenta-100 px-2 py-0.5 rounded-full">
                  {tags.practiceArea}
                </span>
              )}
              {tags.topic && (
                <span className="text-[11px] text-tmo-gray-700 bg-tmo-gray-100 px-2 py-0.5 rounded-full">
                  {tags.topic}
                </span>
              )}
            </div>
            <StatusPill dbStatus={entry.status} />
          </div>
          <div className="font-tmo text-[15px] font-semibold text-tmo-ink leading-snug">
            {entry.question_framing}
          </div>
          <div className="mt-1 text-xs text-tmo-gray-500 line-clamp-1">
            {entry.synthesized_answer}
          </div>
          {(tags.action.length > 0 || tags.audience.length > 0 || tags.jurisdiction.length > 0) && (
            <div className="mt-3 flex items-center gap-1.5 flex-wrap">
              {[...tags.action, ...tags.jurisdiction, ...tags.audience].slice(0, 5).map(v => (
                <span
                  key={v}
                  className="text-[10px] text-tmo-gray-700 bg-tmo-gray-100 px-1.5 py-0.5 rounded"
                >
                  {v}
                </span>
              ))}
            </div>
          )}
        </div>
      </button>
    </li>
  )
}
