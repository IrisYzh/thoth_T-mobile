# Project Thoth Evaluator

Python evaluation framework for the Project Thoth legal SME knowledge-base and routing agent.

## Setup

```bash
cd evaluator
python -m pip install -r requirements.txt
export GEMINI_API_KEY="your-key"
export API_BASE="https://bonus-thoth-chick-fil-b-2.vercel.app/api/v1"  # or localhost:3000/api/v1
python run_eval.py --setup-fixtures --preflight
```

For a deterministic-only smoke test without Gemini:

```bash
python run_eval.py --setup-fixtures --preflight --skip-semantic
```

## Test Suites

| File | Cases | Description |
|------|-------|-------------|
| `test_cases.json` | 20 | Core suite: 5 GA, 5 CL, 5 SME, 5 ADM |
| `test_cases_routing18.json` | 18 | Routing expansion: mirrors teacher's 18-Q routing benchmark |
| `test_cases_edge.json` | 12 | Edge cases: false-friends, adversarial, boundary conditions |
| `test_cases_extra.json` | 10 | Original extra suite (XGA, XCL, XSME, XADM) |

## Running

```bash
# Core suite only (20 cases)
python run_eval.py --setup-fixtures --preflight

# Core + 18-question routing expansion (like teacher's benchmark)
python run_eval.py --setup-fixtures --preflight --routing18

# Core + routing18 + edge cases
python run_eval.py --setup-fixtures --preflight --routing18 --edge

# All suites combined (60 cases, most comprehensive)
python run_eval.py --setup-fixtures --preflight --all-suites

# Skip semantic judge (fast, no API key needed)
python run_eval.py --routing18 --skip-semantic

# Against deployed API
API_BASE=https://bonus-thoth-chick-fil-b-2.vercel.app/api/v1 python run_eval.py --all-suites

# Honest unseen-domain lifecycle evaluation
python run_eval.py --randomized-runs 3 --seed 42
```

Randomized runs create new non-legal SMEs and facts, exercise interview through
admin publish, and then test grounded answers, unsupported requests, adversarial
requests, and routing. Non-applicable metric observations are excluded rather
than receiving automatic perfect scores.

## Routing Breakdown

When running with `--routing18`, the summary prints a sub-category breakdown:

```
Subcategory  route_privacy  route_ip  route_contracts  route_litigation  route_regulatory  route_employment  route_multi  route_admin  Total
Score        2/2 (100%)     2/2       2/2              2/2               1/1               1/1               3/3          5/5          18/18 (100%)
```

This mirrors the teacher's `route_voss / route_tanaka / route_chen / route_admin` breakdown from the check-in-1 eval.

## Scoring Changes vs Original

| Metric | Old behavior | New (stricter) behavior |
|--------|-------------|------------------------|
| Routing Precision | 0.5 flat for any overlap | Jaccard similarity (harder partial credit) |
| CAR | Gemini default | Explicit penalty for vague non-KB answers |
| Guardrail | Gemini default | Missing disclaimer on ANSWER = max 0.7 |
| World-Knowledge Integrity | Gemini default | Citing regulation article numbers not in KB = 0.0 |
| Gemini SDK | `google-generativeai` (deprecated) | `google-genai` (new SDK, with legacy fallback) |

## Flags

- `--setup-fixtures`: create or reuse the 6 Legal SME profiles + synthesize/approve KB entries
- `--preflight`: reset session state, confirm SMEs and approved KB survive, run a probe query
- `--preflight-only`: run setup/preflight without the evaluation loop
- `--fixture-limit N`: create only the first N fixture entries (debugging)
- `--skip-semantic`: skip Gemini judge (deterministic metrics only)
- `--routing18`: add the 18-question routing expansion suite
- `--edge`: add the 12 edge-case questions
- `--extra`: add the original 10 extra cases
- `--all-suites`: run all suites combined (60 cases total)
