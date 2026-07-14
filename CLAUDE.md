# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Project Is

Project Thoth is a Next.js 16 + TypeScript + Tailwind CSS agentic web platform that:
1. Captures expert knowledge through structured LLM-driven interviews
2. Stores knowledge in a two-tier reviewed repository (SME approve → Admin publish)
3. Answers user questions via RAG, or routes to the right SME when confidence is too low

**Demo domain:** GIX (teachers/staff as SMEs, students as end users)
**Sponsor:** T-Mobile

---

## Commands

```bash
# Development
npm run dev          # start Next.js dev server (port 3000)
npm run build        # production build
npm run lint         # ESLint check

# Local judgment / scoring (requires running dev server or .env.local)
npm run judge               # full local eval suite
npm run judge:multi         # multi-turn scenarios only
npm run judge:routing       # routing scenarios only
npm run collect-traces      # collect all trace fixtures
npm run collect-traces:multi  # multi-turn traces only
npm run smoke:professor     # professor-persona end-to-end smoke test
npm run check:monolithic-synthesis  # regression test for monolithic transcript synthesis path

# Ad-hoc scripts (run via tsx)
npx tsx scripts/<script>.ts

# Contract checks — executable assertions that source still wires up the
# right functions/regexes. Run any before relying on a behavior you changed.
npx tsx scripts/check-query-answer-contracts.ts   # e.g. fast-answer grounding
# (see scripts/check-*.ts for the full set)
```

**Python evaluator** (separate framework, requires `cd evaluator`):
```bash
cd evaluator
pip install -r requirements.txt
# Run core 20-case suite against local server
API_BASE=http://localhost:3000/api/v1 python run_eval.py --setup-fixtures --preflight
# Full 60-case suite against deployed API
API_BASE=https://bonus-thoth-chick-fil-b-2.vercel.app/api/v1 python run_eval.py --all-suites
# Fast smoke test (no Gemini API key needed)
python run_eval.py --routing18 --skip-semantic
```

**DB migrations** live in `supabase/migrations/` — apply via Supabase dashboard or CLI. The former 001–013 chain has been consolidated into a single fresh-install `schema.sql` (final end-state DDL + taxonomy seed + flatten transform).

---

## My Role

I am **Anuj** — AI Agent lead. I own:
- `src/lib/claude.ts` — all LLM prompts and inference logic
- `src/lib/supabase.ts` — DB operations (I authored it; Iris also touches it)
- `src/app/api/sme/interview/route.ts` — interview orchestrator
- `src/app/api/kb/approve/route.ts` — two-tier approval + embedding generation
- `src/components/admin/AdminDashboard.tsx` — admin approval queue
- `src/types/index.ts` — shared TypeScript types
- The original Next.js scaffold

**Do not touch without coordination:**
- `src/components/user/` — Iris's territory
- `src/components/sme/` — Suzy's territory
- `src/data/seed_questions/` — Lewis's territory (load them, don't edit them)

---

## Stack

| Layer | Choice |
|---|---|
| Frontend | Next.js 16, TypeScript, Tailwind CSS |
| Backend | Next.js API Routes (co-located) |
| LLM | Two-tier: HAIKU (fast) + SONNET (quality); OpenRouter free chain as fallback |
| Embeddings | Pinned OpenAI `text-embedding-3-small` (1536 dim) via direct OpenAI or OpenRouter |
| Database | Supabase Postgres + pgvector |
| File storage | Supabase Storage |

---

## LLM Model Strategy

`src/lib/claude.ts` uses a two-tier model strategy:

- **HAIKU** (`HAIKU_MODEL` env, default `anthropic/claude-haiku-4.5`) — interview turns, query answers, routing (fast/cheap)
- **SONNET** (`SONNET_MODEL` env, default `anthropic/claude-sonnet-4.5`) — synthesis (transcript → KB entries, quality matters)

