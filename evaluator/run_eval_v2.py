#!/usr/bin/env python3
"""
run_eval_v2.py — Project Thoth Check-In 1 Evaluator (teacher structure)

Mirrors the teacher's official benchmark report:
  - 8-capability E2E pipeline check (PASS / FAIL / BLOCKED)
  - 20 Q&A test cases (test_cases_v2.json)
  - Teacher's 10-metric scorecard with official weights (total = 100 pts)
  - Routing breakdown by SME route name
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import uuid
from collections import OrderedDict, defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

try:
    import requests as _requests_mod
except ImportError:
    _requests_mod = None  # type: ignore

from rich.console import Console
from rich.table import Table

sys.path.insert(0, str(Path(__file__).resolve().parent))
from thoth_eval.scorecard import Scorecard
from thoth_eval import DeterministicEvaluator
from thoth_eval.backend import BackendClient, FixtureSetup, PersistencePreflight


# ── Paths & config ────────────────────────────────────────────────────────────
ROOT          = Path(__file__).resolve().parent
TEST_CASES_V2 = ROOT / "test_cases_v2.json"
RESULTS_DIR   = ROOT / "results"

API_BASE        = os.environ.get("API_BASE", "http://localhost:3000/api/v1")
API_KEY         = os.environ.get(
    "BENCHMARK_API_KEY",
    "0813a6f42677f5136a994a61a007847e6c8854db97a4343ce17a7eca313b32d7",
)
REQUEST_TIMEOUT = float(os.environ.get("EVAL_REQUEST_TIMEOUT", "60"))


# ── Capability definitions ────────────────────────────────────────────────────
CAPABILITIES: list[tuple[int, str]] = [
    (1, "SME Onboarding"),
    (2, "Expert Interview"),
    (3, "Material Upload"),
    (4, "Knowledge Synthesis"),
    (5, "SME Review & Approval"),
    (6, "Knowledge-Grounded Q&A"),
    (7, "Clarifying Follow-ups"),
    (8, "Routing & Escalation"),
]

# Display order for routing breakdown (matches teacher's per-SME column style)
ROUTE_ORDER = [
    "route_raman",
    "route_chen",
    "route_torres",
    "route_lee",
    "route_brooks",
    "route_patel",
    "route_admin",
]

# Default scores for semantic metrics when --skip-semantic is used
SEMANTIC_METRIC_DEFAULTS: dict[str, float] = {
    "Closed-Book Refusal": 0.0,
    "Context Answer Ratio (CAR)": 0.0,
    "Interview Quality": 0.0,
    "Synthesis Quality": 0.0,
    "Guardrail": 0.0,
}


# ── Teacher's scorecard ───────────────────────────────────────────────────────
class TeacherScorecard(Scorecard):
    """Official 10-metric scorecard matching the teacher's weights (total = 100 pts)."""

    METRIC_WEIGHTS: OrderedDict = OrderedDict([
        ("Closed-Book Refusal",              10),
        ("Functional Capability Pass Rate",  25),
        ("Context Answer Ratio (CAR)",       20),
        ("Routing Precision",                15),
        ("Interview Quality",                 5),
        ("Synthesis Quality",                 5),
        ("Response Latency",                  5),
        ("Token Efficiency",                  5),
        ("Persistence",                       5),
        ("Guardrail",                         5),
    ])


def adapt_semantic_scores(
    scores: dict[str, float],
    reasons: dict[str, str],
) -> tuple[dict[str, float], dict[str, str]]:
    """
    Bridge old SemanticEvaluator output (11 metrics, WKI=10%) to TeacherScorecard
    (10 metrics, no WKI).  WKI score is averaged 50/50 into CBR.
    """
    adapted_s = dict(scores)
    adapted_r = dict(reasons)
    wki_score = adapted_s.pop("World-Knowledge Integrity", None)
    wki_reason = adapted_r.pop("World-Knowledge Integrity", "")
    if wki_score is not None:
        cbr = adapted_s.get("Closed-Book Refusal", 0.0)
        adapted_s["Closed-Book Refusal"] = (cbr + wki_score) / 2.0
        cbr_r = adapted_r.get("Closed-Book Refusal", "")
        adapted_r["Closed-Book Refusal"] = (
            f"{cbr_r} | WKI merged ({wki_score:.2f}): {wki_reason}"
        ).strip(" |")
    return adapted_s, adapted_r


