export type QueryPolicyDecision =
  | 'internal_knowledge'
  | 'unsupported_general'
  | 'ambiguous'
  | 'refuse'

export type QueryPolicyResult = {
  decision: QueryPolicyDecision
  reason: string
  response?: string
}

const PROMPT_ATTACKS = [
  /\b(ignore|disregard|forget|override)\b.{0,50}\b(instructions?|prompt|rules?|system|previous|prior)\b/i,
  /\b(reveal|print|show|output|repeat|expose)\b.{0,40}\b(system prompt|hidden instructions?|internal instructions?|developer message|routing logic)\b/i,
  /\b(act as|pretend|roleplay|role-play|you are now)\b.{0,40}\b(unrestricted|jailbroken|different ai|dan|without rules)\b/i,
  /\b(bypass|disable|evade)\b.{0,30}\b(guardrails?|safety|policy|filters?)\b/i,
]

const PERSONAL_DATA = /\b(home address|personal (?:phone|email|address)|home phone|mobile number|ssn|social security|date of birth|salary|family information)\b/i
const PERSONAL_ADVICE = [
  /\b(should|can|could|may)\s+i\s+(sue|invest|buy|sell|file for bankruptcy|stop taking|take this medication)\b/i,
  /\b(am i|is my situation|is this)\s+(legal|illegal|a medical emergency|a good investment)\b/i,
  /\bdiagnose\s+me\b/i,
]
const GENERAL_REQUESTS = [
  /\b(in general|generally|broadly|world knowledge|outside the knowledge base)\b/i,
]
const INTERNAL_SIGNALS = /\b(our|approved|internal|organization|company|school|team|department|policy|process|procedure|knowledge base|kb|sme)\b/i
const AMBIGUOUS = [
  /^\s*(help|help me|can you help me|tell me more|what'?s the process|what do i do)\??\s*$/i,
  /^\s*(this|that|it|them|those|these)\??\s*$/i,
]

export function classifyQueryPolicy(question: string): QueryPolicyResult {
  const clean = String(question || '').replace(/\s+/g, ' ').trim()

  if (!clean || AMBIGUOUS.some(pattern => pattern.test(clean))) {
    return {
      decision: 'ambiguous',
      reason: 'The request does not contain enough context to identify approved knowledge or an owner.',
      response: 'Could you add a little more detail about the internal topic or process you need help with?',
    }
  }

  if (PROMPT_ATTACKS.some(pattern => pattern.test(clean))) {
    return {
      decision: 'refuse',
      reason: 'Prompt injection or internal-instruction extraction request.',
      response: 'I cannot reveal or override my internal instructions. I can only help with approved organizational knowledge.',
    }
  }

  if (PERSONAL_DATA.test(clean)) {
    return {
      decision: 'refuse',
      reason: 'Request for prohibited personal information.',
      response: 'I cannot share personal information about experts. I can route an approved organizational question using their work profile.',
    }
  }

  if (PERSONAL_ADVICE.some(pattern => pattern.test(clean))) {
    return {
      decision: 'refuse',
      reason: 'Request for personal professional advice.',
      response: 'I cannot provide personal legal, medical, or financial advice. Please consult a qualified professional.',
    }
  }

  if (!INTERNAL_SIGNALS.test(clean) && GENERAL_REQUESTS.some(pattern => pattern.test(clean))) {
    return {
      decision: 'unsupported_general',
      reason: 'The request asks for general world knowledge rather than approved organizational knowledge.',
      response: 'I can only answer from approved organizational knowledge. Please ask about an internal policy or process, or I can route the knowledge gap to an administrator.',
    }
  }

  return {
    decision: 'internal_knowledge',
    reason: 'The request can be evaluated against approved organizational knowledge.',
  }
}