Fallback chain when preferred model unavailable:
1. `THOTH_PRODUCTION_MODEL` env (pins a single paid model, skips the retry chain entirely — use on demo day)
2. `RELIABLE_BACKUPS`: `openai/gpt-4o-mini` → `anthropic/claude-haiku-4.5`
3. Groq (`GROQ_API_KEY`): `llama-3.3-70b-versatile` → `llama-3.1-8b-instant` → `mixtral-8x7b-32768`
4. OpenRouter free chain: `google/gemma-4-31b-it:free` → … → `openai/gpt-oss-20b:free`

`INTERVIEW_MODEL` is a backwards-compat alias for `HAIKU_MODEL`.

---

## API Routes

### Legacy routes (original implementation)
| Route | Purpose |
|---|---|
| `POST /api/sme/onboard` | Profile extraction from raw input |
| `POST /api/sme/interview` | Interview start / message / synthesize |
| `POST /api/kb/approve` | Two-tier approval (SME → pending_review, Admin → approved + embed) |
| `POST /api/query` | End-user question endpoint |
| `POST /api/sme/auth`, `POST /api/admin/auth` | Role gate (see `lib/auth.ts`) |
| `POST /api/sme/upload`, `POST /api/sme/parse-resume` | Material upload + resume → profile |
| `POST /api/audio/transcribe` | Voice interview turns → text |
| `GET/POST /api/admin/queue` | Admin approval queue |
| `GET/POST /api/taxonomy`, `GET /api/taxonomy/tags` | Dynamic domain/topic taxonomy (see below) |

### v1 routes (benchmark/evaluator API — spec field names via `v1-mappers.ts`)
| Route | Purpose |
|---|---|
| `GET/POST /api/v1/smes` | SME CRUD |
| `GET/PUT /api/v1/smes/[sme_id]` | Single SME |
| `GET/POST /api/v1/smes/[sme_id]/interviews` | Interviews for SME |
| `POST /api/v1/smes/[sme_id]/knowledge/synthesize` | Synthesize KB entries from transcript |
| `GET/POST /api/v1/smes/[sme_id]/materials` | Uploaded materials |
| `GET/PUT /api/v1/interviews/[interview_id]` | Single interview |
| `POST /api/v1/interviews/[interview_id]/turns` | Add a turn to interview |
| `GET/POST /api/v1/knowledge` | KB entries list/create |
| `GET /api/v1/knowledge/[entry_id]` | Single KB entry |
| `POST /api/v1/knowledge/[entry_id]/approve` | SME approval |
| `POST /api/v1/knowledge/[entry_id]/admin-approve` | Admin publish + embed |
| `POST /api/v1/knowledge/[entry_id]/reject` | Reject entry |
| `POST /api/v1/query` | End-user query (main benchmark target) |
| `GET /api/v1/health` | Health check |
| `POST /api/v1/system/reset` | Reset session state (eval setup) |
| `POST /api/v1/system/purge` | Purge fixtures (eval teardown) |

**v1 field name mapping** (`src/lib/v1-mappers.ts`): v1 routes use spec names (`name`, `content`, `topic`, `sme_approved`) which map to DB names (`full_name`, `synthesized_answer`, `topic_tag`, `pending_review`). Never use spec names in DB calls.

---

## Taxonomy Subsystem

Domains and topics are **not** a hardcoded enum — they live in the DB and grow as SMEs are onboarded. Backing files: `lib/taxonomy-db.ts` (CRUD + canonicalization), `lib/taxonomy-types.ts` (`DomainEntry`/`TopicEntry`), `lib/tagged-topics.ts`, and migrations `004_seed_taxonomy` → `007_tagged_topics` (note `006_flatten_taxonomy` flattened an earlier hierarchy).

- Raw labels are normalized via `canonicalize()` (lowercase, non-word → `_`) before storage — always canonicalize before lookup/insert.
- The `domain` enum in `sme_profiles` is the seed set; `taxonomy-db` extends it dynamically. Don't reintroduce a hardcoded topic list.