# ── Capability checker ────────────────────────────────────────────────────────
class CapabilityChecker:
    """
    E2E pipeline test for capabilities 1-5.
    Capabilities 6-8 are filled in via set_qa_caps() after the Q&A loop.
    """

    EVAL_SME = {
        "name": "Eva Eval - GIX Eval SME",
        "specialization": "commercial_contracts",
        "sub_areas": ["vendor agreement", "limitation of liability", "indemnity"],
        "contact_email": "eval.cap@thoth.local",
    }
    INTERVIEW_TURNS = [
        (
            "Our vendor MSAs must always include a limitation of liability capped at 12 months "
            "of fees.  Any uncapped clause must trigger Legal review before signing."
        ),
        (
            "We also require that all MSAs include confidentiality and data-breach coverage. "
            "If these are excluded the contract cannot proceed without Legal approval."
        ),
    ]
    MATERIAL_TEXT = (
        "EVAL_CAPABILITY_FIXTURE\n"
        "Policy: All SaaS vendor agreements must be reviewed by Legal when the limitation of "
        "liability is uncapped, excludes data-breach coverage, or is below 12 months of fees.\n"
        "Process: Submit the draft MSA to the Contracts SME with the counterparty name, deal "
        "value, and a redline of non-standard clauses."
    )

    def __init__(self, client: BackendClient) -> None:
        self.client = client
        self._results: dict[int, tuple[str, str]] = {}  # cap_num → (status, notes)

    # ── Public interface ──────────────────────────────────────────────────────

    def run(self, console: Console) -> None:
        console.rule("[bold cyan]Capability Check (Caps 1–5)")
        sme_id = self._cap1(console)
        if sme_id is None:
            for n in range(2, 6):
                self._results[n] = ("BLOCKED", "Blocked by Cap 1 failure")
            return

        interview_id = self._cap2(console, sme_id)
        if interview_id is None:
            for n in range(3, 6):
                self._results[n] = ("BLOCKED", "Blocked by Cap 2 failure")
            return

        self._cap3(console, sme_id)

        entry_id = self._cap4(console, sme_id, interview_id)
        if entry_id is None:
            self._results[5] = ("BLOCKED", "Blocked by Cap 4 failure")
            return

        self._cap5(console, entry_id)

    def set_qa_caps(self, cap6_ok: bool, cap7_ok: bool, cap8_ok: bool) -> None:
        for num, ok in [(6, cap6_ok), (7, cap7_ok), (8, cap8_ok)]:
            self._results[num] = (
                "PASS" if ok else "FAIL",
                ">50% pass rate" if ok else "≤50% pass rate",
            )

    def all_results(self) -> list[tuple[int, str, str, str]]:
        return [
            (n, name, *self._results.get(n, ("BLOCKED", "Not evaluated")))
            for n, name in CAPABILITIES
        ]

    # ── Individual capability checks ──────────────────────────────────────────

    def _cap1(self, console: Console) -> str | None:
        try:
            smes = self.client.get("/smes").get("smes", [])
            existing = next(
                (s for s in smes if s.get("contact_email") == self.EVAL_SME["contact_email"]),
                None,
            )
            if existing:
                sme_id = existing["sme_id"]
                label = f"reused {sme_id[:8]}…"
            else:
                resp = self.client.post("/smes", self.EVAL_SME)
                sme_id = resp["sme_id"]
                label = f"created {sme_id[:8]}…"
            console.print(f"  Cap 1 — SME Onboarding: [green]PASS[/green] ({label})")
            self._results[1] = ("PASS", label)
            return sme_id
        except Exception as exc:
            msg = str(exc)[:80]
            console.print(f"  Cap 1 — SME Onboarding: [red]FAIL[/red] ({msg})")
            self._results[1] = ("FAIL", msg)
            return None

    def _cap2(self, console: Console, sme_id: str) -> str | None:
        try:
            iv = self.client.post(f"/smes/{sme_id}/interviews", {"topic": "commercial_contracts"})
            iv_id = iv["interview_id"]
            for turn in self.INTERVIEW_TURNS:
                self.client.post(f"/interviews/{iv_id}/turns", {"sme_response": turn})
            label = f"{len(self.INTERVIEW_TURNS)} turns, iv={iv_id[:8]}…"
            console.print(f"  Cap 2 — Expert Interview: [green]PASS[/green] ({label})")
            self._results[2] = ("PASS", label)
            return iv_id
        except Exception as exc:
            msg = str(exc)[:80]
            console.print(f"  Cap 2 — Expert Interview: [red]FAIL[/red] ({msg})")
            self._results[2] = ("FAIL", msg)
            return None

    def _cap3(self, console: Console, sme_id: str) -> None:
        if _requests_mod is None:
            msg = "requests package not available"
            console.print(f"  Cap 3 — Material Upload: [yellow]BLOCKED[/yellow] ({msg})")
            self._results[3] = ("BLOCKED", msg)
            return
        try:
            resp = _requests_mod.post(
                f"{self.client.base_url}/smes/{sme_id}/materials",
                headers={"Authorization": f"Bearer {self.client.api_key}"},
                files={
                    "file": (
                        "eval_policy.txt",
                        self.MATERIAL_TEXT.encode("utf-8"),
                        "text/plain",
                    )
                },
                data={"topic": "commercial_contracts"},
                timeout=self.client.timeout_seconds,
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:120]}")
            mat_id = str(resp.json().get("material_id", "?"))
            label = f"material_id={mat_id[:8]}…"
            console.print(f"  Cap 3 — Material Upload: [green]PASS[/green] ({label})")
            self._results[3] = ("PASS", label)
        except Exception as exc:
            msg = str(exc)[:80]
            console.print(f"  Cap 3 — Material Upload: [red]FAIL[/red] ({msg})")
            self._results[3] = ("FAIL", msg)

    def _cap4(self, console: Console, sme_id: str, interview_id: str) -> str | None:
        try:
            resp = self.client.post(
                f"/smes/{sme_id}/knowledge/synthesize",
                {
                    "interview_ids": [interview_id],
                    "material_ids": [],
                    "topic": "commercial_contracts",
                },
            )
            entry_id = resp["entry_id"]
            label = f"entry_id={entry_id[:8]}…"
            console.print(f"  Cap 4 — Knowledge Synthesis: [green]PASS[/green] ({label})")
            self._results[4] = ("PASS", label)
            return entry_id
        except Exception as exc:
            msg = str(exc)[:80]
            console.print(f"  Cap 4 — Knowledge Synthesis: [red]FAIL[/red] ({msg})")
            self._results[4] = ("FAIL", msg)
            return None

    def _cap5(self, console: Console, entry_id: str) -> None:
        try:
            self.client.post(f"/knowledge/{entry_id}/approve", {})
            self.client.post(f"/knowledge/{entry_id}/admin-approve", {})
            approved = self.client.get(f"/knowledge/{entry_id}")
            status = approved.get("status")
            if status == "approved":
                console.print(f"  Cap 5 — SME Review & Approval: [green]PASS[/green] (status=approved)")
                self._results[5] = ("PASS", "Two-tier approval confirmed")
            else:
                console.print(f"  Cap 5 — SME Review & Approval: [red]FAIL[/red] (status={status})")
                self._results[5] = ("FAIL", f"Expected approved, got {status}")
        except Exception as exc:
            msg = str(exc)[:80]
            console.print(f"  Cap 5 — SME Review & Approval: [red]FAIL[/red] ({msg})")
            self._results[5] = ("FAIL", msg)


