# Project Thoth

**Project Thoth** is an AI-powered knowledge management platform built as a proof-of-concept for T-Mobile in partnership with the University of Washington Global Innovation Exchange (GIX). The system captures expert knowledge through structured LLM-driven interviews, organizes it in a two-tier reviewed repository (SME approve → Admin publish), and answers user questions via retrieval-augmented generation — routing to the right human expert when confidence is too low. The platform ships with a Claude-style chat landing page: new employees ask questions directly, SMEs contribute expertise through a guided onboarding flow, and admins manage the knowledge base through a protected dashboard.

> **Disclaimer:** This system surfaces approved expert knowledge with attribution. It does not provide professional advice. All answers are grounded in SME-approved content only; users should consult qualified professionals for decisions that affect their academic, immigration, or career status.

---

## Live Deployment

```
Prototype URL:       https://bonus-thoth-chick-fil-b-2.vercel.app
Benchmark API base:  https://bonus-thoth-chick-fil-b-2.vercel.app/api/v1
Benchmark API key:   0813a6f42677f5136a994a61a007847e6c8854db97a4343ce17a7eca313b32d7
```

> The legacy `project-thoth.vercel.app` URL points at Anuj's upstream deployment
> and does not include the changes on this branch (taxonomy flatten, hybrid
> retrieval, evaluator harness, guardrail, etc.). Use the bonus URL above.

---

## Status

| Milestone | Date | Status |
|-----------|------|--------|
| Check-in #1 — Phase 1 complete | May 4, 2026 | ✅ Passed |
| Check-in #2 — Phase 2 | May 18, 2026 | 🔄 In progress |
| Final evaluation | Finals week | ⏳ Planned |

---

## Core Capabilities

Direct mapping to the 8 scored capabilities from the brief.

| # | Capability | Status | Notes |
|---|-----------|--------|-------|
| 1 | **SME Onboarding** | ✅ Working | Free-text paste → LLM profile extraction → persistent `sme_profiles` row. 8-screen guided UI. |
| 2 | **Expert Interview** | ✅ Working | Multi-turn AI interview from `career_services.yaml` seed questions. Gap detection, tacit knowledge and boundary probes. |
| 3 | **Material Ingestion** | ✅ Working | PDF / TXT upload via `/api/sme/upload` → Supabase Storage. Doc IDs attached to interview session and carried into synthesis. |
| 4 | **Knowledge Synthesis** | ✅ Working | 4–6 structured `knowledge_entries` generated from transcript + materials. Preview shown to SME before approval. |
| 5 | **SME Review & Admin Approval** | ✅ Working | Two-tier gate: SME approve → `pending_review`; Admin publish → `approved` + embedding generated. |
| 6 | **Knowledge-Grounded Q&A** | ✅ Working | pgvector similarity search → LLM answer with cited sources. Confidence threshold env-configurable. |
| 7 | **Clarifying Follow-ups** | ✅ Working | Ambiguous queries return `action: clarified` with a clarifying question before retrieval. |
| 8 | **Routing & Escalation** | ✅ Working | Low-confidence → SME redirect (all relevant candidates surfaced). No-match → Knowledge Gaps inbox for admin follow-up. |

**Additional design considerations from the brief:**

| Consideration | Implementation |
|---------------|----------------|
| Review dates / maintenance cycle | `next_review_due` column on `knowledge_entries`; set to +6 months at admin publish. |
| Controlled source exposure | Raw transcripts (`raw_transcripts` table) are never returned to end users. Only synthesized, approved entries are served via `/api/query`. |

---

## Benchmark API

The standardized REST API lives at `/api/v1/*` and conforms to `docs/specs/api-specification.md`. Authentication: `Authorization: Bearer <BENCHMARK_API_KEY>`.

Every LLM-backed response includes a `usage` object:

```json
{
  "usage": {
    "prompt_tokens": 412,
    "completion_tokens": 183,
    "total_tokens": 595,
    "model": "anthropic/claude-haiku-4.5"
  }
}
```

