'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  LayoutDashboard,
  BookText,
  MessagesSquare,
  Bell,
  Settings,
  LifeBuoy,
  LogOut,
  Menu,
  X,
} from 'lucide-react'

// Admin-shell layout reused by the SME dashboard and the My-Knowledge
// library. Responsive: a fixed sticky sidebar on desktop (md+), a slide-in
// drawer behind a hamburger on mobile. The main content is fluid (fills the
// width) with a centered max-width so it reads well from phones to 4K.
//
// `activeNav` controls which sidebar item highlights. `interviewBadge`
// shows the small count chip on the Interviews row.

type NavKey = 'home' | 'knowledge' | 'interviews' | 'notifications' | 'settings' | 'help'

export function DashboardShell({
  activeNav,
  interviewBadge,
  user,
  children,
}: {
  activeNav: NavKey
  interviewBadge?: number
  user: { name: string; title: string; initials?: string }
  children: React.ReactNode
}) {
  const router = useRouter()
  const [mobileOpen, setMobileOpen] = useState(false)
  const initials = user.initials ?? user.name.split(' ').map(s => s[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()

  const handleSignOut = () => {
    if (typeof window !== 'undefined') sessionStorage.removeItem('sme_email')
    router.replace('/sme/login')
  }

  return (
    <div className="min-h-screen bg-tmo-gray-050 font-tmo">
      {/* ── Mobile top bar ── */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between h-14 px-4 bg-tmo-gray-100 border-b border-tmo-gray-200">
        <Brand onClick={() => setMobileOpen(false)} size="sm" />
        <button
          onClick={() => setMobileOpen(true)}
          aria-label="Open menu"
          className="p-1.5 -mr-1.5 text-tmo-ink hover:bg-tmo-gray-200 rounded-tmo-input transition-colors"
        >
          <Menu size={22} />
        </button>
      </header>

      {/* ── Mobile drawer ── */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute left-0 top-0 h-full w-[268px] max-w-[82%] bg-tmo-gray-100 border-r border-tmo-gray-200 flex flex-col py-5 px-4 shadow-xl">
            <div className="flex items-center justify-between mb-4 px-1">
              <Brand onClick={() => setMobileOpen(false)} />
              <button
                onClick={() => setMobileOpen(false)}
                aria-label="Close menu"
                className="p-1.5 text-tmo-gray-600 hover:text-tmo-ink transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            <NavList activeNav={activeNav} interviewBadge={interviewBadge} onNavigate={() => setMobileOpen(false)} />
            <UserChip user={user} initials={initials} onSignOut={handleSignOut} />
          </aside>
        </div>
      )}

      <div className="flex">
        {/* ── Desktop sidebar ── */}
        <aside className="hidden md:flex w-[236px] shrink-0 bg-tmo-gray-100 border-r border-tmo-gray-200 sticky top-0 h-screen flex-col py-6 px-4">
          <div className="px-3 mb-6">
            <Brand />
          </div>
          <NavList activeNav={activeNav} interviewBadge={interviewBadge} />
          <UserChip user={user} initials={initials} onSignOut={handleSignOut} />
        </aside>

        {/* ── Main content (fluid, centered inner) ── */}
        <main className="flex-1 min-w-0 bg-white px-4 sm:px-6 lg:px-10 py-6 lg:py-10">
          <div className="mx-auto w-full max-w-[1100px]">{children}</div>
        </main>
      </div>
    </div>
  )
}

function Brand({ onClick, size = 'md' }: { onClick?: () => void; size?: 'sm' | 'md' }) {
  const badge = size === 'sm' ? 'w-7 h-7 text-xs' : 'w-8 h-8 text-sm'
  return (
    <Link
      href="/sme/dashboard"
      onClick={onClick}
      className="flex items-center gap-2 text-tmo-ink font-extrabold text-base"
    >
      <span className={`${badge} rounded-full bg-tmo-magenta text-white font-extrabold flex items-center justify-center`}>T</span>
      Project Thoth
    </Link>
  )
}

function NavList({
  activeNav,
  interviewBadge,
  onNavigate,
}: {
  activeNav: NavKey
  interviewBadge?: number
  onNavigate?: () => void
}) {
  return (
    <nav className="flex flex-col gap-0.5 flex-1">
      <NavItem href="/sme/dashboard"  icon={LayoutDashboard} label="Home"          active={activeNav === 'home'}          onClick={onNavigate} />
      <NavItem href="/sme/knowledge"  icon={BookText}        label="My knowledge"  active={activeNav === 'knowledge'}     onClick={onNavigate} />
      <NavItem href="/sme/dashboard"  icon={MessagesSquare}  label="Interviews"    active={activeNav === 'interviews'}    badge={interviewBadge} onClick={onNavigate} />
      <NavItem href="/sme/dashboard"  icon={Bell}            label="Notifications" active={activeNav === 'notifications'} onClick={onNavigate} />
      <NavItem href="/sme/dashboard"  icon={Settings}        label="Settings"      active={activeNav === 'settings'}      onClick={onNavigate} />
      <div className="flex-1" />
      <NavItem href="/sme/dashboard"  icon={LifeBuoy}        label="Help"          active={activeNav === 'help'}          onClick={onNavigate} />
    </nav>
  )
}

function UserChip({
  user,
  initials,
  onSignOut,
}: {
  user: { name: string; title: string }
  initials: string
  onSignOut: () => void
}) {
  return (
    <div className="mt-6 pt-4 border-t border-tmo-gray-200 flex items-center gap-3 px-2">
      <span className="w-9 h-9 rounded-full bg-tmo-magenta-100 text-tmo-magenta-dark text-sm font-extrabold flex items-center justify-center">
        {initials}
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-sm text-tmo-ink font-semibold truncate">{user.name}</div>
        <div className="text-xs text-tmo-gray-600 truncate">{user.title}</div>
      </div>
      <button
        onClick={onSignOut}
        aria-label="Sign out"
        className="text-tmo-gray-400 hover:text-tmo-ink transition-colors"
      >
        <LogOut size={16} />
      </button>
    </div>
  )
}

function NavItem({
  href,
  icon: Icon,
  label,
  active,
  badge,
  onClick,
}: {
  href: string
  icon: React.ElementType
  label: string
  active: boolean
  badge?: number
  onClick?: () => void
}) {
  const activeClass = active
    ? 'bg-white text-tmo-ink shadow-sm'
    : 'text-tmo-gray-600 hover:text-tmo-ink hover:bg-white/60'
  return (
    <Link
      href={href}
      onClick={onClick}
      className={`flex items-center gap-3 px-3 py-2 rounded-tmo-input text-sm font-medium transition-colors ${activeClass}`}
    >
      <Icon size={16} className={active ? 'text-tmo-magenta' : 'text-tmo-gray-600'} />
      <span className="flex-1 truncate">{label}</span>
      {badge != null && badge > 0 && (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-tmo-magenta text-white min-w-[18px] text-center">
          {badge}
        </span>
      )}
    </Link>
  )
}