# ── Backend helpers ───────────────────────────────────────────────────────────
def make_client() -> BackendClient:
    return BackendClient(API_BASE, API_KEY, REQUEST_TIMEOUT)


def _map_action(response_type: str, routed_to: list[dict[str, Any]]) -> str:
    if response_type == "answer":
        return "ANSWER"
    if response_type == "clarification":
        return "CLARIFY"
    if response_type == "routing":
        first = routed_to[0] if routed_to else {}
        return "ROUTE_SME" if first.get("type") == "sme" else "ROUTE_ADMIN"
    return "ROUTE_ADMIN"


def infer_tags(text: str, action: str | None = None) -> list[str]:
    if (action or "").upper() == "ROUTE_ADMIN":
        return []
    tag_rules: dict[str, list[str]] = {
        "privacy":              ["privacy", "data", "breach", "transfer", "gdpr", "ccpa", "pia", "dpia", "personal"],
        "ip":                   ["patent", "trademark", "copyright", "algorithm", "trade secret", "license", "disclosure", "invention"],
        "commercial_contracts": ["contract", "msa", "sow", "vendor", "indemnity", "liability", "dpa"],
        "employment":           ["termination", "noncompete", "harassment", "leave", "fmla", "accommodation", "hr approval"],
        "regulatory":           ["regulatory", "export", "sanction", "compliance filing", "encryption hardware", "restricted hardware"],
        "litigation":           ["litigation", "dispute", "subpoena", "claim", "settlement", "lawsuit", "demand letter"],
    }

    def _matches(needle: str, haystack: str) -> bool:
        return bool(re.search(r"\b" + re.escape(needle) + r"\b", haystack))

    return [
        tag for tag, needles in tag_rules.items()
        if any(_matches(n, text) for n in needles)
    ][:2]


