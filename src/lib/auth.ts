import { NextRequest, NextResponse } from 'next/server'

export function requireBenchmarkAuth(req: NextRequest): NextResponse | null {
  const key = process.env.BENCHMARK_API_KEY
  if (!key) {
    return NextResponse.json(
      { error: 'Benchmark API key is not configured', code: 'AUTH_NOT_CONFIGURED' },
      { status: 503 }
    )
  }

  const auth = req.headers.get('authorization')
  const expected = `Bearer ${key}`
  if (!auth || auth !== expected) {
    return NextResponse.json(
      { error: 'Unauthorized', code: 'UNAUTHORIZED' },
      { status: 401 }
    )
  }
  return null
}
