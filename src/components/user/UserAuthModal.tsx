'use client'

import { useState } from 'react'
import { X, Eye, EyeOff, Sparkles } from 'lucide-react'

export interface ThothUser {
  user_id: string
  name: string
  email: string
}

const USER_KEY = 'thoth_user'

/**
 * Read the signed-in user from the local session cache. Accounts and history
 * live in Supabase; this is just a client cache of who's logged in so a page
 * reload doesn't force re-login (a real build would use an auth cookie/token).
 */
export function getStoredUser(): ThothUser | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(USER_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ThothUser
    return parsed?.user_id ? parsed : null
  } catch {
    return null
  }
}

/** Sign out — clears the local session cache (the Supabase account stays). */
export function clearStoredUser() {
  if (typeof window === 'undefined') return
  try {
    localStorage.removeItem(USER_KEY)
  } catch {
    /* storage unavailable */
  }
}

function cacheSession(user: ThothUser) {
  try {
    localStorage.setItem(USER_KEY, JSON.stringify(user))
  } catch {
    /* storage unavailable — session is in-memory only */
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface Props {
  open: boolean
  onClose: () => void
  onSuccess: (user: ThothUser) => void
}

/**
 * Login / register gate shown before Thoth answers the first question.
 * Calls /api/user/auth — accounts are stored (scrypt-hashed) in Supabase.
 */
export default function UserAuthModal({ open, onClose, onSuccess }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  if (!open) return null

  const submit = async () => {
    setError('')

    if (!EMAIL_RE.test(email.trim())) {
      setError('Please enter a valid email address.')
      return
    }
    if (password.length < 4) {
      setError('Password must be at least 4 characters.')
      return
    }
    if (mode === 'register' && !name.trim()) {
      setError('Please enter your name.')
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/user/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, email: email.trim(), password, name: name.trim() }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Something went wrong. Please try again.')
        return
      }
      const user: ThothUser = {
        user_id: data.user.user_id,
        name: data.user.full_name,
        email: data.user.email,
      }
      cacheSession(user)
      onSuccess(user)
    } catch {
      setError('Could not connect. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const isRegister = mode === 'register'

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm px-4"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-white rounded-[28px] p-8 w-full max-w-sm shadow-xl relative">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-ink-400 hover:text-ink-700 transition-colors"
          aria-label="Close"
        >
          <X className="size-5" />
        </button>

        <div className="flex items-center gap-2 mb-1">
          <div className="size-7 bg-magenta-500 rounded-md flex items-center justify-center shrink-0">
            <Sparkles className="size-4 text-white" />
          </div>
          <h2 className="text-xl font-bold text-ink-900">
            {isRegister ? 'Create your account' : 'Sign in to continue'}
          </h2>
        </div>
        <p className="text-sm text-ink-500 mb-6">
          {isRegister
            ? 'Set up an account so Thoth can tailor answers to you.'
            : 'Sign in so Thoth can answer your question.'}
        </p>

        {/* Tab switch */}
        <div className="flex p-1 bg-ink-50 rounded-full mb-6">
          {(['login', 'register'] as const).map(m => (
            <button
              key={m}
              onClick={() => { setMode(m); setError('') }}
              className={`flex-1 py-2 rounded-full text-sm font-semibold transition-all duration-150 ${
                mode === m ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-500 hover:text-ink-700'
              }`}
            >
              {m === 'login' ? 'Sign In' : 'Register'}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-4">
          {isRegister && (
            <div>
              <label className="block text-sm font-medium text-ink-700 mb-1.5">Name</label>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && submit()}
                placeholder="Jane Doe"
                className="w-full px-4 py-3 rounded-full border border-ink-300 bg-white
                           text-ink-900 placeholder:text-ink-400 text-sm
                           focus:outline-none focus:border-magenta-500 focus:ring-2 focus:ring-magenta-500/20
                           transition-all duration-150"
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-ink-700 mb-1.5">Email</label>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && submit()}
              placeholder="you@gix.org"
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
                onKeyDown={e => e.key === 'Enter' && submit()}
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
                aria-label={showPw ? 'Hide password' : 'Show password'}
              >
                {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>

          {error && <p className="text-sm text-red-600 px-1">{error}</p>}

          <button
            onClick={submit}
            disabled={loading}
            className="w-full py-3 rounded-full bg-magenta-500 text-white font-semibold text-sm
                       hover:bg-magenta-600 active:scale-[0.98] transition-all duration-150
                       disabled:opacity-40 disabled:cursor-wait mt-1"
          >
            {loading
              ? (isRegister ? 'Creating account…' : 'Signing in…')
              : (isRegister ? 'Create account & continue' : 'Sign in & continue')}
          </button>

          <p className="text-center text-xs text-ink-400">
            {isRegister ? 'Already have an account? ' : "Don't have an account? "}
            <button
              onClick={() => { setMode(isRegister ? 'login' : 'register'); setError('') }}
              className="text-magenta-600 font-semibold hover:underline"
            >
              {isRegister ? 'Sign in' : 'Register'}
            </button>
          </p>
        </div>
      </div>
    </div>
  )
}
