'use client'

import { mapEntryStatus } from '@/lib/tagged-topics'

// Single source of truth for rendering KB-entry status across the dashboard,
// review screen, and library. Maps DB enum → design taxonomy via
// mapEntryStatus, then renders the appropriate color pair.
//
// Design tones (from T-Mobile token CSS, mirrored in tailwind.config.js):
//   warning (Pending)            → text-tmo-warning on bg-tmo-warning-bg
//   info    (Approved)           → text-tmo-info    on bg-tmo-info-bg
//   success (Published)          → text-tmo-success on bg-tmo-success-bg
//   error   (Changes requested)  → text-tmo-error   on bg-tmo-error-bg
//   neutral (Stale)              → text-tmo-gray-600 on bg-tmo-gray-100
//
// Each pill carries a leading dot so the meaning is glanceable in dense
// lists (entries table, library grid).

const TONE_CLASSES: Record<string, { wrap: string; dot: string }> = {
  warning: { wrap: 'bg-tmo-warning-bg text-tmo-warning', dot: 'bg-tmo-warning' },
  info:    { wrap: 'bg-tmo-info-bg    text-tmo-info',    dot: 'bg-tmo-info'    },
  success: { wrap: 'bg-tmo-success-bg text-tmo-success', dot: 'bg-tmo-success' },
  error:   { wrap: 'bg-tmo-error-bg   text-tmo-error',   dot: 'bg-tmo-error'   },
  neutral: { wrap: 'bg-tmo-gray-100   text-tmo-gray-600', dot: 'bg-tmo-gray-400' },
}

export function StatusPill({
  dbStatus,
  size = 'sm',
}: {
  dbStatus: string | null | undefined
  size?: 'sm' | 'xs'
}) {
  const { label, tone } = mapEntryStatus(dbStatus)
  const c = TONE_CLASSES[tone] ?? TONE_CLASSES.neutral
  const sizeClass = size === 'xs'
    ? 'text-[11px] px-2 py-0.5'
    : 'text-xs px-2.5 py-1'
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-tmo font-semibold ${sizeClass} ${c.wrap}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${c.dot}`} aria-hidden="true" />
      {label}
    </span>
  )
}
