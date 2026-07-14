'use client'

import { useState } from 'react'
import { Check, Pencil, Plus, Rocket, Globe, Users, X, Star, ChevronRight, Paperclip } from 'lucide-react'
import { metadataToDisplayTags, type EntryDisplayTags } from '@/lib/tagged-topics'
import { StatusPill } from './StatusPill'

// Single review card used both on Step 5 (synthesis review) and on the
// library / dashboard table when an SME drills into one entry. Tags are
// derived from `metadata` exclusively (post-L3) and rendered in the two
// design layers:
//
//   Top:                    practice_area  ›  topic
//   "Where this applies":   Action · Jurisdiction (multi) · Audience
//
// Card has three states:
//   pending preview  — read-only, no × on tags, footer = [Edit | Approve]
//   editing          — magenta ring, "Where this applies" boxed gray, every
//                       tag gets × + dashed + to add new values
//   approved         — faint green tint, footer = [Undo]
//
// Tag edits are stored in component-local `metadata` state and surfaced
// to the parent via `onMetadataChange` so the parent can persist on
// approve. Practice area and topic are editable text but cannot have
// rows added (single-slot fields per design).

export type EntryReviewCardProps = {
  entry: {
    entry_id?: string
    question_framing: string
    synthesized_answer: string
    exposable_to_users?: boolean
    metadata?: Record<string, string[]> | null
    topic_tag?: string[] | string | null   // legacy fallback for pre-L3 entries
  }
  approval: 'pending' | 'approved' | 'rejected'
  attachmentName?: string | null
  onAnswerChange?: (next: string) => void
  onMetadataChange?: (next: Record<string, string[]>) => void
  onApprove?: () => void
  onReject?: () => void
  onUndo?: () => void
  showReject?: boolean
}

