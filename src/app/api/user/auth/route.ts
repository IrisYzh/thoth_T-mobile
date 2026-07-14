// ============================================
// API: /api/user/auth
// End-user register / login, backed by the app_users table.
//   POST { mode: 'register', email, password, name }
//   POST { mode: 'login',    email, password }
// Returns { user: { user_id, email, full_name } } on success.
// ============================================

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { hashPassword, verifyPassword } from '@/lib/password'

export const runtime = 'nodejs'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function POST(req: NextRequest) {
  try {
    const { mode, email, password, name } = await req.json()
    const cleanEmail = String(email || '').trim().toLowerCase()

    if (!EMAIL_RE.test(cleanEmail)) {
      return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 })
    }
    if (typeof password !== 'string' || password.length < 4) {
      return NextResponse.json({ error: 'Password must be at least 4 characters.' }, { status: 400 })
    }

    if (mode === 'register') {
      if (!name || !String(name).trim()) {
        return NextResponse.json({ error: 'Please enter your name.' }, { status: 400 })
      }

      const { data: existing, error: lookupErr } = await supabaseAdmin
        .from('app_users')
        .select('user_id')
        .eq('email', cleanEmail)
        .maybeSingle()
      if (lookupErr) throw lookupErr
      if (existing) {
        return NextResponse.json({ error: 'An account with this email already exists.' }, { status: 409 })
      }

      const password_hash = await hashPassword(password)
      const { data, error } = await supabaseAdmin
        .from('app_users')
        .insert({ email: cleanEmail, full_name: String(name).trim(), password_hash })
        .select('user_id, email, full_name')
        .single()
      if (error) throw error

      return NextResponse.json({ user: data })
    }

    // Default: login
    const { data: user, error } = await supabaseAdmin
      .from('app_users')
      .select('user_id, email, full_name, password_hash')
      .eq('email', cleanEmail)
      .maybeSingle()
    if (error) throw error

    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 })
    }

    return NextResponse.json({
      user: { user_id: user.user_id, email: user.email, full_name: user.full_name },
    })
  } catch (err: any) {
    console.error('user/auth error:', err)
    return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 })
  }
}