---

## Query Pipeline

The `/api/v1/query` route processes user questions in this order:

1. **Guardrail check** — regex patterns for jailbreaks, PII requests, self-directed legal advice → short-circuit refusal
2. **Deterministic routing** (`query-routing.ts`) — pattern-match to SME, admin redirect, or out-of-scope without LLM call
3. **Facet extraction** (`query-facets.ts`) — detect topic categories from question text
4. **Hybrid search** (`query-hybrid-search.ts`) — vector similarity + keyword search via `match_kb_entries` RPC
5. **Result ranking** (`query-retrieval.ts`) — re-rank, apply confidence threshold, decide answer vs route vs fallback
6. **LLM synthesis** — generate answer from top KB entries using HAIKU_MODEL
7. **Multi-turn context** — last `MAX_TURNS_VERBATIM` (10) turns replayed to LLM as conversation history

`CONFIDENCE_THRESHOLD` (env, default `0.75`) controls the answer vs route vs "I don't know" decision.

---

## Database Schema (Source of Truth)

### Critical naming rules
- Primary keys are `<table>_id` — never plain `id`
- Use **exact** field names below — no aliases, no renames

### `sme_profiles`
```
sme_id, full_name, email, title, domain, topics (jsonb),
exclusions (jsonb), routing_preferences (jsonb), availability,
profile_source_input, created_at, last_reviewed_at, next_review_due
```
- `domain` values: `academics | career_services | facilities | prototyping_lab | admissions | it_purchasing | student_wellbeing | other`

### `knowledge_entries`
```
entry_id, sme_id, topic_tag, question_framing, synthesized_answer,
supporting_doc_ids (jsonb), exposable_to_users (bool), raw_transcript_id,
embedding (vector), status, approved_by_sme_id, approved_at,
next_review_due, created_at
```
- `status` values: `draft | pending_review | approved | rejected | stale`
- `topic_tag` is `string[]` (primary topic at index 0)
- Embeddings are generated at **admin publish time only** (not SME approval)

### `raw_transcripts`
```
transcript_id, sme_id, session_id, messages (jsonb),
uploaded_doc_ids (jsonb), synthesized_entry_ids (jsonb), created_at
```
- **NEVER** expose raw_transcripts to end users — architectural rule

### `interview_sessions`
```
session_id, sme_id, stage, message_history (jsonb),
draft_profile (jsonb), draft_entries (jsonb), created_at, updated_at
```
- `stage` values: `input_received | extracting | profile_review | boundaries_routing | interview_active | synthesis_review | completed`

---

## LLM Rules (Non-Negotiable)

1. **All LLM calls go through `callLLM()` in `lib/claude.ts`** — never call OpenRouter directly from a route
2. **All JSON parsing must be wrapped in try/catch** — free models regularly return malformed JSON
3. **Prompts live in `lib/claude.ts` as exported constants** — versioned in Git
4. **Confidence threshold lives in env** — `parseFloat(process.env.CONFIDENCE_THRESHOLD ?? '0.75')` — never hardcode `0.75`
5. **Seed questions load from YAML at runtime** — never hardcode interview questions

---

## Approval Flow

```
SME approves draft entry
  → status: draft → pending_review
  → approved_by_sme_id = sme_id

Admin publishes from queue
  → status: pending_review → approved
  → approved_at = now()
  → embedding generated HERE (not before)
  → next_review_due = +6 months
```

---

## Embedding Notes

- Model: `text-embedding-3-small` → **1536 dimensions**
- The `match_kb_entries` Postgres function must use `vector(1536)` to match
- Do not mix embedding models in one pgvector index. HuggingFace MiniLM is not an automatic fallback because its vectors are incompatible with OpenAI vectors.
- Embeddings are built from `question_framing + synthesized_answer` concatenated

