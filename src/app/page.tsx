'use client'

import { useState, useRef, useEffect } from 'react'
import { Send, X, Eye, EyeOff } from 'lucide-react'
import UserWorkspace from '@/components/user/UserWorkspace'
import UserAuthModal, { getStoredUser, clearStoredUser } from '@/components/user/UserAuthModal'
import SMEOnboarding from '@/components/sme/SMEOnboarding'
import AdminDashboard from '@/components/admin/AdminDashboard'
import type { AppSession } from '@/types'
import { v4 as uuidv4 } from 'uuid'

// ============================================
// Root
// ============================================
export default function Home() {
  const [session, setSession] = useState<AppSession | null>(null)

  // Admin modal state — lives here so both Landing and User view can use it
  const [adminOpen, setAdminOpen] = useState(false)
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [showAdminPw, setShowAdminPw] = useState(false)
  const [adminLoading, setAdminLoading] = useState(false)
  const [adminError, setAdminError] = useState('')

  const closeAdminModal = () => {
    setAdminOpen(false)
    setAdminEmail('')
    setAdminPassword('')
    setAdminError('')
    setShowAdminPw(false)
  }

  const handleAdminLogin = async () => {
    if (!adminEmail.trim() || !adminPassword.trim()) return
    setAdminLoading(true)
    setAdminError('')
    try {
      const res = await fetch('/api/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: adminEmail.trim(), password: adminPassword }),
      })
      const data = await res.json()
      if (data.ok) {
        closeAdminModal()
        setSession({ role: 'admin', session_id: uuidv4() })
      } else {
        setAdminError(data.error || 'Invalid credentials.')
      }
    } catch {
      setAdminError('Could not connect. Please try again.')
    } finally {
      setAdminLoading(false)
    }
  }

  // ── User chat view — keeps the landing header ──
  if (session?.role === 'user') {
    return (
      <div className="min-h-screen bg-white flex flex-col">
        <TopNav onAdminOpen={() => setAdminOpen(true)} />
        <main className="flex-1 min-h-0">
          <UserWorkspace
            sessionId={session.session_id}
            initialMessage={session.initialMessage}
            onLogout={() => { clearStoredUser(); setSession(null) }}
          />
        </main>
        <AdminModal
          open={adminOpen}
          email={adminEmail} setEmail={setAdminEmail}
          password={adminPassword} setPassword={setAdminPassword}
          showPw={showAdminPw} setShowPw={setShowAdminPw}
          loading={adminLoading} error={adminError}
          onSubmit={handleAdminLogin} onClose={closeAdminModal}
        />
      </div>
    )
  }

  // ── SME / Admin views — standard app shell header ──
  if (session?.role === 'sme' || session?.role === 'admin') {
    return (
      <div className="min-h-screen bg-white">
        <header className="sticky top-0 z-40 h-16 bg-white/80 backdrop-blur-md border-b border-ink-100
                           flex items-center justify-between gap-2 px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSession(null)}
              className="flex items-center gap-2.5 hover:opacity-80 transition-opacity duration-150 shrink-0"
            >
              <div className="size-8 bg-magenta-500 rounded-md flex items-center justify-center shrink-0">
                <span className="text-white font-black text-base leading-none">T</span>
              </div>
              <span className="font-bold text-ink-900 text-base sm:text-lg tracking-tight whitespace-nowrap">Project Thoth</span>
            </button>
            <span className="text-ink-300 mx-1 hidden sm:inline">·</span>
            <span className="text-ink-500 text-sm truncate hidden sm:block">
              {session.role === 'sme'   && `SME: ${session.sme_profile?.full_name}`}
              {session.role === 'admin' && 'Admin Dashboard'}
            </span>
          </div>
          <button
            onClick={() => setSession(null)}
            className="text-sm text-ink-500 border border-ink-200 rounded-full px-3 sm:px-4 py-1.5 shrink-0 whitespace-nowrap
                       hover:border-ink-400 hover:text-ink-900 transition-all duration-150"
          >
            Switch Role
          </button>
        </header>
        <main>
          {session.role === 'sme' && session.sme_profile && <SMEOnboarding smeProfile={session.sme_profile} />}
          {session.role === 'admin' && <AdminDashboard />}
        </main>
      </div>
    )
  }

  // ── Landing ──
  return (
    <>
      <Landing
        onSelect={setSession}
        onAdminOpen={() => setAdminOpen(true)}
      />
      <AdminModal
        open={adminOpen}
        email={adminEmail} setEmail={setAdminEmail}
        password={adminPassword} setPassword={setAdminPassword}
        showPw={showAdminPw} setShowPw={setShowAdminPw}
        loading={adminLoading} error={adminError}
        onSubmit={handleAdminLogin} onClose={closeAdminModal}
      />
    </>
  )
}