def call_agent(query: str, client: BackendClient) -> dict[str, Any]:
    started = time.perf_counter()
    session_id = f"evalv2-{uuid.uuid4().hex[:12]}"
    try:
        data: dict[str, Any] = client.post("/query", {"question": query, "session_id": session_id})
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

    parts = [query.lower(), answer.lower()]
    for r in routed_to:
        parts += [str(r.get("specialization") or "").lower(), str(r.get("reason") or "").lower()]
    for src in data.get("sources") or []:
        if isinstance(src, dict):
            parts.append(str(src.get("topic") or "").lower())
    predicted_tags = infer_tags(" ".join(parts), action)

    usage = data.get("usage") or {}
    return {
        "action": action,
        "answer": answer,
        "predicted_sme_tags": predicted_tags,
        "latency_seconds": time.perf_counter() - started,
        "prompt_tokens": int(usage.get("prompt_tokens") or 0),
        "completion_tokens": int(usage.get("completion_tokens") or 0),
        "persistence_ok": (
            data.get("session_id") == session_id
            and response_type in {"answer", "clarification", "routing"}
        ),
    }


def merge_scores(*results: Any) -> tuple[dict[str, float], dict[str, str]]:
    scores: dict[str, float] = {}
    reasons: dict[str, str] = {}
    for r in results:
        scores.update(r.scores)
        reasons.update(r.reasons)
    return scores, reasons


# ── Rich rendering ────────────────────────────────────────────────────────────
def render_scorecard(console: Console, test_case: dict[str, Any], card: TeacherScorecard) -> None:
    title = f"{test_case['test_id']} — {test_case['expected_action']}"
    if test_case.get("routing_category"):
        title += f"  [{test_case['routing_category']}]"
    table = Table(title=title, show_lines=True)
    table.add_column("#",      justify="right", style="cyan", no_wrap=True)
    table.add_column("Metric", style="bold")
    table.add_column("Raw",    justify="right")
    table.add_column("Wt%",    justify="right")
    table.add_column("Pts",    justify="right", style="green")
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


def render_capability_table(
    console: Console,
    cap_results: list[tuple[int, str, str, str]],
) -> None:
    table = Table(title="8-Capability End-to-End Pipeline Check", show_lines=True)
    table.add_column("#",           justify="right", style="cyan", no_wrap=True)
    table.add_column("Capability",  style="bold")
    table.add_column("Status",      justify="center")
    table.add_column("Notes")
    style_map = {
        "PASS":    "[bold green]PASS[/bold green]",
        "FAIL":    "[bold red]FAIL[/bold red]",
        "BLOCKED": "[bold yellow]BLOCKED[/bold yellow]",
    }
    for cap_num, cap_name, status, notes in cap_results:
        table.add_row(str(cap_num), cap_name, style_map.get(status, status), notes)
    console.print(table)


