'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, BookOpen, Clock, MessagesSquare, AlertCircle, Plus, FileText, CheckCircle2 } from 'lucide-react'
import { DashboardShell } from '@/components/sme/journey/DashboardShell'
import { StatCard } from '@/components/sme/journey/StatCard'
import { StatusPill } from '@/components/sme/journey/StatusPill'
import { metadataToDisplayTags } from '@/lib/tagged-topics'

// ============================================
// /sme/dashboard  (T-Mobile design refactor)
//
// Sidebar shell (DashboardShell) + main content:
//   1. Greeting header
//   2. Resume banner — appears only when the SME has an interview in
//      progress; clickable card with stage label + 5-segment progress bar
//   3. 4 StatCards   — Total / Pending (alert tint) / Approved (with admin) /
//                       Published (live)
//   4. Recent entries table — last 6 entries with status pill, topic chip,
//                              question framing, and an arrow into the
//                              library / single-entry view (TBD).
//
// Two requests in parallel on mount:
//   POST /api/sme/interview-resume  → has_in_progress + counts + name
//   GET  /api/sme/entries?email=…   → the full entry list, sliced to 6
// ============================================

const STAGE_LABELS: Record<string, string> = {
  input_received:     'Step 1 · Tell Thoth about yourself',
  extracting:         'Step 1 · Tell Thoth about yourself',
  profile_review:     'Step 2 · Review what Thoth found',
  boundaries_routing: 'Step 3 · Boundaries & routing',
  interview_active:   'Step 4 · Knowledge interview',
  synthesis_review:   'Step 5 · Review & approve',
  completed:          'Completed',
}

const STAGE_PROGRESS: Record<string, number> = {
  input_received: 1,
  extracting: 1,
  profile_review: 2,
  boundaries_routing: 3,
  interview_active: 4,
  synthesis_review: 5,
  completed: 5,
}

type ResumeResponse = {
  has_in_progress: boolean
  sme_id?: string
  full_name?: string
  interview_id?: string
  stage?: string
  screen?: string
  topic?: string | null
  updated_at?: string
  kb_entry_counts?: {
    draft: number
    pending_review: number
    approved: number
    rejected: number
  }
}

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

type EntriesResponse = {
  sme_id: string
  full_name: string
  entries: EntryRow[]
}