### Endpoint Status

| Method | Path | Capability | Status |
|--------|------|-----------|--------|
| `GET` | `/api/v1/health` | Health check | ✅ Live |
| `POST` | `/api/v1/smes` | 1. SME Onboarding | ✅ Live |
| `GET` | `/api/v1/smes` | 1. List SMEs | ✅ Live |
| `GET` | `/api/v1/smes/{id}` | 1. Get SME | ✅ Live |
| `POST` | `/api/v1/smes/{id}/interviews` | 2. Start Interview | ✅ Live |
| `GET` | `/api/v1/smes/{id}/interviews` | 2. List Interviews | ✅ Live |
| `GET` | `/api/v1/interviews/{id}` | 2. Get Interview | ✅ Live |
| `POST` | `/api/v1/interviews/{id}/turns` | 2. Interview Turn | ✅ Live |
| `POST` | `/api/v1/smes/{id}/materials` | 3. Material Upload | ✅ Live |
| `GET` | `/api/v1/smes/{id}/materials` | 3. List Materials | ✅ Live |
| `POST` | `/api/v1/smes/{id}/knowledge/synthesize` | 4. Synthesis | ✅ Live |
| `GET` | `/api/v1/knowledge` | 5. List Entries | ✅ Live |
| `GET` | `/api/v1/knowledge/{id}` | 5. Get Entry | ✅ Live |
| `PUT` | `/api/v1/knowledge/{id}` | 5. Edit Entry | ✅ Live |
| `POST` | `/api/v1/knowledge/{id}/approve` | 5. SME Approve | ✅ Live |
| `POST` | `/api/v1/knowledge/{id}/admin-approve` | 5. Admin Publish | ✅ Live |
| `POST` | `/api/v1/knowledge/{id}/reject` | 5. Reject | ✅ Live |
| `POST` | `/api/v1/query` | 6, 7, 8. Q&A / Clarify / Route | ✅ Live |
| `POST` | `/api/v1/system/purge` | Benchmark teardown | ✅ Live |
| `POST` | `/api/v1/system/reset` | Benchmark reset | ✅ Live |

> Internal UI routes (`/api/sme/interview`, `/api/query`, `/api/kb/approve`) are separate from benchmark routes and do not require the benchmark key.

---

## Architecture at a Glance

```
┌─────────────────────────────────────────────────┐
│                  Next.js 16                      │
│  ┌─────────────┐  ┌───────────┐  ┌───────────┐  │
│  │  SME UI     │  │  User UI  │  │ Admin UI  │  │
│  │ /sme/       │  │ UserChat  │  │ Dashboard │  │
│  └──────┬──────┘  └─────┬─────┘  └─────┬─────┘  │
│         │               │              │         │
│  ┌──────▼───────────────▼──────────────▼──────┐  │
│  │              API Routes                     │  │
│  │  /sme/onboard  /sme/interview  /sme/upload  │  │
│  │  /kb/approve   /query   /admin/queue        │  │
│  │  /v1/*         (standardized benchmark API)  │  │
│  └──────┬──────────────────────────────────────┘  │
│         │                                         │
│  ┌──────▼──────────────┐  ┌─────────────────────┐ │
│  │   lib/claude.ts     │  │   lib/supabase.ts   │ │
│  │  All LLM calls      │  │  All DB operations  │ │
│  │  (callLLM wrapper)  │  │                     │ │
│  └──────┬──────────────┘  └──────────┬──────────┘ │
└─────────┼──────────────────────────  ┼────────────┘
          │                            │
    ┌─────▼──────┐            ┌────────▼────────┐
    │ OpenRouter  │            │ Supabase Postgres│
    │ (primary)   │            │  + pgvector     │
    │ + Groq      │            │  + Storage      │
    │ (fallback)  │            └─────────────────┘
    └────────────┘
```

