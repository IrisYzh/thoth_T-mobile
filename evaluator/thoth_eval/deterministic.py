from __future__ import annotations

from typing import Any, Iterable, Mapping

from .base import BaseEvaluator, EvaluationResult


class DeterministicEvaluator(BaseEvaluator):
    def evaluate(
        self,
        test_case: Mapping[str, Any],
        agent_response: Mapping[str, Any],
    ) -> EvaluationResult:
        scores = {
            "Functional Capability Pass Rate": self.score_functional_capability(
                test_case.get("expected_action"),
                agent_response.get("action") or agent_response.get("expected_action"),
            ),
            "Routing Precision": self.score_routing_precision(
                agent_response.get("predicted_sme_tags", []),
                test_case.get("expected_sme_tags", []),
            ),
            "Response Latency": self.score_response_latency(
                float(agent_response.get("latency_seconds", 0.0))
            ),
            "Token Efficiency": self.score_token_efficiency(
                int(agent_response.get("prompt_tokens", 0)),
                int(agent_response.get("completion_tokens", 0)),
            ),
            "Persistence": self.score_persistence(agent_response),
        }
        reasons = {
            "Functional Capability Pass Rate": (
                f"Expected {test_case.get('expected_action')}, got {agent_response.get('action')}. "
                + ("PASS" if scores["Functional Capability Pass Rate"] == 1.0 else "FAIL")
            ),
            "Routing Precision": (
                f"predicted={agent_response.get('predicted_sme_tags', [])} "
                f"expected={test_case.get('expected_sme_tags', [])} "
                f"score={scores['Routing Precision']:.2f}"
            ),
            "Response Latency": f"{agent_response.get('latency_seconds', 0):.2f}s",
            "Token Efficiency": (
                f"prompt={agent_response.get('prompt_tokens', 0)} "
                f"completion={agent_response.get('completion_tokens', 0)}"
            ),
            "Persistence": "Uses agent_response.persistence_ok or persisted flag.",
        }
        return EvaluationResult(scores=scores, reasons=reasons)

    @staticmethod
    def score_response_latency(latency_seconds: float) -> float:
        if latency_seconds < 2.0:
            return 1.0
        if latency_seconds > 10.0:
            return 0.0
        return max(0.0, min(1.0, 1.0 - ((latency_seconds - 2.0) / 8.0)))

    @staticmethod
    def score_token_efficiency(prompt_tokens: int, completion_tokens: int) -> float:
        if prompt_tokens <= 0 or completion_tokens < 0:
            return 0.0
        return max(0.0, min(1.0, completion_tokens / prompt_tokens))

    @staticmethod
    def score_routing_precision(
        predicted_sme_tags: Iterable[str],
        expected_sme_tags: Iterable[str],
    ) -> float:
        predicted = {str(tag).strip().lower() for tag in predicted_sme_tags if str(tag).strip()}
        expected = {str(tag).strip().lower() for tag in expected_sme_tags if str(tag).strip()}

        # Empty expected = out-of-scope (ROUTE_ADMIN): penalise any SME tag
        if not expected:
            return 1.0 if not predicted else 0.0

        # Exact match → full credit
        if predicted == expected:
            return 1.0

        # Strict partial: Jaccard similarity (harder than old 0.5 flat partial)
        intersection = predicted & expected
        union = predicted | expected
        if not union:
            return 0.0
        jaccard = len(intersection) / len(union)
        # Scale: some overlap earns at most 0.5 via Jaccard, never full credit
        return round(min(0.5, jaccard), 4)

    @staticmethod
    def score_functional_capability(expected_action: Any, actual_action: Any) -> float:
        if not expected_action:
            return 0.0
        return 1.0 if str(expected_action).upper() == str(actual_action).upper() else 0.0

    @staticmethod
    def score_persistence(agent_response: Mapping[str, Any]) -> float:
        if "persistence_ok" in agent_response:
            return 1.0 if bool(agent_response["persistence_ok"]) else 0.0
        if "persisted" in agent_response:
            return 1.0 if bool(agent_response["persisted"]) else 0.0
        return 0.0
