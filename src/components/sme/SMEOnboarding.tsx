'use client'

import { useState, useEffect, useCallback } from 'react'
import type { SMEProfile, KBEntry, InterviewMessage } from '@/types'
import type { TopicEntry } from '@/lib/taxonomy-types'
import { getEntryTopics } from '@/lib/tagged-topics'

type View = 'dashboard' | 'new_interview' | 'review_entry'

export default function SMEOnboarding({ smeProfile }: { smeProfile: SMEProfile }) {
  const [view, setView] = useState<View>('dashboard')
  const [selectedEntry, setSelectedEntry] = useState<KBEntry | null>(null)
  const [entries, setEntries] = useState<KBEntry[]>([])
  const [loadingEntries, setLoadingEntries] = useState(false)
  const [topicById, setTopicById] = useState<Record<string, TopicEntry>>({})

  const loadEntries = useCallback(async () => {
    setLoadingEntries(true)
    try {
      const res = await fetch(`/api/kb/approve?sme_id=${smeProfile.sme_id}`)
      const data = await res.json()
      setEntries(data.entries || [])
    } finally {
      setLoadingEntries(false)
    }
  }, [smeProfile.sme_id])

  useEffect(() => {
    let active = true
    fetch(`/api/kb/approve?sme_id=${smeProfile.sme_id}`)
      .then(res => res.json())
      .then(data => {
        if (!active) return
        setEntries(data.entries || [])
      })
      .catch(() => {})
    return () => { active = false }
  }, [smeProfile.sme_id])
  useEffect(() => {
    let active = true
    fetch(`/api/taxonomy?domain=${encodeURIComponent(smeProfile.domain)}`)
      .then(res => res.json())
      .then(data => {
        if (!active || !Array.isArray(data.topics)) return
        setTopicById(prev => ({
          ...prev,
          ...Object.fromEntries(data.topics.map((topic: TopicEntry) => [topic.id, topic])),
        }))
      })
      .catch(() => {})
    return () => { active = false }
  }, [smeProfile.domain])

  if (view === 'new_interview') {
    return (
      <InterviewFlow
        smeProfile={smeProfile}
        topicById={topicById}
        onComplete={() => { setView('dashboard'); loadEntries() }}
        onBack={() => setView('dashboard')}
      />
    )
  }

  if (view === 'review_entry' && selectedEntry) {
    return (
      <EntryReview
        entry={selectedEntry}
        smeId={smeProfile.sme_id}
        topicById={topicById}
        onComplete={() => { setView('dashboard'); loadEntries() }}
        onBack={() => setView('dashboard')}
      />
    )
  }

  const draftEntries   = entries.filter(e => e.status === 'draft')
  const pendingEntries = entries.filter(e => e.status === 'pending_review')
  const approvedEntries = entries.filter(e => e.status === 'approved')

  return (
    <div className="max-w-4xl mx-auto p-8">
      <div className="mb-8">
        <h2 className="text-ink-900 text-2xl font-semibold mb-1">Welcome back, {smeProfile.full_name}</h2>
        <p className="text-ink-500 text-sm">{smeProfile.title} · {smeProfile.email} · {smeProfile.domain}</p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4 mb-8">
        {[
          { label: 'Awaiting your review', value: draftEntries.length,   color: 'text-amber-600' },
          { label: 'Pending admin',         value: pendingEntries.length,  color: 'text-blue-600'  },
          { label: 'Live in KB',            value: approvedEntries.length, color: 'text-emerald-600' },
        ].map(s => (
          <div key={s.label} className="bg-gray-50 border border-ink-200 rounded-xl p-5">
            <p className="text-ink-500 text-xs uppercase tracking-widest mb-2">{s.label}</p>
            <p className={`text-3xl font-light ${s.color}`}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Topics */}
      <div className="bg-gray-50 border border-ink-200 rounded-xl p-6 mb-6">
        <h3 className="text-ink-500 text-xs uppercase tracking-widest mb-3">Your Topic Coverage</h3>
        <div className="flex flex-wrap gap-2">
          {(smeProfile.topics || []).map(id => (
            <span key={id} className="bg-magenta-50 text-magenta-600 text-sm px-3 py-1 rounded-full border border-magenta-200">
              {topicById[id]?.display || id}
            </span>
          ))}
          {(smeProfile.topics || []).length === 0 && (
            <span className="text-ink-400 text-sm">No topics yet</span>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        <button
          onClick={() => setView('new_interview')}
          className="border border-ink-200 hover:border-magenta-400 rounded-xl p-6 text-left transition-all hover:bg-magenta-50/40"
        >
          <div className="text-2xl mb-3">🎤</div>
          <h3 className="text-ink-900 font-medium mb-1">Add a New Topic</h3>
          <p className="text-ink-500 text-sm">Start an interview to capture more expertise</p>
        </button>
        <button
          onClick={loadEntries}
          disabled={loadingEntries}
          className="border border-ink-200 hover:border-magenta-400 rounded-xl p-6 text-left transition-all hover:bg-magenta-50/40 disabled:opacity-50"
        >
          <div className="text-2xl mb-3">🔄</div>
          <h3 className="text-ink-900 font-medium mb-1">Refresh Entries</h3>
          <p className="text-ink-500 text-sm">{loadingEntries ? 'Loading...' : 'Reload your entry list'}</p>
        </button>
      </div>

      {/* Entries awaiting SME review */}
      {draftEntries.length > 0 && (
        <div className="mb-8">
          <h3 className="text-ink-500 text-xs uppercase tracking-widest mb-4">
            Awaiting Your Review ({draftEntries.length})
          </h3>
          <div className="space-y-3">
            {draftEntries.map(entry => (
              <div key={entry.entry_id} className="border border-amber-300 bg-amber-50 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <h4 className="text-ink-900 text-sm font-medium">
                    {getEntryTopics(entry).all.map(id => topicById[id]?.display || id).join(' · ')}
                  </h4>
                  <p className="text-ink-500 text-xs mt-1 line-clamp-1">{entry.question_framing}</p>
                </div>
                <button
                  onClick={() => { setSelectedEntry(entry); setView('review_entry') }}
                  className="ml-4 shrink-0 text-magenta-600 text-xs hover:underline font-medium"
                >
                  Review →
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* All entries */}
      {entries.length > 0 && (
        <div>
          <h3 className="text-ink-500 text-xs uppercase tracking-widest mb-4">All Your Entries</h3>
          <div className="space-y-2">
            {entries.map(entry => (
              <div key={entry.entry_id} className="border border-ink-200 rounded-xl p-4 flex items-center justify-between">
                <div>
                  <h4 className="text-ink-900 text-sm font-medium">
                    {getEntryTopics(entry).all.map(id => topicById[id]?.display || id).join(', ')}
                  </h4>
                  <p className="text-ink-400 text-xs mt-0.5 line-clamp-1">{entry.question_framing}</p>
                </div>
                <StatusBadge status={entry.status} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ============================================
// Returning-SME interview flow
// ============================================
function InterviewFlow({ smeProfile, topicById, onComplete, onBack }: {
  smeProfile: SMEProfile; topicById: Record<string, TopicEntry>; onComplete: () => void; onBack: () => void
}) {
  const [messages, setMessages] = useState<InterviewMessage[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [interviewId, setInterviewId] = useState<string | null>(null)
  const [topic, setTopic] = useState('')
  const [phase, setPhase] = useState<'setup' | 'interview' | 'synthesizing' | 'done'>('setup')
  const [kbEntries, setKbEntries] = useState<KBEntry[]>([])

  const startInterview = async () => {
    if (!topic.trim()) return
    setLoading(true)
    try {
      const res = await fetch('/api/sme/interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', sme_id: smeProfile.sme_id, topic })
      })
      const data = await res.json()
      setInterviewId(data.interview_id)
      setMessages([{ role: 'assistant', content: data.message, timestamp: new Date().toISOString() }])
      setPhase('interview')
    } finally {
      setLoading(false)
    }
  }

  const sendMessage = async () => {
    if (!input.trim() || loading || !interviewId) return
    const userMsg: InterviewMessage = { role: 'sme', content: input, timestamp: new Date().toISOString() }
    setMessages(prev => [...prev, userMsg])
    setInput('')
    setLoading(true)
    try {
      const res = await fetch('/api/sme/interview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'message', interview_id: interviewId, message: input })
      })
      const data = await res.json()
      setMessages(prev => [...prev, { role: 'assistant', content: data.message, timestamp: new Date().toISOString() }])
      if (data.status === 'completed') setTimeout(() => synthesize(), 1000)
    } finally { setLoading(false) }
  }

  const synthesize = async () => {
    setPhase('synthesizing')
    try {
      const res = await fetch('/api/sme/interview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'synthesize', interview_id: interviewId, sme_id: smeProfile.sme_id })
      })
      const data = await res.json()
      setKbEntries(data.kb_entries || [])
      setPhase('done')
    } catch { setPhase('interview') }
  }

  if (phase === 'setup') {
    return (
      <div className="max-w-2xl mx-auto p-8">
        <button onClick={onBack} className="text-ink-400 hover:text-ink-900 text-sm mb-8 transition-colors">← Back</button>
        <h2 className="text-ink-900 text-2xl font-semibold mb-2">New Knowledge Interview</h2>
        <p className="text-ink-500 text-sm mb-8">Thoth will guide you through a structured interview to capture your expertise on a new topic.</p>
        <div className="space-y-4">
          <div>
            <label className="text-ink-500 text-xs uppercase tracking-widest block mb-2">Topic to capture</label>
            <input
              type="text" value={topic} onChange={e => setTopic(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && startInterview()}
              placeholder="e.g. Equipment access, admissions review, vendor purchasing..."
              className="w-full bg-white border border-ink-300 rounded-xl px-4 py-3 text-ink-900 placeholder:text-ink-400 text-sm
                         focus:outline-none focus:border-magenta-500 focus:ring-2 focus:ring-magenta-500/20 transition-all"
            />
          </div>
          <button onClick={startInterview} disabled={!topic.trim() || loading}
            className="w-full bg-magenta-500 hover:bg-magenta-600 disabled:opacity-40 text-white rounded-xl py-3 text-sm font-medium transition-colors">
            {loading ? 'Starting...' : 'Begin Interview'}
          </button>
        </div>
      </div>
    )
  }

  if (phase === 'synthesizing') {
    return (
      <div className="max-w-2xl mx-auto p-8 flex flex-col items-center justify-center min-h-[60vh]">
        <div className="w-12 h-12 border-2 border-magenta-200 border-t-magenta-500 rounded-full animate-spin mb-6" />
        <p className="text-ink-700 text-lg">Synthesizing your knowledge…</p>
      </div>
    )
  }

  if (phase === 'done') {
    return (
      <div className="max-w-3xl mx-auto p-8">
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 mb-6">
          <p className="text-emerald-700 text-sm">✓ {kbEntries.length} {kbEntries.length === 1 ? 'entry' : 'entries'} created as drafts. Go to your dashboard to review and approve them.</p>
        </div>
        <div className="space-y-3 mb-6">
          {kbEntries.map((e, i) => (
            <div key={e.entry_id || i} className="bg-gray-50 border border-ink-200 rounded-xl p-4">
              <p className="text-ink-900 text-sm font-medium">
                {getEntryTopics(e).all.map(id => topicById[id]?.display || id).join(' · ')}
              </p>
              <p className="text-ink-500 text-xs mt-1">{e.question_framing}</p>
            </div>
          ))}
        </div>
        <button onClick={onComplete} className="bg-magenta-500 hover:bg-magenta-600 text-white rounded-xl px-6 py-3 text-sm font-medium transition-colors">
          Back to Dashboard
        </button>
      </div>
    )
  }

  // Interview active
  return (
    <div className="flex flex-col h-[calc(100vh-65px)]">
      <div className="border-b border-ink-100 px-6 py-3 flex items-center gap-3">
        <button onClick={onBack} className="text-ink-400 hover:text-ink-900 text-sm transition-colors">←</button>
        <span className="text-ink-500 text-sm">Interview: <span className="text-ink-900 font-medium">{topic}</span></span>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-6 space-y-4 max-w-3xl mx-auto w-full">
        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.role === 'sme' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] rounded-2xl px-4 py-3 text-sm leading-relaxed
              ${msg.role === 'sme'
                ? 'bg-magenta-500 text-white rounded-tr-sm'
                : 'bg-gray-50 text-ink-700 border border-ink-200 rounded-tl-sm'
              }`}>
              {msg.content}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="bg-gray-50 border border-ink-200 rounded-2xl rounded-tl-sm px-4 py-3 flex gap-1">
              {[0, 1, 2].map(i => (
                <div key={i} className="w-1.5 h-1.5 bg-ink-300 rounded-full animate-bounce" style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="border-t border-ink-100 p-4">
        <div className="max-w-3xl mx-auto flex gap-3">
          <input type="text" value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && sendMessage()}
            placeholder="Your response..."
            className="flex-1 bg-white border border-ink-300 rounded-xl px-4 py-3 text-ink-900 placeholder:text-ink-400 text-sm
                       focus:outline-none focus:border-magenta-500 focus:ring-2 focus:ring-magenta-500/20 transition-all"
          />
          <button onClick={sendMessage} disabled={loading || !input.trim()}
            className="bg-magenta-500 hover:bg-magenta-600 disabled:opacity-40 text-white rounded-xl px-5 py-3 text-sm font-medium transition-colors">
            Send
          </button>
        </div>
      </div>
    </div>
  )
}

// ============================================
// Entry Review (SME approve/reject)
// ============================================
function EntryReview({ entry, smeId, topicById, onComplete, onBack }: {
  entry: KBEntry; smeId: string; topicById: Record<string, TopicEntry>; onComplete: () => void; onBack: () => void
}) {
  const [synthesizedAnswer, setSynthesizedAnswer] = useState(entry.synthesized_answer)
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState<'idle' | 'approved' | 'rejected'>('idle')
  const tags = getEntryTopics(entry).all
  const keyPoints = entry.structured_content?.key_points || []
  const boundaries = entry.structured_content?.boundaries
  const routeToSme = entry.structured_content?.route_to_sme || entry.answer_policy?.route_reason
  const reviewDue = entry.next_review_due ? new Date(entry.next_review_due).toLocaleDateString() : 'Set when admin publishes'

  const handleApprove = async () => {
    setLoading(true)
    await fetch('/api/kb/approve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sme_approve', kb_entry_id: entry.entry_id, sme_id: smeId, edits: { synthesized_answer: synthesizedAnswer } })
    })
    setStatus('approved')
    setLoading(false)
  }

  const handleReject = async () => {
    setLoading(true)
    await fetch('/api/kb/approve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sme_reject', kb_entry_id: entry.entry_id, edits: { synthesized_answer: synthesizedAnswer } })
    })
    setStatus('rejected')
    setLoading(false)
  }

  if (status !== 'idle') {
    return (
      <div className="max-w-2xl mx-auto p-8 flex flex-col items-center justify-center min-h-[60vh]">
        <div className="text-5xl mb-4">{status === 'approved' ? '✅' : '↩️'}</div>
        <p className="text-ink-900 text-lg font-medium mb-2">
          {status === 'approved' ? 'Submitted for admin review!' : 'Returned to draft'}
        </p>
        <button onClick={onComplete} className="mt-6 text-magenta-600 text-sm hover:underline">Back to Dashboard</button>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto p-8">
      <button onClick={onBack} className="text-ink-400 hover:text-ink-900 text-sm mb-8 transition-colors">← Back</button>
      <h2 className="text-ink-900 text-2xl font-semibold mb-6">Review Knowledge Entry</h2>
      <div className="space-y-4 mb-6">
        <div>
          <label className="text-ink-500 text-xs uppercase tracking-widest block mb-2">Topic(s)</label>
          <div className="flex gap-2 flex-wrap">
            {tags.map((id, i) => (
              <span key={id} className={`text-xs px-2 py-1 rounded-full ${i === 0
                ? 'bg-magenta-50 text-magenta-600 border border-magenta-200'
                : 'bg-gray-100 text-ink-500 border border-ink-200'
              }`}>
                {topicById[id]?.display || id}
              </span>
            ))}
          </div>
        </div>
        <div>
          <label className="text-ink-500 text-xs uppercase tracking-widest block mb-2">Question</label>
          <p className="text-ink-700 bg-gray-50 border border-ink-200 rounded-xl px-4 py-3 text-sm">{entry.question_framing}</p>
        </div>
        <div>
          <label className="text-ink-500 text-xs uppercase tracking-widest block mb-2">What users will see</label>
          <textarea value={synthesizedAnswer} onChange={e => setSynthesizedAnswer(e.target.value)}
            rows={8}
            className="w-full bg-white border border-ink-300 rounded-xl px-4 py-3 text-ink-900 text-sm
                       focus:outline-none focus:border-magenta-500 focus:ring-2 focus:ring-magenta-500/20
                       resize-none leading-relaxed transition-all"
          />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <section className="border border-ink-200 rounded-xl p-4 bg-gray-50">
            <label className="text-ink-500 text-xs uppercase tracking-widest block mb-3">Facts captured</label>
            {keyPoints.length > 0 ? (
              <ul className="space-y-2">
                {keyPoints.slice(0, 6).map((point, index) => (
                  <li key={index} className="text-ink-700 text-sm leading-relaxed flex gap-2">
                    <span className="text-magenta-500 font-semibold">{index + 1}.</span>
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-400 text-sm">No separate fact list was generated for this entry.</p>
            )}
          </section>
          <section className="border border-ink-200 rounded-xl p-4 bg-gray-50">
            <label className="text-ink-500 text-xs uppercase tracking-widest block mb-3">Boundaries and routing</label>
            <div className="space-y-3">
              <div>
                <p className="text-ink-400 text-xs uppercase tracking-wider mb-1">Answer mode</p>
                <p className="text-ink-700 text-sm">{entry.answer_policy?.answer_mode || 'answer'}</p>
              </div>
              <div>
                <p className="text-ink-400 text-xs uppercase tracking-wider mb-1">Limits</p>
                <p className="text-ink-700 text-sm leading-relaxed">{boundaries || 'No specific boundaries captured.'}</p>
              </div>
              <div>
                <p className="text-ink-400 text-xs uppercase tracking-wider mb-1">Route instead when</p>
                <p className="text-ink-700 text-sm leading-relaxed">{routeToSme || 'No route-only condition captured.'}</p>
              </div>
            </div>
          </section>
        </div>
        <div className="border border-ink-200 rounded-xl p-4 bg-white">
          <label className="text-ink-500 text-xs uppercase tracking-widest block mb-3">Review cadence</label>
          <div className="flex flex-wrap gap-2">
            <span className={`text-xs px-2 py-1 rounded-full border ${entry.exposable_to_users
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-gray-50 text-ink-400 border-ink-200'
            }`}>
              {entry.exposable_to_users ? 'Visible to users after admin publish' : 'Internal only'}
            </span>
            <span className="text-xs px-2 py-1 rounded-full border bg-gray-50 text-ink-500 border-ink-200">
              Next review: {reviewDue}
            </span>
            <span className="text-xs px-2 py-1 rounded-full border bg-gray-50 text-ink-500 border-ink-200">
              Sensitivity: {entry.answer_policy?.sensitivity || 'low'}
            </span>
          </div>
        </div>
      </div>
      <div className="flex gap-3">
        <button onClick={handleApprove} disabled={loading}
          className="flex-1 bg-magenta-500 hover:bg-magenta-600 disabled:opacity-40 text-white rounded-xl py-3 text-sm font-medium transition-colors">
          {loading ? 'Submitting...' : '✓ Approve & Submit'}
        </button>
        <button onClick={handleReject} disabled={loading}
          className="flex-1 border border-ink-200 hover:border-ink-400 text-ink-500 hover:text-ink-900 rounded-xl py-3 text-sm transition-colors">
          ↩ Return to Draft
        </button>
      </div>
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const config: Record<string, string> = {
    draft:          'text-ink-500 bg-gray-100 border-ink-200',
    pending_review: 'text-amber-700 bg-amber-50 border-amber-200',
    approved:       'text-emerald-700 bg-emerald-50 border-emerald-200',
    rejected:       'text-red-700 bg-red-50 border-red-200',
    stale:          'text-ink-400 bg-gray-50 border-ink-100',
  }
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full border shrink-0 ${config[status] || 'text-ink-400 bg-gray-50 border-ink-200'}`}>
      {status.replace('_', ' ')}
    </span>
  )
}
