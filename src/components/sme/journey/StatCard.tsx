'use client'

import type { LucideIcon } from 'lucide-react'

// Dashboard summary tile: one big number, a label, a small icon. The
// `alert` variant tints the card amber so the SME's eye lands on "Pending"
// even before reading — matches the design's amber-card emphasis for the
// stat that needs the SME's attention.
export function StatCard({
  value,
  label,
  Icon,
  alert = false,
}: {
  value: number | string
  label: string
  Icon: LucideIcon
  alert?: boolean
}) {
  const wrapClass = alert
    ? 'bg-tmo-warning-bg border-tmo-warning/30'
    : 'bg-white border-tmo-gray-200'
  const valueClass = alert ? 'text-tmo-warning' : 'text-tmo-ink'
  return (
    <div
      className={`rounded-tmo-card border ${wrapClass} px-5 py-4 shadow-tmo-card`}
    >
      <div className={`font-tmo font-extrabold text-3xl leading-none ${valueClass}`}>
        {value}
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-tmo-gray-600 text-xs font-medium">
        <Icon size={14} aria-hidden="true" />
        {label}
      </div>
    </div>
  )
}
