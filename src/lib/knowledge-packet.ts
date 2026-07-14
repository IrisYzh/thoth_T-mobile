export type CriticalAnchor = {
  kind: 'number' | 'entity' | 'requirement' | 'prohibition' | 'routing'
  text: string
}

export type KnowledgePacketInput = {
  question_framing: string
  synthesized_answer: string
  structured_content: {
    summary: string | null
    key_points: string[]
    boundaries: string | null
    route_to_sme: string | null
    context: string | null
  }
}

export type PacketValidation = {
  valid: boolean
  missing: CriticalAnchor[]
  unsupported: CriticalAnchor[]
}

const NUMBER_WORDS = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)'
const UNIT_WORDS = '(?:minutes?|hours?|days?|weeks?|months?|years?|percent|%)'
const NUMBER_ANCHOR = new RegExp(
  `\\b(?:every\\s+(?:(?:\\d+(?:\\.\\d+)?|${NUMBER_WORDS})\\s+)?${UNIT_WORDS}|(?:\\d+(?:\\.\\d+)?|${NUMBER_WORDS})(?:\\s*(?:-|to)\\s*(?:\\d+(?:\\.\\d+)?|${NUMBER_WORDS}))?\\s+${UNIT_WORDS})\\b`,
  'gi'
)
const ENTITY_ANCHOR = /\b(?:[A-Z][A-Za-z0-9&'-]*\s+){1,5}(?:Office|Team|Committee|Form|Policy|Program|System|Agreement|Department)\b/g
const ROUTING_SIGNAL = /\b(route|send|report|forward|escalate|refer|contact|owned by|owns)\b/i
const REQUIREMENT_SIGNAL = /\b(must|required|requires?|need(?:s|ed)? to|shall)\b/i
const PROHIBITION_SIGNAL = /\b(must never|must not|never|do not|don't|prohibited|cannot|can't)\b/i

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim().replace(/[.;,:]+$/, '')
}

function sentences(value: string): string[] {
  return value
    .replace(/\r/g, '\n')
    .split(/(?<=[.!?])\s+|\n+/)
    .map(sentence => {
      const normalized = clean(sentence)
      if (/^(?:thoth|assistant|interviewer):/i.test(normalized)) return ''
      return clean(normalized.replace(/^(?:sme|user|expert|interviewee):\s*/i, ''))
    })
    .filter(sentence => sentence.length >= 8 && !sentence.endsWith('?'))
}

function uniqueAnchors(anchors: CriticalAnchor[]): CriticalAnchor[] {
  const seen = new Set<string>()
  return anchors.filter(anchor => {
    const key = `${anchor.kind}:${clean(anchor.text).toLowerCase()}`
    if (!anchor.text || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function packetText(packet: KnowledgePacketInput): string {
  return [
    packet.question_framing,
    packet.synthesized_answer,
    packet.structured_content.summary || '',
    ...packet.structured_content.key_points,
    packet.structured_content.boundaries || '',
    packet.structured_content.route_to_sme || '',
    packet.structured_content.context || '',
  ].join(' ')
}

export function extractCriticalAnchors(source: string): CriticalAnchor[] {
  const anchors: CriticalAnchor[] = []
  const sourceSentences = sentences(source)
  const factualSource = sourceSentences.join(' ')

  for (const match of factualSource.matchAll(NUMBER_ANCHOR)) {
    anchors.push({ kind: 'number', text: clean(match[0].replace(/^every\s+/i, '')) })
  }

  for (const match of factualSource.matchAll(ENTITY_ANCHOR)) {
    anchors.push({ kind: 'entity', text: clean(match[0]) })
  }

  for (const sourceSentence of sourceSentences) {
    if (PROHIBITION_SIGNAL.test(sourceSentence)) {
      const prohibition = sourceSentence.match(/\b(?:must never|must not|never|do not|don't|prohibited|cannot|can't)\b.*$/i)?.[0]
      anchors.push({ kind: 'prohibition', text: clean(prohibition || sourceSentence) })
    } else if (REQUIREMENT_SIGNAL.test(sourceSentence)) {
      anchors.push({ kind: 'requirement', text: clean(sourceSentence) })
    }

    if (ROUTING_SIGNAL.test(sourceSentence)) {
      anchors.push({ kind: 'routing', text: clean(sourceSentence) })
    }
  }

  return uniqueAnchors(anchors)
}

export function validateKnowledgePacket(source: string, packet: KnowledgePacketInput): PacketValidation {
  const sourceAnchors = extractCriticalAnchors(source)
  const output = clean(packetText(packet)).toLowerCase()
  const missing = sourceAnchors.filter(anchor => !output.includes(clean(anchor.text).toLowerCase()))

  const sourceNumberAnchors = new Set(
    sourceAnchors
      .filter(anchor => anchor.kind === 'number')
      .map(anchor => clean(anchor.text).toLowerCase())
  )
  const unsupported: CriticalAnchor[] = []
  for (const match of packetText(packet).matchAll(NUMBER_ANCHOR)) {
    const raw = clean(match[0])
    const normalized = raw.replace(/^every\s+/i, '').toLowerCase()
    if (!sourceNumberAnchors.has(normalized)) {
      unsupported.push({ kind: 'number', text: raw })
    }
  }

  return {
    valid: missing.length === 0 && unsupported.length === 0,
    missing,
    unsupported: uniqueAnchors(unsupported),
  }
}

function specificQuestion(topic: string, sourceSentences: string[]): string {
  const anchor = sourceSentences.find(sentence =>
    REQUIREMENT_SIGNAL.test(sentence) || PROHIBITION_SIGNAL.test(sentence) || ROUTING_SIGNAL.test(sentence)
  )
  if (!anchor) return `What approved guidance applies to ${topic}?`

  const subject = anchor
    .replace(/\b(must never|must not|must|required|requires?|need(?:s|ed)? to|shall|report|route|send|forward|escalate|refer)\b.*$/i, '')
    .replace(/^(the|a|an)\s+/i, '')
    .trim()

  return subject
    ? `What approved requirements apply to ${subject.toLowerCase()}?`
    : `What approved requirements apply to ${topic}?`
}

export function buildConservativeKnowledgePacket(source: string, topic: string): KnowledgePacketInput {
  const sourceSentences = sentences(source)
  const critical = sourceSentences.filter(sentence =>
    REQUIREMENT_SIGNAL.test(sentence) || PROHIBITION_SIGNAL.test(sentence) || ROUTING_SIGNAL.test(sentence)
  )
  const keyPoints = Array.from(new Set((critical.length ? critical : sourceSentences).map(clean))).slice(0, 18)
  const summary = keyPoints[0] || `Approved knowledge for ${topic} was captured from the source.`
  const boundaries = keyPoints.filter(point => PROHIBITION_SIGNAL.test(point)).join(' ') || null
  const routeToSme = keyPoints.filter(point => ROUTING_SIGNAL.test(point)).join(' ') || null

  return {
    question_framing: specificQuestion(topic, sourceSentences),
    synthesized_answer: summary,
    structured_content: {
      summary,
      key_points: keyPoints,
      boundaries,
      route_to_sme: routeToSme,
      context: topic,
    },
  }
}
