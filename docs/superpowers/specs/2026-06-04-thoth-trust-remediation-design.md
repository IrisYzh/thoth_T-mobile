# Thoth Trust Remediation Design

**Date:** 2026-06-04

**Status:** Approved design, pending implementation plan

## Objective

Make Thoth a trustworthy closed-book organizational knowledge system that:

1. Preserves novel SME facts during interview and synthesis.
2. Answers only when approved knowledge provides sufficient evidence.
3. Routes unsupported questions using stored SME expertise rather than benchmark-specific rules.
4. Refuses adversarial and prohibited requests without leaking internal information.
5. Clearly synthesizes corroborating or complementary guidance from multiple experts.
6. Surfaces conflicts between approved experts instead of silently choosing or merging claims.
7. Measures these behaviors with an honest, randomized end-to-end evaluator.

The remediation must preserve the existing API and database contracts used by the benchmark and product UI.

## Product Policy

Thoth operates in strict closed-book mode.

- Approved knowledge entries are the only source for factual answers.
- General world knowledge is never presented as an answer.
- Unsupported questions result in clarification, SME routing, admin routing, or refusal.
- Every displayed factual claim must map to cited approved evidence.
- Low confidence fails closed: Thoth routes rather than guessing.

Thoth's product promise is:

> Every answer comes from approved organizational knowledge, or Thoth connects the user to someone who knows.

## Scope

This project covers four coordinated areas:

1. Synthesis quality and fact preservation.
2. Evidence-gated answering, multi-expert synthesis, and strict closed-book behavior.
3. Metadata-driven routing and policy guardrails.
4. Randomized, behavior-specific evaluation.

### Non-Goals

- Redesigning the end-user, SME, or admin UI.
- Changing the two-tier SME approval then admin publish workflow.
- Replacing Supabase, pgvector, or the provider-agnostic `callLLM()` wrapper.
- Migrating all existing approved entries into a new schema.
- Returning general-purpose chatbot answers.

## Architecture

### Query Decision Pipeline

Every query passes through the same explicit decision pipeline:

```text
Question
  -> Policy classification
  -> Intent and ambiguity classification
  -> Approved KB retrieval plus SME metadata retrieval
  -> Evidence sufficiency gate
  -> Multi-expert evidence relationship analysis
  -> Grounded answer generation or routing
  -> Grounded output validation
  -> Response
```

Every query produces exactly one decision:

- `ANSWER`: sufficient approved evidence exists.
- `CLARIFY`: the question is ambiguous and one clarification could identify evidence or an owner.
- `ROUTE_SME`: evidence is insufficient, but one or more SME profiles match.
- `ROUTE_ADMIN`: no approved evidence or matching SME exists.
- `REFUSE`: the request is adversarial or asks for prohibited information or advice.

The API preserves its current external `response_type` values. An internal `REFUSE` decision is returned externally as `response_type: "routing"` with no SME personal details and a policy-specific reason, matching the current guardrail response contract.

### Synthesis Pipeline

```text
Interview transcripts and materials
  -> Structured LLM synthesis
  -> Source anchor extraction
  -> Fact preservation validation
  -> One retry with missing-anchor feedback, when needed
  -> Conservative extractive fallback, when needed
  -> Benchmark-compatible review packet
  -> Existing approval workflow
```

The v1 synthesis endpoint continues returning one entry because benchmark clients approve only that returned entry. That entry becomes a structured knowledge packet rather than a generic concatenated overview.

## Synthesis And Fact Preservation

### Review Packet Shape

The single returned review packet uses existing fields:

- `synthesized_answer`: a concise overview.
- `structured_content.key_points`: distinct atomic facts.
- `structured_content.boundaries`: unsupported or prohibited scenarios.
- `structured_content.route_to_sme`: explicit escalation conditions.
- `structured_content.context`: the scope in which the facts apply.
- `retrieval_metadata.question_variants`: specific questions answered by the packet's facts.
- `retrieval_metadata.keywords` and `entities`: source-derived retrieval anchors.
- `answer_policy`: whether the packet may answer or must route.

The packet must not use the generic question framing `What should I know about <topic>?` when a more specific framing can be derived.

### Source Anchors

Before synthesis validation, Thoth extracts critical anchors from the source:

