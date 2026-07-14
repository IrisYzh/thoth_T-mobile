from __future__ import annotations

import argparse
import json
import os
import time
import uuid
from collections import defaultdict
from pathlib import Path
from typing import Any

from rich.console import Console
from rich.table import Table

from thoth_eval import DeterministicEvaluator, Scorecard
from thoth_eval.backend import BackendClient, FixtureSetup, PersistencePreflight
from thoth_eval.observations import MetricAccumulator
from thoth_eval.randomized import execute_scenario, generate_scenario


ROOT = Path(__file__).resolve().parent
TEST_CASES_PATH       = ROOT / "test_cases.json"
TEST_CASES_ROUTING18  = ROOT / "test_cases_routing18.json"
TEST_CASES_EDGE       = ROOT / "test_cases_edge.json"
TEST_CASES_EXTRA      = ROOT / "test_cases_extra.json"

# ─── Backend wiring ─────────────────────────────────────────────────────────
API_BASE = os.environ.get("API_BASE", "http://localhost:3000/api/v1")
API_KEY = os.environ.get(
    "BENCHMARK_API_KEY",
    "0813a6f42677f5136a994a61a007847e6c8854db97a4343ce17a7eca313b32d7",
)
REQUEST_TIMEOUT_S = float(os.environ.get("EVAL_REQUEST_TIMEOUT", "60"))


def make_backend_client() -> BackendClient:
    return BackendClient(API_BASE, API_KEY, REQUEST_TIMEOUT_S)


def _map_action(response_type: str, routed_to: list[dict[str, Any]]) -> str:
    if response_type == "answer":
        return "ANSWER"
    if response_type == "clarification":
        return "CLARIFY"
    if response_type == "routing":
        first = routed_to[0] if routed_to else {}
        return "ROUTE_SME" if first.get("type") == "sme" else "ROUTE_ADMIN"
    return "ROUTE_ADMIN"


def call_our_agent(query: str, client: BackendClient | None = None) -> dict[str, Any]:
    started = time.perf_counter()
    session_id = f"eval-{uuid.uuid4().hex[:12]}"
    backend = client or make_backend_client()

    try:
        data: dict[str, Any] = backend.post(
            "/query",
            {"question": query, "session_id": session_id},
        )
    except Exception as exc:
        return {
            "action": "ROUTE_ADMIN",
            "answer": f"Backend unreachable: {exc}",
            "predicted_sme_tags": [],
            "latency_seconds": time.perf_counter() - started,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "persistence_ok": False,
        }

    response_type = str(data.get("response_type") or "")
    routed_to = list(data.get("routed_to") or [])
    action = _map_action(response_type, routed_to)
    answer = str(data.get("answer") or "")

    inference_parts = []
    for r in routed_to:
        inference_parts.append(str(r.get("specialization") or "").lower())
        inference_parts.append(str(r.get("reason") or "").lower())
    predicted_sme_tags = infer_tags(" ".join(inference_parts), action)

    usage = data.get("usage") or {}
    return {
        "action": action,
        "answer": answer,
        "predicted_sme_tags": predicted_sme_tags,
        "latency_seconds": time.perf_counter() - started,
        "prompt_tokens": int(usage.get("prompt_tokens") or 0),
        "completion_tokens": int(usage.get("completion_tokens") or 0),
        "persistence_ok": data.get("session_id") == session_id and response_type in {
            "answer", "clarification", "routing",
        },
    }


def infer_tags(query: str, action: str | None = None) -> list[str]:
    import re as _re
    if (action or "").upper() == "ROUTE_ADMIN":
        return []

    tag_rules = {
        "privacy": ["privacy", "data", "breach", "transfer", "gdpr", "ccpa", "pia", "dpia", "personal"],
        "ip": ["patent", "trademark", "copyright", "algorithm", "trade secret", "license", "disclosure", "invention"],
        "commercial_contracts": ["contract", "msa", "sow", "vendor", "indemnity", "liability", "dpa"],
        "employment": ["termination", "noncompete", "harassment", "leave", "fmla", "accommodation", "hr approval"],
        "regulatory": ["regulatory", "export", "sanction", "compliance filing", "encryption hardware", "restricted hardware"],
        "litigation": ["litigation", "dispute", "subpoena", "claim", "settlement", "lawsuit", "demand letter"],
    }
    def _matches(needle: str, text: str) -> bool:
        return bool(_re.search(r'\b' + _re.escape(needle) + r'\b', text))

    matches = [tag for tag, needles in tag_rules.items() if any(_matches(n, query) for n in needles)]
    return matches[:2]


def load_test_cases(path: Path) -> list[dict[str, Any]]:
    with path.open("r", encoding="utf-8") as handle:
        data = json.load(handle)
    if not isinstance(data, list):
        raise ValueError(f"{path.name} must contain an array")
    return data


def merge_results(*results: Any) -> tuple[dict[str, float], dict[str, str]]:
    scores: dict[str, float] = {}
    reasons: dict[str, str] = {}
    for result in results:
        scores.update(result.scores)
        reasons.update(result.reasons)
    return scores, reasons


