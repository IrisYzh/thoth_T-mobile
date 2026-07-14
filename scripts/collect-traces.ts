/**
 * scripts/collect-traces.ts
 *
 * Phase 2 step 1 of the podcast eval loop: collect real traces.
 *
 * Hits /api/v1/query for each scenario in scripts/scenarios.json,
 * threads a unique session_id per scenario so multi-turn cases exercise
 * real session state, and writes every request + response to a jsonl
 * file under traces/.
 *
 * Does NO judging. The point is to capture data that a human can then
 * read, open-code, and cluster manually before we write any assertions.
 *
 * Usage:
 *   API_BASE=https://bonus-thoth-chick-fil-b-2.vercel.app/api/v1 \
 *   BENCHMARK_API_KEY=... \
 *     tsx scripts/collect-traces.ts
 *
 *   # against local dev server
 *   API_BASE=http://localhost:3000/api/v1 npm run collect-traces
 *
 *   # filter by category
 *   tsx scripts/collect-traces.ts --only=multi_turn
 */

import fs from 'fs'
import path from 'path'

type Turn = { q: string }
type Scenario = { id: string; category: string; turns: Turn[]; _intent?: string }

const API_BASE = process.env.API_BASE || 'https://bonus-thoth-chick-fil-b-2.vercel.app/api/v1'
const API_KEY = process.env.BENCHMARK_API_KEY
if (!API_KEY) { console.error('ERROR: BENCHMARK_API_KEY not set'); process.exit(1) }

const onlyArg = process.argv.find(a => a.startsWith('--only='))?.split('=')[1]
const scenariosPath = path.join(process.cwd(), 'scripts/scenarios.json')
const allScenarios: Scenario[] = JSON.parse(fs.readFileSync(scenariosPath, 'utf8'))
const scenarios = onlyArg ? allScenarios.filter(s => s.category === onlyArg) : allScenarios

const tracesDir = path.join(process.cwd(), 'traces')
fs.mkdirSync(tracesDir, { recursive: true })
const ts = new Date().toISOString().replace(/[:.]/g, '-')
const outPath = path.join(tracesDir, `run-${ts}.jsonl`)
const ws = fs.createWriteStream(outPath)

console.log(`\nThoth trace collector`)
console.log(`API_BASE:  ${API_BASE}`)
console.log(`Scenarios: ${scenarios.length}${onlyArg ? ` (filtered to category="${onlyArg}")` : ''}`)
console.log(`Output:    ${outPath}\n`)

async function postQuery(question: string, session_id: string) {
  const t0 = Date.now()
  let status = 0, json: any = null, err: any = null
  try {
    const res = await fetch(`${API_BASE}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({ question, session_id }),
    })
    status = res.status
    json = await res.json().catch(() => ({ _parse_error: 'non-json response' }))
  } catch (e: any) {
    err = e?.message || String(e)
  }
  return { status, json, err, latency_ms: Date.now() - t0 }
}

;(async () => {
  let totalTurns = 0
  let failed = 0

  for (const sc of scenarios) {
    const session_id = `trace-${sc.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    process.stdout.write(`${sc.id} [${sc.category.padEnd(15)}] `)

    for (let i = 0; i < sc.turns.length; i++) {
      const turn = sc.turns[i]
      const { status, json, err, latency_ms } = await postQuery(turn.q, session_id)

      const record = {
        scenario_id: sc.id,
        category: sc.category,
        intent: sc._intent ?? null,
        turn: i + 1,
        total_turns: sc.turns.length,
        session_id,
        timestamp: new Date().toISOString(),
        latency_ms,
        request: { question: turn.q, session_id },
        status,
        response: err ? { _network_error: err } : json,
      }
      ws.write(JSON.stringify(record) + '\n')
      totalTurns++

      if (err) {
        process.stdout.write(`E`)
        failed++
      } else if (status >= 400) {
        process.stdout.write(`${status}`)
        failed++
      } else {
        const t = (json && json.response_type) || '?'
        process.stdout.write(t[0]?.toUpperCase() ?? 'O')
      }
    }
    process.stdout.write('\n')
  }

  ws.end()
  console.log(`\n${totalTurns} turns captured across ${scenarios.length} scenarios.`)
  if (failed) console.log(`${failed} turns failed (non-2xx or network error). Open the trace file to debug.`)
  console.log(`\nNext step: open ${outPath} in VS Code and write open-coding notes.`)
  console.log(`Tip: install the "JSON Lines" or "Pretty JSON" extension for readable display.\n`)
})().catch(err => {
  console.error('FATAL:', err)
  process.exit(2)
})
