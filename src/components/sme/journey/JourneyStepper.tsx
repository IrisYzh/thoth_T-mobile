'use client'

import { Check } from 'lucide-react'

// 4-circle horizontal journey shown on the confirmation screen:
//   Captured (done) → Admin review (pulsing) → Published → Shown to users
//
// CSS keyframes are gated behind `@media (prefers-reduced-motion: no-preference)`
// (defined in globals.css's @layer base). Base state is the visible
// end-state so the SVG/PDF print correctly.

export type JourneyStep = {
  label: string
  state: 'done' | 'active' | 'upcoming'
}

const DEFAULT_STEPS: JourneyStep[] = [
  { label: 'Captured',       state: 'done' },
  { label: 'Admin review',   state: 'active' },
  { label: 'Published',      state: 'upcoming' },
  { label: 'Shown to users', state: 'upcoming' },
]

export function JourneyStepper({
  steps = DEFAULT_STEPS,
}: {
  steps?: JourneyStep[]
}) {
  return (
    <ol className="flex items-start justify-between gap-2 w-full" aria-label="Knowledge journey">
      {steps.map((step, i) => {
        const isLast = i === steps.length - 1
        return (
          <li key={step.label} className="flex flex-col items-center flex-1 relative">
            <CircleAndLine state={step.state} drawLine={!isLast} />
            <span
              className={`mt-3 text-xs font-tmo text-center max-w-[110px] ${
                step.state === 'upcoming'
                  ? 'text-tmo-gray-400 font-medium'
                  : 'text-tmo-ink font-semibold'
              }`}
            >
              {step.label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

function CircleAndLine({ state, drawLine }: { state: JourneyStep['state']; drawLine: boolean }) {
  return (
    <div className="relative w-full flex items-center justify-center">
      {/* Connector line (sits behind circles, runs to the next step) */}
      {drawLine && (
        <span
          aria-hidden="true"
          className={`absolute top-1/2 -translate-y-1/2 left-1/2 h-0.5 w-full ${
            state === 'done'
              ? 'bg-tmo-magenta'
              : 'bg-tmo-gray-200'
          }`}
        />
      )}
      <div className={`relative z-10 ${circleClass(state)}`}>
        {state === 'done' && <Check size={14} strokeWidth={3} className="text-white" />}
        {state === 'active' && <span className="w-2 h-2 rounded-full bg-tmo-magenta motion-safe:animate-pulse" />}
      </div>
    </div>
  )
}

function circleClass(state: JourneyStep['state']): string {
  const base = 'w-7 h-7 rounded-full flex items-center justify-center'
  if (state === 'done') {
    return `${base} bg-tmo-magenta shadow-tmo-cta`
  }
  if (state === 'active') {
    return `${base} border-2 border-tmo-magenta bg-tmo-magenta-50`
  }
  return `${base} border-2 border-tmo-gray-300 bg-white`
}
