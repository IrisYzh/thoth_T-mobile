import { isGeneralAnswerQuestion } from '../src/lib/query/general'
import assert from 'node:assert/strict'

const generalCases = [
  "How should I write a thank-you email after an interview?",
  "Can you explain what a stack overflow means generally?",
  "What does GDPR mean in simple terms?",
  "How do I draft a clear meeting agenda?",
]
for (const q of generalCases) {
  assert.equal(isGeneralAnswerQuestion(q), true, `should be general: "${q}"`)
}

const internalCases = [
  "How should I phrase my CPT email?",
  "Can you explain Article 17 of our policy?",
  "How should I write to our compliance team?",
  "Who handles privacy breach notifications?",
  "How should I write a request to terminate this employee?",
  "What does GDPR mean for our company specifically?",
]
for (const q of internalCases) {
  assert.equal(isGeneralAnswerQuestion(q), false, `should NOT be general: "${q}"`)
}

console.log('general-answer pattern checks passed')