function relativeTime(iso?: string | null): string {
  if (!iso) return ''
  const then = new Date(iso).getTime()
  if (!then) return ''
  const minutes = Math.floor((Date.now() - then) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hr ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`
  return new Date(iso).toLocaleDateString()
}

export default function SMEDashboard() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [resume, setResume] = useState<ResumeResponse | null>(null)
  const [entries, setEntries] = useState<EntryRow[]>([])
  const [email, setEmail] = useState('')

  useEffect(() => {
    const storedEmail = sessionStorage.getItem('sme_email')
    if (!storedEmail) {
      router.replace('/sme/login')
      return
    }
    setEmail(storedEmail)

    let active = true
    Promise.all([
      fetch('/api/sme/interview-resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: storedEmail }),
      }).then(r => r.json()),
      fetch(`/api/sme/entries?email=${encodeURIComponent(storedEmail)}`)
        .then(r => r.ok ? r.json() : { entries: [] }),
    ])
      .then(([resumeData, entriesData]: [ResumeResponse | { error: string }, EntriesResponse | { entries: EntryRow[] }]) => {
        if (!active) return
        if ('error' in resumeData) {
          setError(resumeData.error)
        } else {
          setResume(resumeData)
        }
        setEntries(entriesData.entries || [])
      })
      .catch(err => {
        if (active) setError(err.message || 'Could not load your dashboard.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [router])

  const counts = useMemo(() => resume?.kb_entry_counts || { draft: 0, pending_review: 0, approved: 0, rejected: 0 }, [resume])
  const totalEntries = counts.draft + counts.pending_review + counts.approved + counts.rejected
  // 6 most recent — table caps at 6 rows; full list lives at /sme/knowledge.
  const recent = useMemo(() => entries.slice(0, 6), [entries])
  const displayName = resume?.full_name?.trim() || email.split('@')[0] || 'there'
  const displayTitle = (resume as any)?.title || 'Subject matter expert'

  if (loading) {
    return (
      <div className="min-h-screen bg-tmo-gray-050 flex items-center justify-center font-tmo">
        <div className="text-tmo-gray-400 text-sm">Loading your dashboard…</div>
      </div>
    )
  }

  const inProgressCount = resume?.has_in_progress ? 1 : 0

  return (
    <DashboardShell
      activeNav="home"
      interviewBadge={inProgressCount}
      user={{ name: displayName, title: displayTitle }}
    >
      {/* Greeting */}
      <div className="mb-8">
        <h1 className="font-tmo text-[28px] font-extrabold text-tmo-ink tracking-tight">
          Welcome back, {displayName.split(' ')[0]}.
        </h1>
        <p className="mt-1 text-sm text-tmo-gray-600">
          {resume?.has_in_progress
            ? 'You have an interview in progress.'
            : "Here's what's happening with your knowledge."}
        </p>
      </div>

      {error && (
        <div className="mb-6 p-3 rounded-tmo-card bg-tmo-error-bg border border-tmo-error/30 text-sm text-tmo-error flex items-center gap-2 font-tmo">
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      {/* Resume banner */}
      {resume?.has_in_progress && (
        <button
          type="button"
          onClick={() => router.push('/sme/register?resume=1')}
          className="w-full mb-8 text-left bg-white rounded-tmo-card border-2 border-tmo-magenta shadow-tmo-card p-5 hover:shadow-tmo-popover transition-shadow group"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-tmo-magenta">
              <Clock size={12} />
              Continue where you left off
            </span>
            <span className="text-xs text-tmo-gray-400">
              Last edited {relativeTime(resume.updated_at)}
            </span>
          </div>
          <div className="font-tmo text-lg font-semibold text-tmo-ink mb-1">
            {resume.topic ? `Interview: ${resume.topic}` : 'Knowledge interview in progress'}
          </div>
          <div className="text-sm text-tmo-gray-600 mb-4">
            {STAGE_LABELS[resume.stage || ''] || 'In progress'}
          </div>

          {/* Stage progress bar (5 segments) */}
          <div
            className="flex gap-1.5 mb-3"
            aria-label={`Stage progress: ${STAGE_PROGRESS[resume.stage || ''] || 0} of 5`}
          >
            {[1, 2, 3, 4, 5].map(n => (
              <div
                key={n}
                className={`h-1.5 flex-1 rounded-full ${
                  n <= (STAGE_PROGRESS[resume.stage || ''] || 0)
                    ? 'bg-tmo-magenta'
                    : 'bg-tmo-gray-200'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center justify-end text-tmo-magenta font-semibold text-sm">
            Continue
            <ArrowRight size={16} className="ml-1 group-hover:translate-x-0.5 transition-transform" />
          </div>
        </button>
      )}

      {/* Stat cards */}
      <section className="mb-10 grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard value={totalEntries}        label="Total entries"    Icon={BookOpen} />
        <StatCard value={counts.draft}        label="Pending"          Icon={FileText} alert={counts.draft > 0} />
        <StatCard value={counts.pending_review} label="Approved"       Icon={CheckCircle2} />
        <StatCard value={counts.approved}     label="Published"        Icon={MessagesSquare} />
      </section>

      {/* Recent entries table */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-tmo text-lg font-semibold text-tmo-ink">Recent knowledge</h2>
          {entries.length > 6 && (
            <button
              type="button"
              onClick={() => router.push('/sme/knowledge')}
              className="text-sm font-semibold text-tmo-magenta hover:text-tmo-magenta-press"
            >
              View all {entries.length}
              <ArrowRight size={14} className="inline ml-1" />
            </button>
          )}
        </div>

        {recent.length === 0 ? (
          <div className="rounded-tmo-card border border-tmo-gray-200 bg-white p-8 text-center">
            <p className="text-sm text-tmo-gray-600 mb-4">No knowledge entries yet.</p>
            <button
              type="button"
              onClick={() => router.push('/sme/register')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-tmo-magenta hover:bg-tmo-magenta-press text-white text-sm font-semibold rounded-full transition-colors"
            >
              <Plus size={14} />
              Start an interview
            </button>
          </div>
        ) : (
          <div className="rounded-tmo-card border border-tmo-gray-200 bg-white shadow-tmo-card overflow-hidden">
            <ul className="divide-y divide-tmo-gray-100">
              {recent.map(entry => {
                const tags = metadataToDisplayTags(entry.metadata)
                return (
                  <li
                    key={entry.entry_id}
                    className="px-5 py-4 hover:bg-tmo-gray-050 transition-colors cursor-pointer flex items-start gap-4"
                    onClick={() => router.push('/sme/knowledge')}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1.5">
                        {tags.practiceArea && (
                          <span className="text-[11px] font-semibold text-tmo-magenta-dark bg-tmo-magenta-100 px-2 py-0.5 rounded-full">
                            {tags.practiceArea}
                          </span>
                        )}
                        {tags.topic && (
                          <span className="text-[11px] text-tmo-gray-600 bg-tmo-gray-100 px-2 py-0.5 rounded-full">
                            {tags.topic}
                          </span>
                        )}
                      </div>
                      <div className="font-tmo text-sm font-semibold text-tmo-ink truncate">
                        {entry.question_framing}
                      </div>
                      <div className="text-xs text-tmo-gray-500 mt-0.5">
                        Created {relativeTime(entry.created_at)}
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center gap-3">
                      <StatusPill dbStatus={entry.status} />
                      <ArrowRight size={14} className="text-tmo-gray-400" />
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </section>
    </DashboardShell>
  )
}
