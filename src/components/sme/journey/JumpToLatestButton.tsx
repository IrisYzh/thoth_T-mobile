'use client'

import { ArrowDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

// Floating chevron button at the bottom of a scrolling chat panel. Watches
// the panel's scroll position and only renders when the user has scrolled
// up far enough that they're no longer "at the bottom" (24px slack — when
// a new Thoth message lands while they're reading, they get a visible
// hint they can jump to the latest).
//
// `scrollContainerRef` should point to the scrolling element (not the
// outer chat wrapper). The button itself is `position: absolute` so it
// must live inside a `position: relative` parent.

export function JumpToLatestButton({
  scrollContainerRef,
}: {
  scrollContainerRef: React.RefObject<HTMLElement | null>
}) {
  const [visible, setVisible] = useState(false)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const update = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight
      setVisible(distance > 24)
    }
    update()
    const onScroll = () => {
      if (rafRef.current != null) return
      rafRef.current = requestAnimationFrame(() => {
        update()
        rafRef.current = null
      })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    }
  }, [scrollContainerRef])

  const handleClick = () => {
    const el = scrollContainerRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  if (!visible) return null
  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label="Jump to the latest message"
      className="absolute left-1/2 bottom-3 -translate-x-1/2 z-10 w-9 h-9 rounded-full bg-white border border-tmo-gray-300 shadow-tmo-popover flex items-center justify-center text-tmo-gray-800 hover:text-tmo-magenta hover:border-tmo-magenta-300 transition-colors"
    >
      <ArrowDown size={16} />
    </button>
  )
}