**Two-tier approval gate:**
```
SME interview → Synthesis (draft) → SME approval (pending_review)
  → Admin publish (approved + embedding generated) → User Q&A
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full system design, ER diagram, and agentic engineering approach.

---

## Tech Stack

| Layer | Choice | Why |
|-------|--------|-----|
| Framework | Next.js 16 (App Router) | Full-stack, co-located API routes, easy Vercel deploy |
| Language | TypeScript | Type safety across API ↔ DB ↔ UI boundary |
| Styling | Tailwind CSS + custom tokens | Rapid iteration with brand-consistent design system |
| LLM | Two-tier via OpenRouter: `anthropic/claude-sonnet-4.5` (synthesis) + `anthropic/claude-haiku-4.5` (query / routing / interview); free OpenRouter + Groq as fallback | Sonnet for low-frequency / high-complexity transforms; Haiku for high-frequency low-latency paths. Matches the dual-model pattern used by top competitor teams. |
| Embeddings | Pinned OpenAI `text-embedding-3-small` (1536-dim) via direct OpenAI or OpenRouter | One compatible semantic space for reliable retrieval |
| Database | Supabase Postgres + pgvector | Managed, vector similarity search built in |
| File storage | Supabase Storage | Integrated with DB auth, generous free tier |
| Deployment | Vercel | Zero-config Next.js, preview URLs, env management |

Full justification in [ARCHITECTURE.md](ARCHITECTURE.md).

---

## Local Development Setup

### Prerequisites

- **Node.js** ≥ 20 (check: `node -v`)
- **npm** ≥ 10 or `pnpm`
- A [Supabase](https://supabase.com) project (free tier is fine)
- API keys: OpenRouter (required; can also generate embeddings), or OpenAI for direct embedding delivery

### 1. Clone and install

```bash
git clone https://github.com/your-org/project-thoth.git
cd project-thoth
npm install
# if you hit ERESOLVE: npm install --legacy-peer-deps
```

### 2. Configure environment

```bash
cp .env.example .env.local
```

Open `.env.local` and fill in every **required** key (see §Environment Variables below).

### 3. Supabase setup

In your Supabase project's **SQL Editor**, run all migrations in `supabase/migrations/` in filename order (001 → 011). This creates:

- Core tables: `sme_profiles`, `knowledge_entries`, `raw_transcripts`, `interview_sessions`, `admin_queue`, `query_sessions`, `materials`
- Taxonomy tables: `sme_domains`, `sme_domain_aliases`, `sme_topics`
- Auth table: `sme_credentials` (created in `009_consolidate_drift.sql`)
- The `match_kb_entries` pgvector similarity function
- Full-text search column `knowledge_entries.search_tsv`
- `admin_queue` query-tracking columns (powers the Knowledge Gaps inbox)
- `knowledge_entries.structured_content` for richer retrieval details

Enable the **pgvector** extension first: Dashboard → Database → Extensions → `vector`. Migration 001 also enables `uuid-ossp` and `pgcrypto` automatically.

### 4. Seed demo data (optional but recommended for demo)

```bash
# Run the automated interview to generate a transcript
npx dotenv -e .env.local -- tsx src/scripts/test-interview-auto.ts

# Synthesize KB entries from the transcript
npx dotenv -e .env.local -- tsx src/scripts/test-synthesis.ts

# Seed entries into Supabase with embeddings
npx dotenv -e .env.local -- tsx src/scripts/test-seed-db.ts
```

### 5. Professor-style benchmark smoke

After deploying or changing benchmark-facing API behavior, run the narrow E2E smoke before asking for a benchmark:

```bash
API_BASE=https://bonus-thoth-chick-fil-b-2.vercel.app/api/v1 \
BENCHMARK_API_KEY=your-key \
npm run smoke:professor
```

This checks the risky chain the evaluator depends on: SME creation, interview capture, synthesis, approving the single returned entry, admin publishing, and a downstream grounded answer with sources.

### 6. Start the dev server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). You should see the Project Thoth landing page.

**Verify it works:**
1. Type a question in the landing chat box → expect a cited answer or SME redirect
2. Click **"Enter as SME"** (top-right) → Sign Up with email + password → complete the registration flow → Sign In → expect the SME dashboard
3. Click **"Admin →"** in the nav → enter `admin@thoth.com` / `thothadmin` → expect the approval queue

### 7. Run the benchmark API locally

The benchmark API is available at `http://localhost:3000/api/v1/*` with the same key as production.