// ============================================
// Shared top nav (landing + user chat)
// ============================================
function TopNav({ onAdminOpen }: { onAdminOpen: () => void }) {
  return (
    <header className="sticky top-0 z-40 h-16 bg-white/80 backdrop-blur-md border-b border-ink-100
                       flex items-center justify-between gap-2 px-4 sm:px-6 md:px-10 shrink-0">
      <a href="/" className="flex items-center gap-2.5 hover:opacity-80 transition-opacity duration-150 no-underline min-w-0">
        <div className="size-8 bg-magenta-500 rounded-md flex items-center justify-center shrink-0">
          <span className="text-white font-black text-base leading-none">T</span>
        </div>
        <span className="font-bold text-ink-900 text-base sm:text-lg tracking-tight whitespace-nowrap">Project Thoth</span>
      </a>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <div className="hidden sm:flex items-center gap-1.5">
          <span className="relative flex size-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
            <span className="relative inline-flex rounded-full size-2 bg-green-500" />
          </span>
          <span className="text-xs text-ink-500 font-medium">System Status: Online</span>
        </div>
        <div className="w-px h-4 bg-ink-200 hidden sm:block" />
        <button
          onClick={() => { window.location.href = '/sme/login' }}
          className="text-sm font-semibold text-white bg-magenta-500 hover:bg-magenta-600
                     rounded-full px-3 sm:px-4 py-1.5 transition-colors duration-150 whitespace-nowrap"
        >
          Enter as SME
        </button>
        <div className="w-px h-4 bg-ink-200" />
        <button
          onClick={onAdminOpen}
          className="text-sm font-medium text-ink-500 hover:text-ink-900 transition-colors duration-150 whitespace-nowrap"
        >
          Admin →
        </button>
      </div>
    </header>
  )
}

// ============================================
// Admin login modal
// ============================================
interface AdminModalProps {
  open: boolean
  email: string; setEmail: (v: string) => void
  password: string; setPassword: (v: string) => void
  showPw: boolean; setShowPw: (v: boolean) => void
  loading: boolean; error: string
  onSubmit: () => void; onClose: () => void
}

