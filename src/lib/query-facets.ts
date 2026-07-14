// ============================================
// Query-facet extractor
//
// Proposal 2 (LLM off critical path): instead of one big "answer-everything"
// LLM call, we use a TINY cheap LLM call to extract structured query facets
// (practice_area, business_action, jurisdiction, audience, topic).
//
// Proposal 3a (Query Expansion): each dimension returns up to 3 candidates
// ranked by likelihood. The downstream SQL filter uses OR/IN, so even if
// the top guess is wrong, the secondary candidates can still match.
// ============================================

import { callLLM } from '@/lib/claude'

export type QueryFacets = Partial<Record<
  'practice_area' | 'business_action' | 'jurisdiction' | 'audience' | 'topic',
  string[]
>>

const FACET_EXTRACTOR_PROMPT = `You convert a user question into structured retrieval facets.

Output a JSON object. For each of these dimensions, list UP TO 3 candidate values
ranked most-likely first. OMIT a dimension entirely if the question gives no signal:

  practice_area    Legal specialty. Examples: "Intellectual Property", "Trade Compliance",
                   "Privacy & Data Protection", "Employment Law", "Corporate Governance"
  business_action  Day-to-day work type. Examples: "Contract Review", "Compliance Audit",
                   "Dispute Resolution", "Due Diligence", "Patent Prosecution"
  jurisdiction     Geographic / regulatory scope. Examples: "EU/GDPR", "Federal",
                   "Washington State", "California (CCPA)", "Global"
  audience         Who is affected. Examples: "Internal Employees", "B2B Enterprise",
                   "Consumer / B2C", "Partner Channels"
  topic            Catch-all for specific concepts not covered above. Examples:
                   "Article 39 breach notification", "termination data", "NDA template"

RULES:
  • This is QUERY EXPANSION. Listing 2-3 candidates per dim gives the SQL filter
    multiple fallback hooks — even if the primary guess is wrong, a secondary
    candidate can still match the right KB entry.
  • Do NOT invent values that aren't reasonably implied by the question.
  • Return ONLY the JSON object. No prose, no markdown, no code fences.

EXAMPLE 1:
  Question: "We just had a data breach affecting EU customers — what's the notification window?"
  → {"practice_area": ["Privacy & Data Protection"], "topic": ["data breach notification", "Article 39"], "jurisdiction": ["EU/GDPR"], "audience": ["Consumer / B2C"]}

EXAMPLE 2:
  Question: "How do I handle an employee leaving and taking client data?"
  → {"practice_area": ["Employment Law", "Privacy & Data Protection", "Intellectual Property"], "topic": ["termination data", "trade secret leakage"], "audience": ["Internal Employees"]}

EXAMPLE 3 (vague):
  Question: "What's the process?"
  → {}

USER QUESTION: {{QUESTION}}`

export async function extractFacets(question: string): Promise<QueryFacets> {
  if (!question || !question.trim()) return {}

  const prompt = FACET_EXTRACTOR_PROMPT.replace('{{QUESTION}}', question.trim())

  // Small, cheap, deterministic call. max_tokens=300 is plenty for a JSON blob.
  let text: string
  try {
    const result = await callLLM(prompt, [{ role: 'user', content: 'Extract facets now.' }], 300)
    text = result.text
  } catch {
    return {}
  }

  try {
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start === -1 || end === -1) return {}
    const parsed = JSON.parse(cleaned.slice(start, end + 1))

    const allowed: (keyof QueryFacets)[] = [
      'practice_area', 'business_action', 'jurisdiction', 'audience', 'topic',
    ]
    const out: QueryFacets = {}
    for (const dim of allowed) {
      const raw = parsed[dim]
      if (!Array.isArray(raw)) continue
      const values = raw
        .filter((v: unknown) => typeof v === 'string' && v.trim())
        .map((v: string) => v.trim())
        .slice(0, 3)
      if (values.length > 0) out[dim] = values
    }
    return out
  } catch {
    return {}
  }
}

/** True iff any dimension has at least one candidate value. */
export function hasAnyFacet(f: QueryFacets): boolean {
  return Object.values(f).some(v => Array.isArray(v) && v.length > 0)
}