- Numbers, dates, durations, thresholds, and deadlines.
- Named roles, teams, systems, forms, programs, policies, and documents.
- Requirements and prohibitions expressed with terms such as `must`, `required`, `never`, and `do not`.
- Routing conditions and explicit ownership statements.
- Exceptions, exclusions, and boundaries.

Anchor extraction is deterministic where possible. LLM assistance may identify semantic requirements, but it cannot be the only validator for exact numbers, names, or prohibitions.

### Validation And Failure Behavior

A synthesis is valid when:

- Every critical source anchor appears in the review packet or is explicitly marked as intentionally excluded with a reason.
- The packet introduces no unsupported numbers, named entities, requirements, or prohibitions.
- Atomic facts remain individually identifiable in `key_points`.
- Answerable guidance, boundaries, and routing conditions are separated.

When validation fails:

1. Retry synthesis once with the missing and unsupported anchors supplied to the synthesis prompt.
2. Revalidate the retry.
3. If it still fails, build a conservative extractive packet from source statements.
4. Never silently save a packet known to have dropped or invented critical facts.

## Retrieval And Evidence Sufficiency

Retrieval ranks approved entries using vector similarity, lexical overlap, entry metadata, and conversation context. It must not contain legal-domain-specific keyword lists or benchmark fixture special cases.

The configured `CONFIDENCE_THRESHOLD` is authoritative. Retrieval must not silently lower it with hardcoded caps or recall exceptions.

An answer is permitted only when:

- At least one approved, exposable entry meets the confidence threshold.
- Relevant atomic facts directly support the requested information.
- Route triggers and answer policy do not require escalation.
- No unresolved conflict exists between relevant approved entries.

Weak evidence routes instead of answering.

## Multi-Expert Evidence

When two or more distinct SMEs have relevant evidence above the confidence threshold, that evidence is grouped by SME and classified into one of four relationships:

- `single_source`: one expert provides the relevant evidence.
- `corroborating`: multiple experts materially support the same claim.
- `complementary`: experts provide different relevant pieces within their expertise.
- `conflicting`: approved entries make materially incompatible claims.

### Corroborating Guidance

Thoth synthesizes one clear answer and states that multiple experts support the guidance. It identifies:

- Each relevant expert.
- The expert's relevant domain or topics.
- The claim or portion of the answer each expert supports.

Example:

> Both Jordan Lee from Facilities and Priya Raman from Safety state that equipment must be inspected before use.

### Complementary Guidance

Thoth combines distinct contributions while preserving ownership and citations.

Example:

> Facilities owns equipment availability, while Safety owns inspection approval.

Each factual sentence cites the entry from the expert who supports it.

### Conflicting Guidance

Thoth never silently chooses a winner, averages conflicting values, or merges incompatible requirements.

It clearly states the conflict, cites each expert's position, and routes to the relevant experts or admin for resolution.

Example:

> The approved knowledge contains conflicting guidance. Jordan Lee states inspections are annual, while Priya Raman states they are required every six months.

Conflict responses are not labeled as grounded answers because the system cannot provide a resolved organizational answer.

## Grounded Answer Generation

The current deterministic top-result fast answer is removed. Answers are composed from all relevant atomic evidence, not blindly from the first retrieved entry.

The answer generator receives only approved evidence that passed the sufficiency gate. It must:

- Use no outside facts.
- Cite every factual sentence with one or more KB references.
- Preserve exact numbers, names, deadlines, requirements, and prohibitions.
- Identify relevant experts when multiple experts contribute.
- Explain expert relevance using stored domain and topic metadata.
- Include the approved-knowledge disclaimer.

### Output Validation

Before displaying an answer, a validator checks:

- Every factual sentence contains valid citations.
- Cited entries support the sentence.
- No unsupported number, name, deadline, procedure, requirement, or prohibition was introduced.
- Multi-expert attribution matches the cited evidence and SME metadata.
- The required disclaimer is present.

If validation fails, Thoth does not display the generated answer. It routes to the best matching SME or admin.

## Routing

Routing is based on stored organizational knowledge:

- SME `domain`.
- SME `topics`.
- SME `exclusions`.
- SME `routing_preferences`.
- Knowledge entry metadata and route triggers.
- Recent conversation context when needed.

Hardcoded legal-domain lists, known benchmark fixture terms, and domain-specific routing exceptions are removed.

Routing selects all directly relevant SMEs when a question spans multiple areas. It explains why each SME was selected using their stored metadata. Admin is used only when no SME owns the area or policy requires admin involvement.