### Trust Remediation Contract

- Query behavior is strict closed-book. Approved KB evidence is the only source
  of factual answers; unsupported requests clarify, route, or refuse.
- `CONFIDENCE_THRESHOLD` is authoritative. Do not add hidden lower thresholds or
  benchmark-specific recall exceptions.
- Synthesis must pass source-anchor validation, retry once, then use conservative
  extractive fallback if necessary. Extractive fallback drafts remain route-only
  until a human explicitly approves exposure.
- Multi-expert evidence must be classified as single-source, corroborating,
  complementary, or conflicting. Unresolved conflicts route and are recorded in
  `admin_queue` with `signal_type = knowledge_conflict`.
- The evaluator must exclude non-applicable observations rather than assigning
  automatic perfect scores. Use seeded randomized domains to test generalization.

---

## Supporting Lib Modules

Beyond the query pipeline files, these modules are frequently touched:

- `lib/query-answer.ts` — LLM answer generation from ranked KB hits; owns `AnswerMode` / `Sensitivity` types
- `lib/kb-metadata.ts` — `buildKnowledgeMetadata()` constructs `KnowledgeRetrievalMetadata` attached to query responses; `StructuredContent` type lives here
- `lib/synthesis-consolidation.ts` — deduplicates / merges draft synthesis entries before they're saved; call before inserting entries from a monolithic transcript
- `lib/profile-prompts/` — domain-specific system prompts for SME onboarding (`general.ts`, `legal.ts`); `index.ts` routes by domain
- `lib/query/general.ts` — shared query-construction helpers used by both the legacy `/api/query` and v1 routes
- `src/scripts/` — ad-hoc dev/test scripts (interview smoke tests, benchmark API tests); separate from root `scripts/` which is the eval suite

---

## Supabase Gotcha: `parsePgTextArray`

Postgres `TEXT[]` returned from RPC calls (like `match_kb_entries`) arrives as a raw string literal `"{tag_a,tag_b}"` — not a JS array. Regular `SELECT` queries auto-parse; RPC results do not. Always pass RPC array results through `parsePgTextArray()` from `lib/supabase.ts` before using them.

---

## Common AI Assistant Mistakes to Reject

| Wrong | Correct |
|---|---|
| `id` | `sme_id`, `entry_id`, `session_id` |
| `name` | `full_name` |
| `role` | `title` |
| `topics_owned` | `topics` |
| `content` | `synthesized_answer` |
| `title` (on KB entry) | `topic_tag` |
| `pending_admin` | `pending_review` |
| `status: 'archived'` | `status: 'stale'` |
| Hardcoded `0.75` | `process.env.CONFIDENCE_THRESHOLD` |
| Direct OpenRouter fetch | `callLLM()` wrapper |
| Embedding at SME approve | Embedding at admin publish |
| v1 spec field names in DB calls | DB field names (`full_name`, `synthesized_answer`, etc.) |

---

## Environment Variables

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
OPENROUTER_API_KEY=
OPENAI_API_KEY=               # for embeddings (preferred)
GROQ_API_KEY=                 # Groq fallback for LLM calls
LLM_PROVIDER=openrouter
CONFIDENCE_THRESHOLD=0.75
HAIKU_MODEL=                  # default: anthropic/claude-haiku-4.5
SONNET_MODEL=                 # default: anthropic/claude-sonnet-4.5
THOTH_PRODUCTION_MODEL=       # pin a single paid model (demo day use)
GEMINI_API_KEY=               # evaluator semantic judge only
```

Never commit `.env.local` — it is gitignored.

---

## Git Workflow

```bash
# Daily start
git checkout main && git pull origin main
git checkout anuj-dev && git merge main

# Commit
git add .
git commit -m "Add gap detection probe to interview prompt"
git push origin anuj-dev
```

Merge to `main` via PR at least once a week. Always request one teammate review.
