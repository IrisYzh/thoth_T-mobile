import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'

export async function POST(req: NextRequest) {
  try {
    const { action, email, password } = await req.json()

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 })
    }

    const normalizedEmail = email.trim().toLowerCase()

    if (action === 'signup') {
      const { data: existing } = await supabaseAdmin
        .from('sme_credentials')
        .select('email')
        .eq('email', normalizedEmail)
        .maybeSingle()

      if (existing) {
        return NextResponse.json(
          { error: 'An account with this email already exists. Please sign in.' },
          { status: 409 }
        )
      }

      const { error } = await supabaseAdmin
        .from('sme_credentials')
        .insert({ email: normalizedEmail, password })

      if (error) throw error
      return NextResponse.json({ ok: true })
    }

    if (action === 'signin') {
      const { data } = await supabaseAdmin
        .from('sme_credentials')
        .select('email')
        .eq('email', normalizedEmail)
        .eq('password', password)
        .maybeSingle()

      if (!data) {
        return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 })
      }

      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'Invalid action.' }, { status: 400 })
  } catch (error: any) {
    console.error('sme/auth error:', error)
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 })
  }
}