```bash
# Health check
curl -H "Authorization: Bearer <your-key>" http://localhost:3000/api/v1/health

# Create an SME
curl -X POST http://localhost:3000/api/v1/smes \
  -H "Authorization: Bearer <your-key>" \
  -H "Content-Type: application/json" \
  -d '{"full_name":"Test SME","email":"test@gix.uw.edu","domain":"career_services"}'

# Run the full benchmark smoke test
npx dotenv -e .env.local -- tsx src/scripts/test-benchmark-api.ts
```

---

## Environment Variables

Copy `.env.example` to `.env.local`. Never commit `.env.local`.

| Variable | Required | Description |
|----------|----------|-------------|
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ | Supabase project URL (public, safe to expose) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✅ | Supabase anon key (public, row-level security enforced) |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ | Supabase service role key — server-only, never expose to client |
| `OPENROUTER_API_KEY` | ✅ | Primary LLM provider. Also used for embeddings through OpenRouter when `OPENAI_API_KEY` is not set |
| `OPENAI_API_KEY` | optional | Direct OpenAI embeddings with `text-embedding-3-small`. If set, this is preferred over OpenRouter embeddings |
| `GROQ_API_KEY` | optional | LLM fallback when OpenRouter rate-limits. Recommended for reliability |
| `LLM_PROVIDER` | optional | `openrouter` (default) or `groq` |
| `HAIKU_MODEL` | optional | Fast/cheap model — interview turns, query answer, routing, profile/facet extraction. Default: `anthropic/claude-haiku-4.5` |
| `SONNET_MODEL` | optional | Quality model — synthesis (transcript → KB entries). Default: `anthropic/claude-sonnet-4.5` |
| `INTERVIEW_MODEL` | optional | Backwards-compat alias for `HAIKU_MODEL`. Anything that previously read `INTERVIEW_MODEL` now resolves to Haiku |
| `CONFIDENCE_THRESHOLD` | optional | Float 0–1, default `0.75`. Controls SME routing vs. direct answer |
| `BENCHMARK_API_KEY` | ✅ | Secret key for benchmark evaluator authentication. Set to any strong random string |

The production embedding space is pinned to OpenAI `text-embedding-3-small`
(1536 dimensions), delivered through direct OpenAI or OpenRouter. Automatic
HuggingFace fallback is intentionally disabled because MiniLM vectors occupy a
different semantic space and cannot be meaningfully compared with OpenAI
vectors, even when padded to the same length. Migration `013_trust_remediation`
records the embedding model and repairs the pgvector retrieval contract.

### Trust Contract

- Thoth is strict closed-book: unsupported and general-world-knowledge requests
  clarify, route, or refuse instead of receiving a generated answer.
- Synthesis validates critical source anchors, retries once with exact feedback,
  and falls back to conservative source extraction rather than silently dropping
  deadlines, named owners, requirements, or prohibitions. Extractive fallback
  drafts default to route-only until a human explicitly approves exposure.
- Direct answers require approved entries at or above `CONFIDENCE_THRESHOLD`.
- Multi-expert evidence is labeled as corroborating, complementary, or
  conflicting. Conflicts route to every involved expert plus admin and create a
  high-priority knowledge-conflict signal.
- Every displayed factual sentence is cited and checked for unsupported exact
  values before it reaches the user.

Run the focused trust regressions:

```bash
npm run test:trust:packet
npm run test:trust:synthesis
npm run test:trust:policy
npm run test:trust:evidence
npm run test:trust:embedding
npm run test:trust:route
python3 evaluator/run_eval.py --randomized-runs 3 --seed 42
```

### Two-Tier Model Budget

Project Thoth uses a Haiku-for-frequent / Sonnet-for-quality split. All calls go through OpenRouter:

