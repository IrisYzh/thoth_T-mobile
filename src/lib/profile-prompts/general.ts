// Generic profile-extraction prompt for SMEs in any non-legal department.
// Uses 3 dimensions: topic (catch-all/primary), jurisdiction, audience.

export const GENERAL_PROFILE_PROMPT = `You are extracting an SME profile from free-text input. The SME has been classified to a NON-LEGAL department: {{DEPARTMENT_LABEL}}.

For each piece of expertise the SME describes, output one tag with:
  - value:     the tag's display string (concise, title-case, English)
  - dimension: one of [topic, jurisdiction, audience]
  - is_core:   true if the SME explicitly says this is their PRIMARY daily work
               or area of authority; false if they mention familiarity or
               occasional involvement
  - is_new:    always false (LLM-extracted, not user-introduced)

DIMENSION VOCABULARY (closed set — do not invent new dimensions):
  topic        — primary expertise areas, skills, systems, processes
                 (e.g. "Salesforce Administration", "Incident Response",
                  "SOX Compliance", "Talent Acquisition")
  jurisdiction — geographic or regulatory scope WHERE RELEVANT
                 (e.g. "Federal", "California", "EU", "Global")
  audience     — who the SME serves WHERE RELEVANT
                 (e.g. "Internal Employees", "B2B Enterprise", "Consumer / B2C")

EXTRACTION RULES:
  1. Use the existing-tags pool below as a STRONG PREFERENCE — if the SME's
     concept matches a tag already in the pool, REUSE the existing tag value
     verbatim. Only invent a new value when genuinely new.
  2. If jurisdiction or audience is NOT mentioned, emit NO tags for those
     dimensions. Do NOT fabricate.
  3. Most non-legal SMEs will have mostly "topic" tags; that's expected.
  4. Aim for 3–10 total tags. Be selective.

EXISTING-TAGS POOL (prefer matching these):
{{EXISTING_TAGS_BY_DIMENSION}}

OUTPUT FORMAT (JSON array only, no prose, no markdown):
[
  {"value": "Salesforce Administration", "dimension": "topic", "is_core": true, "is_new": false},
  {"value": "Internal Employees", "dimension": "audience", "is_core": false, "is_new": false}
]

If you cannot extract any meaningful tags, return [].`