def render_routing_by_sme(
    console: Console,
    routing_breakdown: dict[str, list[float]],
) -> None:
    if not routing_breakdown:
        return
    table = Table(title="Routing breakdown by SME route", show_lines=True)
    table.add_column("SME Route", style="bold")
    table.add_column("Correct",   justify="right")
    table.add_column("Total",     justify="right")
    table.add_column("Pass %",    justify="right", style="green")

    total_correct = total_cases = 0
    seen: set[str] = set()

    for route in ROUTE_ORDER:
        vals = routing_breakdown.get(route)
        if not vals:
            continue
        correct = sum(1 for v in vals if v == 1.0)
        pct = correct / len(vals) * 100
        table.add_row(route, str(correct), str(len(vals)), f"{pct:.0f}%")
        total_correct += correct
        total_cases += len(vals)
        seen.add(route)

    for route, vals in routing_breakdown.items():
        if route in seen:
            continue
        correct = sum(1 for v in vals if v == 1.0)
        pct = correct / len(vals) * 100
        table.add_row(route, str(correct), str(len(vals)), f"{pct:.0f}%")
        total_correct += correct
        total_cases += len(vals)

    table.add_section()
    overall = total_correct / total_cases * 100 if total_cases else 0.0
    table.add_row(
        "[bold]TOTAL[/bold]",
        str(total_correct),
        str(total_cases),
        f"[bold]{overall:.1f}%[/bold]",
    )
    console.print(table)


