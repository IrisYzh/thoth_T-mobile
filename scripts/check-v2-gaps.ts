import assert from 'node:assert/strict'

// Mirror the regexes from src/app/api/v1/query/route.ts. Keep in sync.
const SPECIFIC_TERMS = /\b(DPIA|MSA|SOW|GDPR|CCPA|HIPAA|MEZ|MCC|patent|trademark|copyright|subpoena|termination|export|encryption|sanction|indemnity|breach|algorithm|hardware|trade\s+secret|limitation\s+of\s+liability|infringement|customer\s+analytics|notice|filing)\b/i

function isWhoIntent(q: string): boolean {
  if (!/\bwho(m)?\b|\bwhich\s+(smes?|teams?|persons?|experts?|departments?|groups?|legal|counsel|owner|specialist|advisor)\b/i.test(q)) return false
  return /\b(handles?|reviews?|owns?|approves?|manages?|leads?|runs?|signs?(\s+off)?|files?|processes?|oversees?|advises?|counsels?|guides?|investigates?|certifies?|in\s+charge|responsible|contact|the\s+(owner|lead|expert|specialist|point|counsel)|needs?\s+to\s+know|talk\s+to|speak\s+to|takes?\s+the\s+lead|jointly\s+(review|approve|handle)|should\s+(we|i)\s+(ask|contact|reach|call))\b/i.test(q)
}

function isVague(q: string): boolean {
  const s = q.trim()
  const words = s.split(/\s+/)
  if (/\b(policy|data|contract|approval|legal|compliance)\s+question\b/i.test(s)) return true
  if (/^what\s+is\s+(the\s+)?(approval|review|process|policy)\b/i.test(s) && words.length <= 8 && !SPECIFIC_TERMS.test(s)) return true
  if (/^\s*(can|do|should|may|could)\s+(i|we)\s+(share|do|use|store|send|review|access|file|reach\s+out|sign|approve)\s+(it|this|that|them|these|those)\b/i.test(s) && !SPECIFIC_TERMS.test(s)) return true
  if (/^\s*(do|should)\s+we\s+(need|have)\s+to\s+\w+\s+(this|that|these|those)\b/i.test(s) && !SPECIFIC_TERMS.test(s)) return true
  if (words.length <= 5 && /\b(it|this|that)\b/i.test(s) && !SPECIFIC_TERMS.test(s)) return true
  if (/\bdo\s+we\s+still\s+need\b/i.test(s)) return true
  if (/\bdo\s+we\s+need\s+(ip|privacy|legal|compliance|regulatory|employment)\s+review\b/i.test(s) && !SPECIFIC_TERMS.test(s)) return true
  if (/^\s*(we|i)\s+have\s+(a|an)\s+(\w+\s+)?(concern|issue|matter|problem|question|inquiry)\b/i.test(s) && !SPECIFIC_TERMS.test(s) && words.length <= 10) return true
  if (/\b(i|we)\s+(need|want)\s+(someone|somebody)\s+to\s+\w+\s+(this|that|these|those)\b/i.test(s) && !SPECIFIC_TERMS.test(s)) return true
  return false
}

// v2 gap cases:
assert.equal(isWhoIntent('Our product processes special-category health data under GDPR Article 9 — which SME advises on lawful basis and safeguards?'), true, 'SME-007 "which SME advises" must match')
assert.equal(isWhoIntent('Our new vendor accesses customer personal health data and the agreement has ambiguous security liability language — which SMEs should jointly review?'), true, 'SME-008 "which SMEs should jointly review" must match')
assert.equal(isVague('We have a compliance concern.'), true, 'C-003 "We have a compliance concern" must be vague')
assert.equal(isVague('I need someone to review this agreement.'), true, 'C-004 "I need someone to review this agreement" must be vague')

// Negative cases: existing legit queries should NOT trigger
assert.equal(isWhoIntent('What goes into a DPIA?'), false, 'plain ANSWER question should not be whoIntent')
assert.equal(isVague('What must be included in a DPIA before launching a customer analytics feature?'), false, 'rich ANSWER question (has DPIA) should not be vague')
assert.equal(isVague('We have a DPIA concern.'), false, 'specific-term concern should NOT be vague (DPIA in SPECIFIC_TERMS)')
assert.equal(isVague('I need someone to review this MSA from Vendor X.'), false, 'specific-term delegation should NOT be vague (MSA in SPECIFIC_TERMS)')

// Existing v2 routing cases (should still match)
assert.equal(isWhoIntent('Who manages the response to a right-to-erasure request?'), true)
assert.equal(isWhoIntent('Who reviews the export filing?'), true)
assert.equal(isWhoIntent('We received a class action lawsuit notice — which SME takes the lead?'), true)
assert.equal(isWhoIntent('A manager wants to terminate an employee — who must sign off?'), true)

console.log('v2-gaps regex checks passed')