function AdminModal({ open, email, setEmail, password, setPassword, showPw, setShowPw, loading, error, onSubmit, onClose }: AdminModalProps) {
  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-white rounded-[28px] p-8 w-full max-w-sm shadow-xl relative">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-ink-400 hover:text-ink-700 transition-colors"
        >
          <X className="size-5" />
        </button>

        <h2 className="text-xl font-bold text-ink-900 mb-1">Admin Sign In</h2>
        <p className="text-sm text-ink-500 mb-6">Access the knowledge base management dashboard.</p>

        <div className="flex flex-col gap-4">
          <div>
            <label className="block text-sm font-medium text-ink-700 mb-1.5">Email</label>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && onSubmit()}
              placeholder="admin@thoth.com"
              className="w-full px-4 py-3 rounded-full border border-ink-300 bg-white
                         text-ink-900 placeholder:text-ink-400 text-sm
                         focus:outline-none focus:border-magenta-500 focus:ring-2 focus:ring-magenta-500/20
                         transition-all duration-150"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-ink-700 mb-1.5">Password</label>
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && onSubmit()}
                placeholder="••••••••"
                className="w-full px-4 py-3 pr-11 rounded-full border border-ink-300 bg-white
                           text-ink-900 placeholder:text-ink-400 text-sm
                           focus:outline-none focus:border-magenta-500 focus:ring-2 focus:ring-magenta-500/20
                           transition-all duration-150"
              />
              <button
                type="button"
                onClick={() => setShowPw(!showPw)}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-700 transition-colors"
              >
                {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>

          {error && <p className="text-sm text-red-600 px-1">{error}</p>}

          <button
            onClick={onSubmit}
            disabled={loading || !email.trim() || !password.trim()}
            className="w-full py-3 rounded-full bg-magenta-500 text-white font-semibold text-sm
                       hover:bg-magenta-600 active:scale-[0.98] transition-all duration-150
                       disabled:opacity-40 disabled:cursor-wait mt-1"
          >
            {loading ? 'Signing in…' : 'Sign In'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ============================================
// Landing page
// ============================================
function Landing({
  onSelect,
  onAdminOpen,
}: {
  onSelect: (s: AppSession) => void
  onAdminOpen: () => void
}) {
  const [chatInput, setChatInput] = useState('')
  const chatInputRef = useRef<HTMLTextAreaElement>(null)

  // Login/register gate — shown after the user submits their first message,
  // before Thoth answers. Skipped if they're already signed in on this device.
  const [authOpen, setAuthOpen] = useState(false)
  const pendingMsgRef = useRef<string>('')

  // Auto-login after SME sign-in redirect
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (params.get('sme_login') === '1') {
      const email = sessionStorage.getItem('sme_email')
      window.history.replaceState({}, '', '/')
      if (email) {
        sessionStorage.removeItem('sme_email')
        fetch(`/api/sme/onboard?email=${encodeURIComponent(email)}`)
          .then(r => r.json())
          .then(data => {
            if (data.profile) onSelect({ role: 'sme', sme_profile: data.profile, session_id: uuidv4() })
          })
      }
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const enterChat = (msg: string) => {
    onSelect({ role: 'user', session_id: uuidv4(), initialMessage: msg || undefined })
  }

  const handleStartChat = () => {
    const msg = chatInput.trim()
    // Already signed in on this device → straight to the answer.
    if (getStoredUser()) {
      enterChat(msg)
      return
    }
    // Otherwise gate on login/register before Thoth responds.
    pendingMsgRef.current = msg
    setAuthOpen(true)
  }

  const handleChatKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleStartChat()
    }
  }

  return (
    <div className="min-h-screen bg-white flex flex-col">

      <TopNav onAdminOpen={onAdminOpen} />

      {/* ── Main ── */}
      <main className="flex-1 flex flex-col items-center justify-center px-6 md:px-10 py-12">
        <div className="w-full max-w-2xl flex flex-col items-center gap-8">

          {/* Hero */}
          <div className="text-center">
            <h1 className="text-5xl font-bold tracking-tight text-ink-900 leading-tight">
              Hi, I&apos;m Thoth.
            </h1>
            <p className="text-xl text-ink-600 mt-4 leading-relaxed">
              Your intelligent knowledge assistant: grounded answers from experts,
              or a direct connection to the right person.
            </p>
          </div>

          {/* Chat input */}
          <div className="w-full">
            <div className="relative bg-white border border-ink-200 rounded-[28px] shadow-sm
                            hover:border-ink-300 focus-within:border-magenta-500
                            focus-within:ring-4 focus-within:ring-magenta-500/10
                            transition-all duration-150">
              <textarea
                ref={chatInputRef}
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                onKeyDown={handleChatKeyDown}
                placeholder="Ask me anything: benefits, IT setup, policies, processes…"
                rows={3}
                className="w-full resize-none bg-transparent px-6 pt-5 pb-16 text-base text-ink-900
                           placeholder:text-ink-400 focus:outline-none leading-relaxed rounded-[28px]"
              />
              <div className="absolute bottom-4 right-4 flex items-center gap-2">
                <span className="text-xs text-ink-400 hidden sm:block">Enter to send · Shift+Enter for new line</span>
                <button
                  onClick={handleStartChat}
                  className="size-10 rounded-full bg-magenta-500 text-white
                             hover:bg-magenta-600 active:scale-95 transition-all duration-150
                             flex items-center justify-center shrink-0"
                >
                  <Send className="size-4" strokeWidth={2} />
                </button>
              </div>
            </div>

            {/* Quick-start chips */}
            <div className="flex flex-wrap gap-2 mt-3 justify-center">
              {[
                // Classified & routed to the Legal SME (contract + liability keywords)
                'Can I sign a vendor contract that caps T-Mobile’s liability at 12 months of fees?',
                // Answerable from the Legal SME’s approved knowledge base
                'What is T-Mobile’s required retention period for signed customer contracts?',
                // No KB coverage / outside SME scope → escalated to admin
                'What is T-Mobile’s process for sponsoring an H-1B work visa for a new hire?',
              ].map(q => (
                <button
                  key={q}
                  onClick={() => { setChatInput(q); chatInputRef.current?.focus() }}
                  className="text-sm text-ink-600 border border-ink-200 rounded-full px-4 py-1.5
                             hover:border-magenta-400 hover:text-magenta-600 transition-all duration-150"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

        </div>
      </main>

      {/* ── Footer ── */}
      <footer className="shrink-0 pb-2">
        <p className="text-center text-xs text-ink-400 py-4">
          PoC Demo &middot; Project Thoth v1.0. Adaptive SME knowledge capture for T-Mobile internal PoC.
        </p>
        <div className="h-1.5 bg-magenta-500 w-full" />
      </footer>

      <UserAuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSuccess={() => {
          setAuthOpen(false)
          enterChat(pendingMsgRef.current)
        }}
      />

    </div>
  )
}