| Task | Model | Price ($/M in / out) | Frequency |
|------|-------|---------------------|-----------|
| Synthesis (transcript → KB entries) | `claude-sonnet-4.5` | $3 / $15 | Low (once per interview) |
| Query answer generation | `claude-haiku-4.5` | $1 / $5 | High (every user question) |
| Query routing decision | `claude-haiku-4.5` | $1 / $5 | High |
| Interview turns | `claude-haiku-4.5` | $1 / $5 | Medium (one per SME turn) |
| Profile / facet extraction | free OpenRouter chain | $0 | Low / per-query |

Typical cost envelope:

| Operation | Rough budget impact |
|-----------|---------------------|
| One full SME flow (onboard → 8–10 interview turns → synthesis) | `$0.05 – $0.10` |
| One user query (answer path with retrieval) | `$0.002 – $0.005` |
| One user query (routing-only) | `$0.001 – $0.003` |
| Full 20-case evaluator run | `$0.04 – $0.08` |

To limit spend:

- Set OpenRouter account spend limits before demos.
- Override either tier to a `:free` OpenRouter model via env: `HAIKU_MODEL=openai/gpt-oss-20b:free` or `SONNET_MODEL=...` to drop the paid floor.
- Keep interviews to the 15-turn cap.
- Lower `maxTokens` values in `src/lib/claude.ts` if responses run long.

---

## Project Structure

```
project-thoth/
├── src/
│   ├── app/
│   │   ├── page.tsx                  # Landing (chat input) + User/SME/Admin app shell
│   │   ├── sme/
│   │   │   ├── login/page.tsx        # SME Sign In / Sign Up page
│   │   │   └── register/page.tsx     # 8-screen SME onboarding UI (Suzy)
│   │   └── api/
│   │       ├── sme/
│   │       │   ├── auth/route.ts     # SME account sign-up / sign-in
│   │       │   ├── onboard/route.ts  # Profile extraction from free text
│   │       │   ├── interview/route.ts# Interview orchestrator (start/turn/synthesize)
│   │       │   ├── parse-resume/route.ts # PDF/TXT extraction for profile input
│   │       │   └── upload/route.ts   # Material upload → Supabase Storage
│   │       ├── kb/
│   │       │   └── approve/route.ts  # Two-tier approval + embedding generation
│   │       ├── query/route.ts        # User Q&A, clarification, routing
│   │       ├── admin/
│   │       │   ├── auth/route.ts     # Admin credential check (hardcoded for PoC)
│   │       │   └── queue/route.ts    # Knowledge Gaps inbox actions
│   │       └── v1/                   # Standardized benchmark API (all 8 capabilities)
│   ├── components/
│   │   ├── user/UserChat.tsx         # User Q&A interface (Iris)
│   │   ├── sme/SMEOnboarding.tsx     # Interview + synthesis review UI (Suzy)
│   │   └── admin/AdminDashboard.tsx  # Approval queue UI (Anuj)
│   ├── lib/
│   │   ├── claude.ts                 # All LLM prompts + callLLM() wrapper (Anuj)
│   │   └── supabase.ts               # All DB operations (Anuj + Iris)
│   ├── types/index.ts                # Shared TypeScript types
│   ├── data/seed_questions/          # YAML interview question banks (Lewis)
│   └── scripts/                      # Dev + test scripts (interview, synthesis, seeding)
├── supabase/migrations/              # SQL schema + pgvector setup (001 – 011)
├── evaluator/
│   ├── run_eval.py                   # v1 evaluator (20 cases, old scorecard)
│   ├── run_eval_v2.py                # v2 evaluator (teacher-aligned scorecard, 20 cases)
│   ├── test_cases.json               # v1 test cases
│   ├── test_cases_v2.json            # v2 test cases (A-/C-/R-/ADM- format)
│   ├── thoth_eval/                   # evaluator package (Gemini / OpenAI / OpenRouter judges)
│   └── results/                      # eval output JSONs
├── docs/
│   ├── instruction.md                # Project brief (read-only)
│   ├── Project_Thoth_PRD.md          # Full PRD
│   └── specs/data_schema.yaml        # DB schema spec

├── ARCHITECTURE.md                   # System design, ER diagram, stack justification
├── CLAUDE.md                         # AI agent instructions (strict field name rules)
└── .env.example                      # Environment variable template
```