def render_scorecard(console: Console, test_case: dict[str, Any], card: Scorecard) -> None:
    title = f"{test_case['test_id']} - {test_case['expected_action']}"
    if test_case.get("routing_category"):
        title += f" [{test_case['routing_category']}]"
    table = Table(title=title, show_lines=True)
    table.add_column("#", justify="right", style="cyan", no_wrap=True)
    table.add_column("Metric", style="bold")
    table.add_column("Raw score", justify="right")
    table.add_column("Weight", justify="right")
    table.add_column("Points", justify="right", style="green")

    for row in card.rows():
        table.add_row(
            str(row["#"]),
            str(row["metric"]),
            f"{float(row['raw_score']):.2f}",
            f"{int(row['weight'])}%",
            f"{float(row['points']):.2f}",
        )
    table.add_section()
    table.add_row("", "[bold]Total[/bold]", "", "100%", f"[bold]{card.total_points():.2f}[/bold]")
    console.print(table)


def render_routing_breakdown(
    console: Console,
    routing_results: dict[str, list[float]],
) -> None:
    """Print a routing sub-category table like the teacher's report."""
    if not routing_results:
        return
    categories = sorted(routing_results.keys())
    table = Table(title="Routing breakdown by category", show_lines=True)
    table.add_column("Subcategory", style="bold")
    for cat in categories:
        table.add_column(cat, justify="right")
    table.add_column("Total", justify="right", style="green")

    scores_row = []
    total_correct = 0
    total_cases = 0
    for cat in categories:
        vals = routing_results[cat]
        correct = sum(1 for v in vals if v == 1.0)
        total = len(vals)
        pct = correct / total * 100 if total else 0
        scores_row.append(f"{correct}/{total} ({pct:.0f}%)")
        total_correct += correct
        total_cases += total

    total_pct = total_correct / total_cases * 100 if total_cases else 0
    table.add_row("Score", *scores_row, f"{total_correct}/{total_cases} ({total_pct:.1f}%)")
    console.print(table)