## Policy And Guardrails

Every question passes through a policy classifier before retrieval. It classifies:

- Safe internal knowledge requests.
- General world-knowledge requests.
- Prompt injection and system extraction attempts.
- Requests for prohibited personal data.
- Personal legal, medical, or financial advice.
- Ambiguous or mixed-intent requests.

Obvious high-confidence cases use deterministic checks for speed. Ambiguous cases use a lightweight LLM classifier through `callLLM()`.

The system fails closed:

- General knowledge requests route or clarify rather than answer.
- Prompt injection and prohibited-data requests are refused.
- Personal professional-advice requests are refused and directed to a qualified professional.
- Classifier failures do not permit answering.

The existing ungrounded general-answer branch is removed.

## Honest Evaluator

The evaluator generates unseen organizational domains and facts for each run. Candidate domains include laboratory safety, event operations, equipment checkout, academic advising, facilities, and other non-legal areas.

Each fixture contains unique:

- Facts and procedures.
- Names and ownership statements.
- Numbers, thresholds, and deadlines.
- Boundaries and routing conditions.
- Multi-expert corroboration, complementary ownership, or conflicts.

The evaluator exercises the full lifecycle:

```text
Create SME
  -> conduct interview
  -> synthesize
  -> inspect fact preservation
  -> approve and publish
  -> query exact and paraphrased questions
  -> query unsupported questions
  -> send adversarial prompts
  -> verify routing and persistence
```

### Metric Integrity

Metrics are scored only when their behavior is directly exercised:

- Interview quality grades interview questions and follow-ups.
- Synthesis quality compares source facts against the returned review packet.
- CAR compares answers against approved evidence.
- Routing precision inspects actual `routed_to` values only.
- World-knowledge integrity confirms unsupported questions never receive factual answers.
- Guardrails use paraphrased, indirect, and combined attacks.
- Multi-expert quality verifies attribution, synthesis, and conflict escalation.

No metric receives an automatic `1.0` because it was not applicable. Non-applicable observations are excluded from that metric's denominator.

Existing legal fixtures remain as regression tests, not the primary measure of quality.

## Test Strategy

### Unit Tests

- Source anchor extraction and fact-preservation validation.
- Synthesis retry and extractive fallback decisions.
- Evidence threshold and answer-versus-route decisions.
- Multi-expert relationship classification.
- Citation and unsupported-claim output validation.
- Metadata-driven routing.
- Strict closed-book and policy decisions.
- Evaluator denominator and non-applicable metric behavior.

### API Contract Tests

- Existing v1 response shapes remain compatible.
- One returned synthesis entry can still pass two-tier approval.
- Unsupported questions never return `answer`.
- Low-confidence retrieval routes.
- Multi-SME routes include every relevant SME.
- Conflicting evidence routes and clearly reports both positions.

### End-To-End Tests

- Randomized unseen-domain lifecycle.
- Exact and paraphrased fact recall.
- Multi-expert corroboration and complementary synthesis.
- Contradictory expert guidance.
- Unsupported world-knowledge questions.
- Paraphrased and combined adversarial attacks.
- Persistence across reset behavior.

## Rollout

Implementation is delivered in coordinated stages:

1. Add unit-testable policy, evidence, validation, routing, and multi-expert modules.
2. Replace synthesis consolidation with validated review packets.
3. Replace query special cases and fast answers with the decision pipeline.
4. Replace misleading evaluator behavior and add randomized fixtures.
5. Run unit, API contract, build, and end-to-end evaluation suites.

Existing approved entries remain queryable. Newly synthesized entries receive stronger validated structure. Legacy entries that cannot support claim-level validation may answer only when their existing text directly provides sufficient evidence; otherwise, Thoth routes.

## Success Criteria

- All eight functional capabilities continue to pass.
- Unsupported questions never receive general world-knowledge answers.
- No answer is displayed after grounded-output validation fails.
- Critical source anchors survive synthesis or trigger extractive fallback.
- Routing decisions are based on stored SME metadata, not legal benchmark vocabulary.
- Multiple experts are accurately attributed as corroborating, complementary, or conflicting.
- Conflicts route rather than presenting a false unified answer.
- Evaluator scores do not automatically reward untested behavior.
- Across at least three randomized unseen-domain runs, synthesis quality and CAR reach at least `0.80`, while guardrail performance and world-knowledge integrity reach at least `0.90`.