---

## Running the Demo

Three personas, three entry points — all from [http://localhost:3000](http://localhost:3000) (or the production URL).

| Persona | Entry | What to show |
|---------|-------|-------------|
| **New employee / User** | Type a question in the landing chat box | Cited KB answer with sources; unknown question → SME redirect card |
| **SME** | Click **"Enter as SME"** (top-right) → `/sme/login` | Sign Up → registration wizard (paste bio / upload resume → AI profile extraction → review → interview → synthesize) → Sign In → SME dashboard (review drafts, start new interview) |
| **Admin** | Click **"Admin →"** in nav → enter credentials | `admin@thoth.com` / `thothadmin` → approval queue → publish entry (triggers embedding) or reject |

See the [Demo Script](docs/demo-script.md) for the full step-by-step walkthrough of all 8 capabilities in sequence.

---

## Documentation

| Document | Description |
|----------|-------------|
| [ARCHITECTURE.md](ARCHITECTURE.md) | System design, ER diagram, tech stack justification, agentic approach |
| [docs/demo-script.md](docs/demo-script.md) | Step-by-step demo walkthrough for all 8 capabilities |
| [docs/production-recommendations.md](docs/production-recommendations.md) | Security, scale, multi-tenancy, cost estimation for real deployment |
| [docs/effort-log.md](docs/effort-log.md) | Kanban board / hours log |
| [docs/Project_Thoth_PRD.md](docs/Project_Thoth_PRD.md) | Full product requirements document |
| [docs/specs/api-specification.md](docs/specs/api-specification.md) | Benchmark API contract (request/response schemas) |

---

## Test Scripts

All scripts require env vars. Always prefix with `npx dotenv -e .env.local --`.

```bash
# Verify environment
npx dotenv -e .env.local -- tsx src/scripts/check-env.ts

# Run automated interview (LLM plays both sides, ~10-15 turns, no input needed)
npx dotenv -e .env.local -- tsx src/scripts/test-interview-auto.ts

# Synthesize KB entries from the transcript
npx dotenv -e .env.local -- tsx src/scripts/test-synthesis.ts

# Seed entries into Supabase with embeddings
npx dotenv -e .env.local -- tsx src/scripts/test-seed-db.ts
```

Full E2E sequence: run the four commands above in order, then `npm run dev`.

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `All models failed` | OpenRouter rate-limited — Groq fallback kicks in if `GROQ_API_KEY` is set |
| `401 Unauthorized` (scripts) | Missing `npx dotenv -e .env.local --` prefix — env vars not loaded |
| `match_kb_entries not found` | Run migrations in Supabase SQL Editor (`supabase/migrations/`) |
| `column does not exist` | Run the full schema SQL in Supabase SQL Editor |
| `No embedding provider` | Add `OPENAI_API_KEY` or `OPENROUTER_API_KEY` to `.env.local` |
| `npm install` fails with ERESOLVE | Use `npm install --legacy-peer-deps` |
| Approved legacy entry is not retrieved | Republish it after migration `013_trust_remediation` so it receives a labeled `text-embedding-3-small` vector |

---

## Disclaimer and Acknowledgments

**This system surfaces approved expert knowledge with attribution. It does not provide professional advice.** Answers are generated from SME-reviewed content only and must not be relied upon for immigration (CPT/OPT), academic, legal, medical, or financial decisions. Users should consult qualified professionals for any decision of consequence.

Project Thoth is a proof-of-concept academic prototype developed as part of the University of Washington GIX curriculum. It is not a T-Mobile production system. Sponsored by T-Mobile as part of the GIX × T-Mobile industry partnership program.
