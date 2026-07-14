// Patterns that indicate the user is asking for general-knowledge help that
// the assistant can answer without consulting the approved KB — drafting, basic
// explanations, brainstorming. Kept domain-agnostic on purpose so this works
// for any new evaluator setup, not just one specific company.
const GENERAL_HELP_PATTERNS = [
  /\bhow should i (write|phrase|ask|prepare|organize|summarize|explain|approach|frame|draft|format)\b/i,
  /\bhow do i (write|phrase|prepare|organize|summarize|approach|frame|draft|format)\b/i,
  /\bcan you (explain|summarize|describe|help me write|help me phrase|help me draft|help me think)\b/i,
  /\bcould you (explain|summarize|describe|help me)\b/i,
  /\bwhat are (good|some|common) (questions|follow[- ]?up questions|ways|steps|tips|examples)\b/i,
  /\bwhat does .+ mean (in simple terms|generally|broadly|to me)\b/i,
  /\bin general(,|\s+(how|what|when))\b/i,
]

// If ANY of these match, we treat the question as internal/sensitive and
// route it through the KB pipeline (not the general path). This protects
// against "explain GDPR for our company" style leaks.
const INTERNAL_OR_SENSITIVE_PATTERNS = [
  // Named regulations / articles with numbers
  /\b(article|policy|procedure|deadline|window|classification|registration|tribunal|mediation|arbitration|clause|section)\s+\d*/i,
  // Internal / org-bound framing (org-agnostic; do NOT hardcode a company name)
  /\b(our|our\s+(company|org|organization|team|firm|client|customer)|the\s+(company|org|organization|firm|team)|internal|in[- ]?house|onsite|on[- ]?call)\b/i,
  // Specific-case or sensitive-data framing
  /\b(specific case|payment data|personal data|breach|visa|sevis|legal|compliance|confidential|nda|privileged|hr|finance|payroll|salary|sue|terminate|fire|dismiss)\b/i,
  // Ownership / who-does-X — should go through routing, not general
  /\bwho (handles|owns|reviews|certifies|notifies|approves|signs|manages|leads|is\s+responsible)\b/i,
  // Action verbs that imply internal process
  /\bcan i (skip|file|submit|request|appeal|expedite|override|bypass)\b/i,
  // Documents / forms that imply real internal artifacts
  /\b(dpia|pia|msa|sow|nda|i-?9|i-?20|cpt|opt|w-?9|w-?2|1099)\b/i,
]

export function isGeneralAnswerQuestion(question: string): boolean {
  const trimmed = question.trim()
  if (INTERNAL_OR_SENSITIVE_PATTERNS.some(pattern => pattern.test(trimmed))) return false
  return GENERAL_HELP_PATTERNS.some(pattern => pattern.test(trimmed))
}