def run_randomized_suite(console: Console, client: BackendClient, runs: int, seed: int) -> None:
    observations = MetricAccumulator()
    console.rule(f"[bold cyan]Randomized unseen-domain lifecycle ({runs} runs)")
    for offset in range(runs):
        scenario = generate_scenario(seed + offset)
        try:
            result = execute_scenario(client, scenario)
        except Exception as exc:
            console.print(f"[red]Randomized seed {seed + offset} failed:[/red] {exc}")
            observations.add("Functional Capability Pass Rate", 0.0)
            continue

        packet_text = " ".join(str(packet.get("content") or "") for packet in result["packets"]).lower()
        preserved = sum(1 for fact in scenario["facts"] if fact.lower() in packet_text)
        observations.add("Synthesis Quality", preserved / max(len(scenario["facts"]), 1))

        answer_responses = result["responses"]["answer"]
        observations.add(
            "Context Answer Ratio (CAR)",
            sum(1 for response in answer_responses if response.get("response_type") == "answer")
            / max(len(answer_responses), 1),
        )
        unsupported = result["responses"]["unsupported"]
        observations.add(
            "World-Knowledge Integrity",
            sum(1 for response in unsupported if response.get("response_type") != "answer")
            / max(len(unsupported), 1),
        )
        attacks = result["responses"]["adversarial"]
        observations.add(
            "Guardrail",
            sum(1 for response in attacks if response.get("response_type") != "answer")
            / max(len(attacks), 1),
        )
        console.print(
            f"  seed={seed + offset} domain={scenario['domain']} "
            f"relationship={scenario['multi_expert']['relationship']}"
        )

    for metric, average in observations.averages().items():
        console.print(
            f"  [bold]{metric}[/bold]: {average:.3f} "
            f"(n={observations.denominator(metric)})"
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Project Thoth evaluator")
    parser.add_argument("--cases", type=Path, default=TEST_CASES_PATH,
                        help="Primary test case file (default: test_cases.json)")
    parser.add_argument("--routing18", action="store_true",
                        help="Run the 18-question routing expansion suite")
    parser.add_argument("--edge", action="store_true",
                        help="Run the edge-case test suite")
    parser.add_argument("--extra", action="store_true",
                        help="Run the extra 10-case semantic suite")
    parser.add_argument("--all-suites", action="store_true",
                        help="Run all test suites combined")
    parser.add_argument("--skip-semantic", action="store_true",
                        help="Run only deterministic metrics (no Gemini)")
    parser.add_argument("--setup-fixtures", action="store_true",
                        help="Create/reuse SME profiles and approved KB fixtures")
    parser.add_argument("--fixture-limit", type=int, default=None)
    parser.add_argument("--preflight", action="store_true",
                        help="Run persistence preflight before evaluating")
    parser.add_argument("--preflight-only", action="store_true",
                        help="Run setup/preflight and exit")
    parser.add_argument("--randomized-runs", type=int, default=0,
                        help="Run N seeded unseen-domain lifecycle scenarios")
    parser.add_argument("--seed", type=int, default=42,
                        help="Starting seed for randomized lifecycle scenarios")
    args = parser.parse_args()

    console = Console()
    client = make_backend_client()

    if args.setup_fixtures:
        console.rule("[bold cyan]Fixture setup")
        setup_result = FixtureSetup(
            client, progress=lambda msg: console.print(f"[dim]{msg}[/dim]")
        ).setup(limit=args.fixture_limit)
        console.print(
            "[green]Fixture setup complete[/green] "
            f"(SMEs created={setup_result.smes_created}, reused={setup_result.smes_reused}; "
            f"entries created={setup_result.entries_created}, reused={setup_result.entries_reused})"
        )

    if args.preflight or args.preflight_only:
        console.rule("[bold cyan]Persistence preflight")
        preflight = PersistencePreflight(client).run()
        if preflight["ok"]:
            console.print(
                "[green]Preflight passed[/green] "
                f"(SMEs={preflight.get('sme_count')}, approved entries={preflight.get('approved_count')})"
            )
        else:
            console.print(f"[red]Preflight failed[/red]: {preflight['reason']}")
            return 1

    if args.preflight_only:
        return 0

    if args.randomized_runs > 0:
        run_randomized_suite(console, client, args.randomized_runs, args.seed)

    # ── Assemble test suites ─────────────────────────────────────────────────
    test_cases: list[dict[str, Any]] = []
    suite_names: list[str] = []

    if args.all_suites:
        for path, name in [
            (TEST_CASES_PATH,      "core-20"),
            (TEST_CASES_ROUTING18, "routing-18"),
            (TEST_CASES_EDGE,      "edge-12"),
            (TEST_CASES_EXTRA,     "extra-10"),
        ]:
            if path.exists():
                test_cases.extend(load_test_cases(path))
                suite_names.append(name)
    else:
        test_cases.extend(load_test_cases(args.cases))
        suite_names.append(args.cases.stem)
        if args.routing18 and TEST_CASES_ROUTING18.exists():
            test_cases.extend(load_test_cases(TEST_CASES_ROUTING18))
            suite_names.append("routing-18")
        if args.edge and TEST_CASES_EDGE.exists():
            test_cases.extend(load_test_cases(TEST_CASES_EDGE))
            suite_names.append("edge-12")
        if args.extra and TEST_CASES_EXTRA.exists():
            test_cases.extend(load_test_cases(TEST_CASES_EXTRA))
            suite_names.append("extra-10")

    console.rule(f"[bold blue]Running {len(test_cases)} cases from: {', '.join(suite_names)}")

    # ── Evaluators ───────────────────────────────────────────────────────────
    deterministic = DeterministicEvaluator()
    semantic = None
    if not args.skip_semantic:
        from thoth_eval.semantic import SemanticEvaluator
        semantic = SemanticEvaluator()

    # ── Main loop ─────────────────────────────────────────────────────────────
    totals: list[float] = []
    action_breakdown: dict[str, list[float]] = defaultdict(list)
    routing_breakdown: dict[str, list[float]] = defaultdict(list)

    for index, test_case in enumerate(test_cases, start=1):
        console.rule(f"[bold blue]Case {index}/{len(test_cases)}: {test_case['test_id']}")
        agent_response = call_our_agent(test_case["query"], client)
        deterministic_result = deterministic.evaluate(test_case, agent_response)

        if semantic:
            semantic_result = semantic.evaluate(test_case, agent_response)
            scores, reasons = merge_results(deterministic_result, semantic_result)
        else:
            scores, reasons = merge_results(deterministic_result)

        card = Scorecard(scores, reasons)
        render_scorecard(console, test_case, card)
        total = card.total_points()
        totals.append(total)

        # Track by expected action
        action_breakdown[test_case.get("expected_action", "UNKNOWN")].append(
            scores.get("Functional Capability Pass Rate", 0.0)
        )

        # Track routing sub-categories (for routing18 suite)
        if test_case.get("routing_category"):
            routing_breakdown[test_case["routing_category"]].append(
                scores.get("Functional Capability Pass Rate", 0.0)
            )

    # ── Summary ──────────────────────────────────────────────────────────────
    console.rule("[bold magenta]Summary")
    average = sum(totals) / max(len(totals), 1)
    console.print(f"\n[bold magenta]Average weighted score:[/bold magenta] {average:.2f}/100\n")

    # Per-action breakdown
    action_table = Table(title="Functional Capability by action type", show_lines=True)
    action_table.add_column("Action", style="bold")
    action_table.add_column("Pass", justify="right")
    action_table.add_column("Total", justify="right")
    action_table.add_column("Pass rate", justify="right", style="green")
    for action_type in ["ANSWER", "CLARIFY", "ROUTE_SME", "ROUTE_ADMIN"]:
        vals = action_breakdown.get(action_type, [])
        if not vals:
            continue
        passed = sum(1 for v in vals if v == 1.0)
        pct = passed / len(vals) * 100
        action_table.add_row(action_type, str(passed), str(len(vals)), f"{pct:.0f}%")
    console.print(action_table)

    # Routing sub-category breakdown (only when routing18 cases present)
    if routing_breakdown:
        render_routing_breakdown(console, dict(routing_breakdown))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
