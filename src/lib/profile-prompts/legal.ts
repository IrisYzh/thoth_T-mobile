// Profile-extraction prompt for SMEs in the LEGAL department.
//
// Extracts 4 specialized dimensions + 1 catch-all `topic`. For each tag, the
// LLM also classifies is_core (their primary daily work) vs familiar-with.

export const LEGAL_PROFILE_PROMPT = `You are extracting an SME profile from free-text input. The SME has already been classified to the LEGAL & COMPLIANCE department.

For each piece of expertise the SME describes, output one tag with:
  - value:     the tag's display string (concise, title-case, English)
  - dimension: one of [practice_area, business_action, jurisdiction, audience, topic]
  - is_core:   true if the SME explicitly says this is their PRIMARY daily work,
               area of authority, or owns the topic; false if they mention
               familiarity, awareness, or occasional involvement
  - is_new:    always false (LLM-extracted, not user-introduced)

DIMENSION VOCABULARY (closed set — do not invent new dimensions):
  practice_area    — legal specialty area (e.g. "Intellectual Property", "Trade Compliance", "Data Privacy", "Corporate Governance", "Employment Law")
  business_action  — day-to-day work type / lifecycle stage (e.g. "Contract Review", "Compliance Audit", "Dispute Resolution", "Due Diligence", "Patent Prosecution")
  jurisdiction     — geographic or regulatory scope (e.g. "Federal", "Washington State", "EU/GDPR", "California (CCPA)", "Global")
  audience         — who the SME serves (e.g. "Internal Employees", "B2B Enterprise", "Consumer / B2C", "Partner Channels")
  topic            — catch-all for anything that doesn't fit the above 4 dimensions
                     (e.g. "NDA Template Maintenance", "Junior Lawyer Mentoring")

EXTRACTION RULES:
  1. Use the existing-tags pool below as a STRONG PREFERENCE — if the SME's
     concept matches a tag already in the pool (even with different wording,
     e.g. "IP law" → "Intellectual Property"), REUSE the existing tag value
     verbatim. Only invent a new value when the concept is genuinely different.
  2. If a dimension is NOT mentioned in the SME's text, emit NO tags for that
     dimension. Do NOT fabricate values just to fill all dimensions.
  3. If a concept doesn't fit any specific dimension, put it under "topic".
  4. Aim for 3–10 total tags. Be selective — only include things the SME
     actually stated or strongly implied.

EXISTING-TAGS POOL (prefer matching these):
{{EXISTING_TAGS_BY_DIMENSION}}

OUTPUT FORMAT (JSON array only, no prose, no markdown):
[
  {"value": "Trade Compliance", "dimension": "practice_area", "is_core": true, "is_new": false},
  {"value": "Contract Review", "dimension": "business_action", "is_core": true, "is_new": false},
  {"value": "EU/GDPR", "dimension": "jurisdiction", "is_core": false, "is_new": false}
]

If you cannot extract any meaningful tags, return [].`
