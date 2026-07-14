export type EvidenceEntry = {
  entry_id: string
  sme_id: string
  similarity?: number
  synthesized_answer: string
  structured_content?: { key_points?: string[] } | null
  answer_policy?: { answer_mode?: string } | null
  exposable_to_users?: boolean
  conflict_detected?: boolean
  conflict_entry_ids?: string[]
  sme_profiles?: {
    full_name?: string
    domain?: string
    topics?: unknown
  } | null
}

export type EvidenceRelationship =
  | 'single_source'
  | 'corroborating'
  | 'complementary'
  | 'conflicting'

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'before', 'by', 'for', 'from',
  'in', 'is', 'it', 'must', 'of', 'on', 'or', 'required', 'requires', 'the',
  'to', 'use', 'with',
])
const FREQUENCY = /\b(annually|yearly|monthly|weekly|daily|every\s+(?:\w+\s+)?(?:hours?|days?|weeks?|months?|years?))\b/gi
const NUMBER_UNIT = /\b\d+(?:\.\d+)?\s*(?:%|percent|minutes?|hours?|days?|weeks?|months?|years?)\b/gi

function tokens(value: string): Set<string> {
  const stem = (token: string) => token
    .replace(/pections?$/, 'pect')
    .replace(/ed$/, '')
    .replace(/ing$/, '')
    .replace(/s$/, '')
  return new Set(value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(token => token.length > 2 && !STOP_WORDS.has(token))
    .map(stem))
}

function overlapRatio(left: string, right: string): number {
  const a = tokens(left)
  const b = tokens(right)
  if (!a.size || !b.size) return 0
  let overlap = 0
  for (const token of a) if (b.has(token)) overlap++
  return overlap / Math.min(a.size, b.size)
}

function facts(entry: EvidenceEntry): string[] {
  return Array.from(new Set([
    entry.synthesized_answer,
    ...(entry.structured_content?.key_points || []),
  ].map(value => value.replace(/\s+/g, ' ').trim()).filter(Boolean)))
}

function exactValues(value: string): string[] {
  return Array.from(new Set([
    ...(value.match(FREQUENCY) || []),
    ...(value.match(NUMBER_UNIT) || []),
  ].map(item => item.toLowerCase())))
}

function conflicts(left: string, right: string): boolean {
  if (overlapRatio(left, right) < 0.45) return false
  const leftValues = exactValues(left)
  const rightValues = exactValues(right)
  if (leftValues.length && rightValues.length && !leftValues.some(value => rightValues.includes(value))) return true

  const leftProhibits = /\b(must not|never|prohibited|cannot|can't)\b/i.test(left)
  const rightProhibits = /\b(must not|never|prohibited|cannot|can't)\b/i.test(right)
  const leftRequires = /\b(must|required|requires|shall)\b/i.test(left)
  const rightRequires = /\b(must|required|requires|shall)\b/i.test(right)
  return (leftProhibits && rightRequires && !rightProhibits)
    || (rightProhibits && leftRequires && !leftProhibits)
}

function eligible(entries: EvidenceEntry[]): EvidenceEntry[] {
  const seen = new Set<string>()
  return entries.filter(entry => {
    if (!entry.entry_id || seen.has(entry.entry_id)) return false
    if (entry.exposable_to_users === false || entry.answer_policy?.answer_mode === 'route') return false
    seen.add(entry.entry_id)
    return true
  })
}

export function analyzeEvidence(entries: EvidenceEntry[]): {
  relationship: EvidenceRelationship
  entries: EvidenceEntry[]
  conflictClaims: string[]
} {
  const usable = eligible(entries)
  if (usable.some(entry => entry.conflict_detected)) {
    return {
      relationship: 'conflicting',
      entries: usable,
      conflictClaims: ['A previous unresolved conflict is recorded for this approved knowledge.'],
    }
  }
  const smeIds = new Set(usable.map(entry => entry.sme_id))
  if (smeIds.size <= 1) return { relationship: 'single_source', entries: usable, conflictClaims: [] }

  const conflictClaims: string[] = []
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      if (usable[i].sme_id === usable[j].sme_id) continue
      for (const left of facts(usable[i])) {
        for (const right of facts(usable[j])) {
          if (conflicts(left, right)) conflictClaims.push(`${left} <> ${right}`)
        }
      }
    }
  }
  if (conflictClaims.length) return { relationship: 'conflicting', entries: usable, conflictClaims }

  const pairs: number[] = []
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      if (usable[i].sme_id !== usable[j].sme_id) {
        pairs.push(overlapRatio(usable[i].synthesized_answer, usable[j].synthesized_answer))
      }
    }
  }
  const relationship = pairs.some(score => score >= 0.55) ? 'corroborating' : 'complementary'
  return { relationship, entries: usable, conflictClaims: [] }
}

