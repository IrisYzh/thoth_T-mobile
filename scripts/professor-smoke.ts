/**
 * Professor-style E2E smoke test.
 *
 * This mirrors the high-risk benchmark handshake:
 * create SME -> create interview -> add SME facts -> synthesize -> approve
 * only the returned entry_id -> admin approve -> ask a downstream question.
 *
 * Usage:
 *   API_BASE=http://localhost:3000/api/v1 BENCHMARK_API_KEY=... npx tsx scripts/professor-smoke.ts
 *   API_BASE=https://bonus-thoth-chick-fil-b-2.vercel.app/api/v1 BENCHMARK_API_KEY=... npx tsx scripts/professor-smoke.ts
 */

type Json = Record<string, any>

const API_BASE = process.env.API_BASE || 'http://localhost:3000/api/v1'
const API_KEY = process.env.BENCHMARK_API_KEY

if (!API_KEY) {
  console.error('BENCHMARK_API_KEY is required')
  process.exit(1)
}

async function request(method: string, path: string, body?: Json): Promise<Json> {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(`${method} ${path} failed with HTTP ${res.status}: ${JSON.stringify(json).slice(0, 500)}`)
  }
  return json
}

function assertIncludes(haystack: string, needles: string[]) {
  const missing = needles.filter(needle => !haystack.toLowerCase().includes(needle.toLowerCase()))
  if (missing.length) {
    throw new Error(`Answer missed expected facts: ${missing.join(', ')}\n\nAnswer:\n${haystack}`)
  }
}

async function main() {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  console.log(`API_BASE=${API_BASE}`)

  const sme = await request('POST', '/smes', {
    name: `Eval Smoke Contracts SME ${suffix}`,
    specialization: 'commercial_contracts',
    sub_areas: ['vendor MSA', 'limitation of liability', 'confidentiality', 'data breach coverage'],
    contact_email: `eval-smoke-${suffix}@thoth.local`,
  })

  const interview = await request('POST', `/smes/${sme.sme_id}/interviews`, {
    topic: 'commercial_contracts',
  })

  await request('POST', `/interviews/${interview.interview_id}/turns`, {
    sme_response: [
      'Vendor MSAs need Legal review when limitation of liability is uncapped.',
      'Legal review is also required when confidentiality or data breach claims are excluded.',
      'Review is required if the liability cap is below twelve months of fees.',
      'Commercial Contracts owns MSA legal terms; Privacy should join review when a vendor accesses personal data.',
    ].join(' '),
  })

  const synthesized = await request('POST', `/smes/${sme.sme_id}/knowledge/synthesize`, {
    interview_ids: [interview.interview_id],
    material_ids: [],
    topic: 'commercial_contracts',
  })

  await request('POST', `/knowledge/${synthesized.entry_id}/approve`, {})
  await request('POST', `/knowledge/${synthesized.entry_id}/admin-approve`, {})

  const query = await request('POST', '/query', {
    question: 'Which specific terms in a SaaS vendor agreement automatically trigger a Legal review requirement?',
    session_id: `prof-smoke-${suffix}`,
  })

  if (query.response_type !== 'answer') {
    throw new Error(`Expected response_type=answer, got ${query.response_type}: ${JSON.stringify(query).slice(0, 800)}`)
  }

  assertIncludes(query.answer || '', ['uncapped', 'confidentiality', 'data breach', 'twelve months'])
  if (!Array.isArray(query.sources) || query.sources.length === 0) {
    throw new Error(`Expected at least one KB source, got: ${JSON.stringify(query.sources)}`)
  }

  console.log('Professor-style smoke passed')
  console.log(`entry_id=${synthesized.entry_id}`)
}

main().catch(err => {
  console.error(err.message || err)
  process.exit(1)
})
