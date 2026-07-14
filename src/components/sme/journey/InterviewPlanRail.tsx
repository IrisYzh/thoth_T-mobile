'use client'

import { Check } from 'lucide-react'

// Five-stage plan rail rendered next to the chat (Step 4) and review
// (Step 5) screens. The stages are SME-friendly natural-language labels;
// the short single-word IDs are what the rest of the code uses (filter
// keys, anchor IDs).
//
// `Cross-team boundaries` from the design was shortened to `Hand-offs`
// per Suzy's call — fits on one line at the rail width without ellipsis.

export type PlanStageId = 'cover' | 'tricky' | 'handoffs' | 'mistakes' | 'final_check'

export type PlanStage = {
  id: PlanStageId
  label: string
  state: 'done' | 'active' | 'upcoming'
}

export const DEFAULT_STAGE_LABELS: Record<PlanStageId, string> = {
  cover:       'What you cover',
  tricky:      'Tricky cases',
  handoffs:    'Hand-offs',
  mistakes:    'Common mistakes',
  final_check: 'Final check',
}

export function buildDefaultPlanStages(currentId: PlanStageId | null, doneIds: PlanStageId[]): PlanStage[] {
  return (Object.keys(DEFAULT_STAGE_LABELS) as PlanStageId[]).map(id => ({
    id,
    label: DEFAULT_STAGE_LABELS[id],
    state: doneIds.includes(id)
      ? 'done'
      : id === currentId
        ? 'active'
        : 'upcoming',
  }))
}

export function InterviewPlanRail({
  stages,
  onStageClick,
  header = 'Interview plan',
}: {
  stages: PlanStage[]
  onStageClick?: (id: PlanStageId) => void
  header?: string
}) {
  return (
    <div className="w-full md:w-[196px] shrink-0 bg-tmo-gray-100 rounded-tmo-card p-4">
      <div className="text-[11px] font-extrabold uppercase tracking-wider text-tmo-gray-600 mb-3 px-1">
        {header}
      </div>
      <ol className="flex flex-col gap-1">
        {stages.map(stage => {
          const isClickable = !!onStageClick
          const stateClass =
            stage.state === 'done'
              ? 'text-tmo-ink'
              : stage.state === 'active'
                ? 'bg-tmo-magenta-100 text-tmo-magenta-dark font-semibold'
                : 'text-tmo-gray-600'
          return (
            <li key={stage.id}>
              <button
                type="button"
                onClick={isClickable ? () => onStageClick(stage.id) : undefined}
                disabled={!isClickable}
                className={`w-full flex items-center gap-2 px-2 py-2 rounded-tmo-sm text-sm text-left transition-colors ${stateClass} ${
                  isClickable ? 'hover:bg-white cursor-pointer' : 'cursor-default'
                }`}
              >
                <StageMarker state={stage.state} />
                <span className="flex-1 truncate">{stage.label}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function StageMarker({ state }: { state: PlanStage['state'] }) {
  if (state === 'done') {
    return (
      <span className="w-4 h-4 rounded-full bg-tmo-success text-white flex items-center justify-center shrink-0">
        <Check size={10} strokeWidth={3} />
      </span>
    )
  }
  if (state === 'active') {
    return <span className="w-4 h-4 rounded-full border-2 border-tmo-magenta bg-white shrink-0" aria-hidden="true" />
  }
  return <span className="w-4 h-4 rounded-full border-2 border-tmo-gray-300 bg-white shrink-0" aria-hidden="true" />
}
