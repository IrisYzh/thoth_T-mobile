type GroundedEntry = {
  synthesized_answer?: string
  structured_content?: {
    key_points?: string[]
  } | null
}

function cleanSentence(value: string): string {
  const cleaned = value.replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  return /[.!?]$/.test(cleaned) ? cleaned : `${cleaned}.`
}

function unique(values: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    const cleaned = value.replace(/\s+/g, ' ').trim()
    const key = cleaned.toLowerCase()
    if (!cleaned || seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
  }
  return out
}

export function buildGroundedFastAnswer(entries: GroundedEntry[], disclaimer: string): string | null {
  const entry = entries[0]
  if (!entry?.synthesized_answer?.trim()) return null

  const facts = unique([
    entry.synthesized_answer,
    ...(entry.structured_content?.key_points || []),
  ]).slice(0, 5)

  const citedFacts = facts
    .map(fact => `${cleanSentence(fact)} [KB-1]`)
    .join(' ')

  return `${citedFacts}\n\n${disclaimer}`
}