export function EntryReviewCard({
  entry,
  approval,
  attachmentName,
  onAnswerChange,
  onMetadataChange,
  onApprove,
  onReject,
  onUndo,
  showReject = false,
}: EntryReviewCardProps) {
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const tags = metadataToDisplayTags(entry.metadata)

  // Persist tag changes back via onMetadataChange. Mutates a local clone of
  // metadata so callers see a clean Record<string, string[]> shape.
  const setDimension = (dim: string, values: string[]) => {
    if (!onMetadataChange) return
    const next = { ...(entry.metadata || {}) }
    next[dim] = values
    onMetadataChange(next)
  }
  const removeFrom = (dim: 'business_action' | 'jurisdiction' | 'audience', value: string) =>
    setDimension(dim, (entry.metadata?.[dim] || []).filter(v => v !== value))
  const addTo = (dim: 'business_action' | 'jurisdiction' | 'audience', value: string) => {
    const existing = entry.metadata?.[dim] || []
    if (value && !existing.includes(value)) setDimension(dim, [...existing, value])
  }

  const stateClass =
    approval === 'approved'
      ? 'border-tmo-success/40 bg-tmo-success-bg/30'
      : editing
        ? 'border-tmo-magenta ring-2 ring-tmo-magenta/30 bg-white'
        : 'border-tmo-gray-200 bg-white'

  return (
    <div className={`rounded-tmo-card border shadow-tmo-card transition-colors ${stateClass} font-tmo p-5`}>
      {/* Top: practice_area › topic + status pill */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {tags.practiceArea ? (
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-tmo-magenta-dark bg-tmo-magenta-100 px-2.5 py-1 rounded-full">
              <Star size={12} className="fill-current" />
              {tags.practiceArea}
            </span>
          ) : (
            <span className="text-xs text-tmo-gray-400 italic">no practice area</span>
          )}
          {tags.topic && (
            <>
              <ChevronRight size={14} className="text-tmo-gray-400" />
              <span className="inline-flex items-center text-sm text-tmo-ink bg-tmo-gray-100 px-2.5 py-1 rounded-full">
                {tags.topic}
              </span>
            </>
          )}
        </div>
        <StatusPill dbStatus={approval === 'approved' ? 'pending_review' : approval === 'rejected' ? 'rejected' : 'draft'} />
      </div>

      {/* Question + answer */}
      <div className="font-semibold text-tmo-ink text-[15px] leading-snug mb-2">
        {entry.question_framing}
      </div>
      <div
        className={`text-sm text-tmo-gray-800 leading-relaxed ${expanded ? '' : 'line-clamp-2'}`}
      >
        {editing && onAnswerChange ? (
          <textarea
            rows={5}
            value={entry.synthesized_answer}
            onChange={e => onAnswerChange(e.target.value)}
            className="w-full text-sm rounded-tmo-input border border-tmo-gray-300 px-3 py-2 focus:border-tmo-magenta focus:outline-none focus:ring-1 focus:ring-tmo-magenta"
          />
        ) : (
          entry.synthesized_answer
        )}
      </div>
      {!editing && entry.synthesized_answer.length > 180 && (
        <button
          type="button"
          onClick={() => setExpanded(v => !v)}
          className="mt-1 text-xs text-tmo-magenta hover:text-tmo-magenta-press font-semibold"
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}

      {attachmentName && (
        <div className="mt-3 inline-flex items-center gap-1.5 text-xs text-tmo-gray-600 bg-tmo-gray-100 rounded-full px-2.5 py-1">
          <Paperclip size={12} />
          {attachmentName}
        </div>
      )}

      {/* "Where this applies" block */}
      <div className={`mt-4 pt-4 border-t border-tmo-gray-200 ${editing ? 'bg-tmo-gray-050 -mx-2 -mb-2 px-3 py-3 rounded-tmo-input' : ''}`}>
        <div className="text-[11px] font-extrabold uppercase tracking-wider text-tmo-gray-600 mb-2">
          Where this applies
        </div>
        <div className="flex flex-col gap-2">
          <DimensionRow
            Icon={Rocket}
            label="Action"
            values={tags.action}
            editing={editing}
            onRemove={v => removeFrom('business_action', v)}
            onAdd={v => addTo('business_action', v)}
          />
          <DimensionRow
            Icon={Globe}
            label="Jurisdiction"
            values={tags.jurisdiction}
            editing={editing}
            onRemove={v => removeFrom('jurisdiction', v)}
            onAdd={v => addTo('jurisdiction', v)}
          />
          <DimensionRow
            Icon={Users}
            label="Audience"
            values={tags.audience}
            editing={editing}
            onRemove={v => removeFrom('audience', v)}
            onAdd={v => addTo('audience', v)}
          />
        </div>
      </div>

      {/* Footer */}
      <div className="mt-4 pt-3 border-t border-tmo-gray-200 flex items-center justify-between gap-2">
        {approval === 'approved' ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-xs text-tmo-success font-medium">
              <Check size={14} strokeWidth={3} /> Approved
            </span>
            <button
              type="button"
              onClick={onUndo}
              className="text-xs text-tmo-gray-600 hover:text-tmo-ink font-semibold px-3 py-1.5 rounded-full border border-tmo-gray-300 hover:border-tmo-ink transition-colors"
            >
              Undo
            </button>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setEditing(v => !v)}
                className="inline-flex items-center gap-1.5 text-xs text-tmo-gray-800 font-semibold px-3 py-1.5 rounded-full border border-tmo-gray-300 hover:border-tmo-ink transition-colors"
              >
                <Pencil size={12} />
                {editing ? 'Done' : 'Edit'}
              </button>
              {showReject && onReject && (
                <button
                  type="button"
                  onClick={onReject}
                  className="inline-flex items-center gap-1.5 text-xs text-tmo-error font-semibold px-3 py-1.5 rounded-full border border-tmo-error/30 hover:bg-tmo-error-bg transition-colors"
                >
                  <X size={12} />
                  Reject
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setEditing(false)
                onApprove?.()
              }}
              className="inline-flex items-center gap-1.5 text-xs text-white font-semibold px-3.5 py-1.5 rounded-full bg-tmo-success hover:opacity-90 transition-colors"
            >
              <Check size={12} strokeWidth={3} />
              Approve
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function DimensionRow({
  Icon,
  label,
  values,
  editing,
  onRemove,
  onAdd,
}: {
  Icon: React.ElementType
  label: string
  values: string[]
  editing: boolean
  onRemove: (v: string) => void
  onAdd: (v: string) => void
}) {
  return (
    <div className="flex items-start gap-3 text-sm">
      <div className="flex items-center gap-1.5 w-28 shrink-0 text-tmo-gray-600 text-xs font-semibold uppercase tracking-wide pt-1">
        <Icon size={13} />
        {label}
      </div>
      <div className="flex flex-wrap gap-1.5 flex-1 items-center min-h-[28px]">
        {values.length === 0 && !editing && (
          <span className="text-xs text-tmo-gray-400 italic">None</span>
        )}
        {values.map(v => (
          <span
            key={v}
            className="inline-flex items-center gap-1 text-xs bg-tmo-magenta-100 text-tmo-magenta-dark rounded-full pl-2.5 pr-1 py-0.5"
          >
            {v}
            {editing && (
              <button
                type="button"
                onClick={() => onRemove(v)}
                aria-label={`Remove ${v}`}
                className="ml-0.5 w-4 h-4 inline-flex items-center justify-center rounded-full hover:bg-tmo-magenta-300/40"
              >
                <X size={10} />
              </button>
            )}
          </span>
        ))}
        {editing && (
          <AddTagButton onAdd={onAdd} />
        )}
      </div>
    </div>
  )
}

function AddTagButton({ onAdd }: { onAdd: (v: string) => void }) {
  const [active, setActive] = useState(false)
  const [value, setValue] = useState('')
  if (!active) {
    return (
      <button
        type="button"
        onClick={() => setActive(true)}
        className="inline-flex items-center gap-0.5 text-xs text-tmo-gray-600 border border-dashed border-tmo-gray-300 rounded-full px-2 py-0.5 hover:border-tmo-magenta hover:text-tmo-magenta transition-colors"
      >
        <Plus size={11} />
        Add
      </button>
    )
  }
  const commit = () => {
    const v = value.trim()
    if (v) onAdd(v)
    setValue('')
    setActive(false)
  }
  return (
    <input
      autoFocus
      type="text"
      value={value}
      onChange={e => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') {
          setValue('')
          setActive(false)
        }
      }}
      placeholder="new value"
      className="text-xs rounded-full px-2 py-0.5 border border-tmo-magenta-300 focus:border-tmo-magenta focus:outline-none w-24"
    />
  )
}