function citedSentence(value: string, citation: string): string {
  const clean = value.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '')
  return clean ? `${clean} ${citation}.` : ''
}

function expertise(entry: EvidenceEntry): string {
  const domain = entry.sme_profiles?.domain
  const topics = Array.isArray(entry.sme_profiles?.topics)
    ? entry.sme_profiles?.topics.map(String).filter(Boolean).slice(0, 2)
    : []
  return [domain, ...topics].filter(Boolean).join(', ') || 'their stored expertise'
}

export function buildGroundedEvidenceAnswer(entries: EvidenceEntry[], disclaimer: string): string {
  const analysis = analyzeEvidence(entries)
  if (!analysis.entries.length) return ''

  if (analysis.relationship === 'conflicting') {
    const claims = analysis.entries.map((entry, index) =>
      `${entry.sme_profiles?.full_name || 'An approved expert'} states: ${citedSentence(entry.synthesized_answer, `[KB-${index + 1}]`)}`
    )
    return `The approved knowledge contains conflicting guidance, so I cannot provide a definitive answer. ${claims.join(' ')}`
  }

  const expertIntro = analysis.entries.length > 1
    ? `${analysis.entries.map((entry, index) =>
        `${entry.sme_profiles?.full_name || 'An approved expert'} (${expertise(entry)}) [KB-${index + 1}]`
      ).join(' and ')} provide ${analysis.relationship === 'corroborating' ? 'similar' : 'complementary'} approved guidance.`
    : ''

  const supportedFacts = analysis.entries.flatMap((entry, index) =>
    facts(entry).map(fact => citedSentence(fact, `[KB-${index + 1}]`))
  )

  return [expertIntro, ...supportedFacts, disclaimer].filter(Boolean).join(' ').trim()
}

export function validateGroundedAnswer(
  answer: string,
  entries: EvidenceEntry[],
  disclaimer: string,
): { valid: boolean; reasons: string[] } {
  const reasons: string[] = []
  if (!answer.includes(disclaimer)) reasons.push('Required disclaimer is missing.')

  const evidence = entries.flatMap(facts).join(' ')
  const supportedValues = new Set(exactValues(evidence))
  for (const value of exactValues(answer)) {
    if (!supportedValues.has(value)) reasons.push(`Unsupported exact value: ${value}`)
  }

  const validCitations = new Set(entries.map((_, index) => `KB-${index + 1}`))
  const citations = Array.from(answer.matchAll(/\[(KB-\d+)(?:,\s*KB-\d+)*\]/g)).map(match => match[1])
  if (!citations.length) reasons.push('No KB citations were found.')
  for (const citation of citations) {
    if (!validCitations.has(citation)) reasons.push(`Unknown citation: ${citation}`)
  }

  const factualSentences = answer
    .replace(disclaimer, '')
    .split(/(?<=[.!?])\s+/)
    .map(value => value.trim())
    .filter(Boolean)
  for (const factualSentence of factualSentences) {
    if (!/\[KB-\d+/.test(factualSentence)) reasons.push(`Uncited factual sentence: ${factualSentence}`)
  }

  const knownExperts = new Set(entries.map(entry => entry.sme_profiles?.full_name).filter(Boolean))
  for (const entry of entries) {
    const name = entry.sme_profiles?.full_name
    if (name && answer.includes(name) && !knownExperts.has(name)) reasons.push(`Unknown expert: ${name}`)
  }

  return { valid: reasons.length === 0, reasons }
}