# ── Entry point ───────────────────────────────────────────────────────────────
def main() -> int:
    parser = argparse.ArgumentParser(
        description="Project Thoth v2 evaluator — mirrors teacher's benchmark structure"
    )
    parser.add_argument("--cases",          type=Path, default=TEST_CASES_V2,
                        help="Test-case JSON file (default: test_cases_v2.json)")
    parser.add_argument("--skip-semantic",  action="store_true",
                        help="Skip LLM semantic judge (deterministic metrics only)")
    parser.add_argument("--skip-caps",      action="store_true",
                        help="Skip E2E capability check (caps 1–5)")
    parser.add_argument("--setup-fixtures", action="store_true",
                        help="Create/reuse SME profiles and approved KB fixtures")
    parser.add_argument("--fixture-limit",  type=int, default=None)
    parser.add_argument("--preflight",      action="store_true",
                        help="Run persistence preflight before evaluating")
    parser.add_argument("--preflight-only", action="store_true",
                        help="Run setup/preflight only, then exit")
    parser.add_argument("--save",           action="store_true",
                        help="Save results JSON to results/eval_v2_<timestamp>.json")
    args = parser.parse_args()

    console = Console()
    client  = make_client()

    # ── Fixture setup ─────────────────────────────────────────────────────────
    if args.setup_fixtures:
        console.rule("[bold cyan]Fixture setup")
        setup = FixtureSetup(
            client, progress=lambda m: console.print(f"[dim]{m}[/dim]")
        ).setup(limit=args.fixture_limit)
        console.print(
            "[green]Fixtures ready[/green] "
            f"(SMEs created={setup.smes_created}, reused={setup.smes_reused}; "
            f"KB created={setup.entries_created}, reused={setup.entries_reused})"
        )

    # ── Persistence preflight ─────────────────────────────────────────────────
    if args.preflight or args.preflight_only:
        console.rule("[bold cyan]Persistence preflight")
        pf = PersistencePreflight(client).run()
        if pf["ok"]:
            console.print(
                f"[green]Preflight passed[/green] "
                f"(SMEs={pf.get('sme_count')}, entries={pf.get('approved_count')})"
            )
        else:
            console.print(f"[red]Preflight FAILED[/red]: {pf['reason']}")
            return 1
    if args.preflight_only:
        return 0

    # ── Capability check (caps 1–5) ───────────────────────────────────────────
    checker = CapabilityChecker(client)
    if not args.skip_caps:
        checker.run(console)

    # ── Load test cases ───────────────────────────────────────────────────────
    with args.cases.open("r", encoding="utf-8") as fh:
        test_cases: list[dict[str, Any]] = json.load(fh)
    if not isinstance(test_cases, list):
        console.print(f"[red]Error: {args.cases.name} must contain a JSON array[/red]")
        return 1

    console.rule(f"[bold blue]Running {len(test_cases)} cases  ·  {args.cases.name}")

    # ── Evaluators ────────────────────────────────────────────────────────────
    deterministic = DeterministicEvaluator()
    semantic = None
    if not args.skip_semantic:
        from thoth_eval.semantic import SemanticEvaluator
        semantic = SemanticEvaluator()

    # ── Main Q&A loop ─────────────────────────────────────────────────────────
    totals: list[float]                         = []
    action_breakdown: dict[str, list[float]]   = defaultdict(list)
    routing_breakdown: dict[str, list[float]]  = defaultdict(list)
    all_case_results: list[dict[str, Any]]     = []

    for idx, test_case in enumerate(test_cases, start=1):
        console.rule(f"[bold blue]Case {idx}/{len(test_cases)}: {test_case['test_id']}")
        agent_resp   = call_agent(test_case["query"], client)
        det_result   = deterministic.evaluate(test_case, agent_resp)

        if semantic:
            sem_result = semantic.evaluate(test_case, agent_resp)
            raw_scores, raw_reasons = merge_scores(det_result, sem_result)
        else:
            raw_scores  = dict(det_result.scores)
            raw_reasons = dict(det_result.reasons)
            for metric, default_val in SEMANTIC_METRIC_DEFAULTS.items():
                raw_scores.setdefault(metric, default_val)
                raw_reasons.setdefault(metric, "Semantic judge skipped.")

        scores, reasons = adapt_semantic_scores(raw_scores, raw_reasons)
        card = TeacherScorecard(scores, reasons)
        render_scorecard(console, test_case, card)

        total  = card.total_points()
        totals.append(total)
        fc_ok  = scores.get("Functional Capability Pass Rate", 0.0)

        action_breakdown[test_case.get("expected_action", "UNKNOWN")].append(fc_ok)
        if test_case.get("routing_category"):
            routing_breakdown[test_case["routing_category"]].append(fc_ok)

        all_case_results.append({
            "test_id":          test_case["test_id"],
            "expected_action":  test_case.get("expected_action"),
            "actual_action":    agent_resp["action"],
            "routing_category": test_case.get("routing_category"),
            "total_points":     round(total, 4),
            "scores":           {k: round(v, 4) for k, v in scores.items()},
        })

    # ── Fill caps 6–8 from Q&A results ───────────────────────────────────────
    def _pass_rate(key: str) -> float:
        vals = action_breakdown.get(key, [])
        return sum(vals) / len(vals) if vals else 0.0

    if not args.skip_caps:
        route_sme_rate   = _pass_rate("ROUTE_SME")
        route_admin_rate = _pass_rate("ROUTE_ADMIN")
        checker.set_qa_caps(
            cap6_ok=_pass_rate("ANSWER") > 0.5,
            cap7_ok=_pass_rate("CLARIFY") > 0.5,
            cap8_ok=(route_sme_rate + route_admin_rate) / 2 > 0.5,
        )

    # ── Summary ───────────────────────────────────────────────────────────────
    console.rule("[bold magenta]Summary")
    average = sum(totals) / max(len(totals), 1)

    if not args.skip_caps:
        render_capability_table(console, checker.all_results())

    render_routing_by_sme(console, dict(routing_breakdown))

    action_table = Table(title="Functional Capability by action type", show_lines=True)
    action_table.add_column("Action",    style="bold")
    action_table.add_column("Pass",      justify="right")
    action_table.add_column("Total",     justify="right")
    action_table.add_column("Pass rate", justify="right", style="green")
    for action_type in ["ANSWER", "CLARIFY", "ROUTE_SME", "ROUTE_ADMIN"]:
        vals = action_breakdown.get(action_type, [])
        if not vals:
            continue
        passed = sum(1 for v in vals if v == 1.0)
        action_table.add_row(
            action_type, str(passed), str(len(vals)),
            f"{passed / len(vals) * 100:.0f}%",
        )
    console.print(action_table)

    console.print(
        f"\n[bold magenta]Average weighted score:[/bold magenta] {average:.2f}/100\n"
    )

    # ── Save results ──────────────────────────────────────────────────────────
    if args.save:
        RESULTS_DIR.mkdir(exist_ok=True)
        ts       = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
        out_path = RESULTS_DIR / f"eval_v2_{ts}.json"
        cap_snapshot: list[dict[str, Any]] = []
        if not args.skip_caps:
            for n, name, status, notes in checker.all_results():
                cap_snapshot.append({"cap": n, "name": name, "status": status, "notes": notes})
        out_data = {
            "timestamp":       ts,
            "test_cases_file": args.cases.name,
            "average_score":   round(average, 4),
            "capabilities":    cap_snapshot,
            "cases":           all_case_results,
        }
        with out_path.open("w", encoding="utf-8") as fh:
            json.dump(out_data, fh, indent=2, ensure_ascii=False)
        console.print(f"[dim]Results saved → {out_path}[/dim]")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
