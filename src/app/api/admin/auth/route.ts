import { NextRequest, NextResponse } from 'next/server'

const ADMIN_EMAIL = 'admin@thoth.com'
const ADMIN_PASSWORD = 'thothadmin'

export async function POST(req: NextRequest) {
  try {
    const { email, password } = await req.json()

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 })
    }

    if (email.trim().toLowerCase() === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'Invalid credentials.' }, { status: 401 })
  } catch {
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
