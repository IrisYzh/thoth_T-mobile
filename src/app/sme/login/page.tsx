'use client'

import { useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Eye, EyeOff } from 'lucide-react'
import { Suspense } from 'react'

function SMELoginInner() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [registered, setRegistered] = useState(false)
  const router = useRouter()
  const params = useSearchParams()

  useEffect(() => {
    if (params.get('registered') === '1') setRegistered(true)
  }, [params])

  const handleSubmit = async () => {
    if (!email.trim() || !password.trim()) {
      setError('Please enter your email and password.')
      return
    }
    if (mode === 'signup') {
      if (!confirm.trim()) {
        setError('Please confirm your password.')
        return
      }
      if (password !== confirm) {
        setError('Passwords do not match.')
        return
      }
    }
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/sme/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: mode, email: email.trim().toLowerCase(), password }),
      })
      const data = await res.json()
      if (!data.ok) {
        setError(data.error || 'Something went wrong.')
        return
      }

      if (mode === 'signup') {
        // Account created — go to register flow with email pre-filled
        router.push(`/sme/register?email=${encodeURIComponent(email.trim())}`)
        return
      }

      // Sign in: check if profile already exists
      const profileRes = await fetch(`/api/sme/onboard?email=${encodeURIComponent(email.trim())}`)
      const profileData = await profileRes.json()

      if (profileData.profile) {
        // Has profile — go to the SME dashboard. Dashboard calls
        // /api/sme/interview-resume to detect any in-progress interview and
        // offers a "Continue where you left off" CTA when one exists.
        sessionStorage.setItem('sme_email', email.trim().toLowerCase())
        router.push('/sme/dashboard')
      } else {
        // Credentials ok but no profile yet — go to register flow.
        sessionStorage.setItem('sme_email', email.trim().toLowerCase())
        router.push(`/sme/register?email=${encodeURIComponent(email.trim())}`)
      }
    } catch {
      setError('Could not connect. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSubmit()
  }

  return (
    <div className="min-h-screen bg-white flex flex-col">

      {/* Navbar */}
      <header className="sticky top-0 z-40 h-16 bg-white/80 backdrop-blur-md border-b border-ink-100
                         flex items-center px-6 md:px-10 shrink-0">
        <a href="/" className="flex items-center gap-2.5 hover:opacity-80 transition-opacity duration-150 no-underline">
          <div className="size-8 bg-magenta-500 rounded-md flex items-center justify-center shrink-0">
            <span className="text-white font-black text-base leading-none">T</span>
          </div>
          <span className="font-bold text-ink-900 text-lg tracking-tight">Project Thoth</span>
        </a>
      </header>

      {/* Main */}
      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">

          {registered && (
            <div className="mb-4 bg-green-50 border border-green-200 rounded-2xl px-5 py-3 text-sm text-green-700 font-medium text-center">
              Registration complete! Sign in to access your dashboard.
            </div>
          )}

          <div className="bg-white border border-ink-200 rounded-[28px] p-8 shadow-sm">

            {/* Mode tabs */}
            <div className="flex gap-1 bg-ink-50 rounded-full p-1 mb-8">
              {(['signin', 'signup'] as const).map(m => (
                <button
                  key={m}
                  onClick={() => { setMode(m); setError(''); setConfirm('') }}
                  className={`flex-1 py-2 rounded-full text-sm font-semibold transition-all duration-150
                    ${mode === m
                      ? 'bg-white text-ink-900 shadow-sm'
                      : 'text-ink-500 hover:text-ink-700'
                    }`}
                >
                  {m === 'signin' ? 'Sign In' : 'Sign Up'}
                </button>
              ))}
            </div>

            <h1 className="text-2xl font-bold text-ink-900 mb-1">
              {mode === 'signin' ? 'Welcome back' : 'Create account'}
            </h1>
            <p className="text-sm text-ink-500 mb-6">
              {mode === 'signin'
                ? 'Sign in to access your SME dashboard.'
                : 'Register to start contributing your expertise.'}
            </p>

            <div className="flex flex-col gap-4">
              {/* Email */}
              <div>
                <label className="block text-sm font-medium text-ink-700 mb-1.5">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  onKeyDown={handleKey}
                  placeholder="you@t-mobile.com"
                  className="w-full px-4 py-3 rounded-full border border-ink-300 bg-white
                             text-ink-900 placeholder:text-ink-400 text-sm
                             focus:outline-none focus:border-magenta-500 focus:ring-2 focus:ring-magenta-500/20
                             transition-all duration-150"
                />
              </div>

              {/* Password */}
              <div>
                <label className="block text-sm font-medium text-ink-700 mb-1.5">Password</label>
                <div className="relative">
                  <input
                    type={showPw ? 'text' : 'password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    onKeyDown={handleKey}
                    placeholder="••••••••"
                    className="w-full px-4 py-3 pr-11 rounded-full border border-ink-300 bg-white
                               text-ink-900 placeholder:text-ink-400 text-sm
                               focus:outline-none focus:border-magenta-500 focus:ring-2 focus:ring-magenta-500/20
                               transition-all duration-150"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(v => !v)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-700 transition-colors"
                  >
                    {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </div>

              {/* Confirm password — sign up only */}
              {mode === 'signup' && (
                <div>
                  <label className="block text-sm font-medium text-ink-700 mb-1.5">Confirm Password</label>
                  <div className="relative">
                    <input
                      type={showConfirm ? 'text' : 'password'}
                      value={confirm}
                      onChange={e => setConfirm(e.target.value)}
                      onKeyDown={handleKey}
                      placeholder="••••••••"
                      className={`w-full px-4 py-3 pr-11 rounded-full border bg-white
                                 text-ink-900 placeholder:text-ink-400 text-sm
                                 focus:outline-none focus:ring-2 transition-all duration-150
                                 ${confirm && confirm !== password
                                   ? 'border-red-400 focus:border-red-400 focus:ring-red-400/20'
                                   : 'border-ink-300 focus:border-magenta-500 focus:ring-magenta-500/20'
                                 }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm(v => !v)}
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-700 transition-colors"
                    >
                      {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  {confirm && confirm !== password && (
                    <p className="text-xs text-red-500 mt-1.5 px-1">Passwords do not match.</p>
                  )}
                </div>
              )}

              {error && <p className="text-sm text-red-600 px-1">{error}</p>}

              <button
                onClick={handleSubmit}
                disabled={loading || !email.trim() || !password.trim() || (mode === 'signup' && password !== confirm)}
                className="w-full py-3 rounded-full bg-magenta-500 text-white font-semibold text-sm
                           hover:bg-magenta-600 active:scale-[0.98] transition-all duration-150
                           disabled:opacity-40 disabled:cursor-wait mt-1"
              >
                {loading ? 'Please wait…' : mode === 'signin' ? 'Sign In' : 'Create Account & Continue'}
              </button>
            </div>
          </div>

          <p className="text-center text-sm text-ink-500 mt-4">
            {mode === 'signin' ? (
              <>New here?{' '}
                <button onClick={() => { setMode('signup'); setError('') }} className="text-magenta-500 font-medium hover:underline">
                  Create an account
                </button>
              </>
            ) : (
              <>Already have an account?{' '}
                <button onClick={() => { setMode('signin'); setError('') }} className="text-magenta-500 font-medium hover:underline">
                  Sign in
                </button>
              </>
            )}
          </p>

        </div>
      </main>

      <footer className="shrink-0">
        <div className="h-1.5 bg-magenta-500 w-full" />
      </footer>

    </div>
  )
}

export default function SMELoginPage() {
  return (
    <Suspense>
      <SMELoginInner />
    </Suspense>
  )
}
