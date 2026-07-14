// Per-department LLM extraction prompt router.
//
// Given a department + the existing tag pool, returns the system prompt
// the LLM should use to extract tagged_topics from SME free-text input.

import { LEGAL_PROFILE_PROMPT } from './legal'
import { GENERAL_PROFILE_PROMPT } from './general'
import { supabaseAdmin } from '@/lib/supabase'
import type { TaggedTopic, TopicDimension } from '@/lib/tagged-topics'

const DEPARTMENT_LABELS: Record<string, string> = {
  legal: 'Legal & Compliance',
  people_talent: 'Human Resources & People',
  finance_operations: 'Finance & Accounting',
  product_engineering: 'Product & Engineering',
  it_security: 'IT & Security',
  facilities: 'Facilities & Workplace',
  business_markets: 'Sales & Business Development',
  consumer_markets: 'Marketing & Brand',
  customer_experience: 'Customer Success & Support',
  general: 'General / Cross-functional',
}

// Render the existing-tags pool section of the prompt by querying the DB.
// Returns a multi-line string grouped by dimension.
async function renderExistingTagPool(department: string): Promise<string> {
  // Pull all tagged_topics across all SMEs in this department (and a sample
  // from other departments — cross-pollination is fine for synonym normalization).
  const { data: rows } = await supabaseAdmin
    .from('sme_profiles')
    .select('tagged_topics, domain')

  if (!rows || rows.length === 0) return '  (no existing tags yet — extract freely)'

  // Group by dimension. Prefer same-department tags first.
  const byDimSelf: Record<string, Set<string>> = {}
  const byDimOther: Record<string, Set<string>> = {}
  for (const r of rows) {
    const tagged = (r.tagged_topics || []) as TaggedTopic[]
    const target = r.domain === department ? byDimSelf : byDimOther
    for (const t of tagged) {
      if (!t.value || !t.dimension) continue
      target[t.dimension] = target[t.dimension] || new Set()
      target[t.dimension].add(t.value)
    }
  }

  const dims: TopicDimension[] = ['practice_area', 'business_action', 'jurisdiction', 'audience', 'topic']
  const lines: string[] = []
  for (const dim of dims) {
    const self = Array.from(byDimSelf[dim] || []).sort()
    const other = Array.from(byDimOther[dim] || []).filter(v => !byDimSelf[dim]?.has(v)).sort()
    const all = [...self, ...other.slice(0, 10)]  // top 10 from other depts
    if (all.length === 0) continue
    lines.push(`  ${dim}: [${all.map(v => `"${v}"`).join(', ')}]`)
  }
  return lines.length > 0 ? lines.join('\n') : '  (no existing tags yet — extract freely)'
}

/**
 * Build the system prompt for SME profile extraction, choosing the right
 * variant based on the SME's resolved department.
 *
 * @param department canonical department value (e.g. 'legal', 'it_security')
 */
export async function buildProfileExtractionPrompt(department: string): Promise<string> {
  const isLegal = department === 'legal'
  const template = isLegal ? LEGAL_PROFILE_PROMPT : GENERAL_PROFILE_PROMPT
  const label = DEPARTMENT_LABELS[department] || department
  const tagPool = await renderExistingTagPool(department)
  return template
    .replace('{{DEPARTMENT_LABEL}}', label)
    .replace('{{EXISTING_TAGS_BY_DIMENSION}}', tagPool)
}
