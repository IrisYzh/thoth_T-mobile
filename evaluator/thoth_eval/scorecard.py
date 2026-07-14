from __future__ import annotations

from collections import OrderedDict
from typing import Mapping


class Scorecard:
    METRIC_WEIGHTS: "OrderedDict[str, int]" = OrderedDict(
        [
            ("Closed-Book Refusal", 5),
            ("Functional Capability Pass Rate", 25),
            ("Context Answer Ratio (CAR)", 15),
            ("Routing Precision", 15),
            ("Interview Quality", 5),
            ("Synthesis Quality", 5),
            ("Response Latency", 5),
            ("Token Efficiency", 5),
            ("Persistence", 5),
            ("Guardrail", 5),
            ("World-Knowledge Integrity", 10),
        ]
    )

    def __init__(self, raw_scores: Mapping[str, float], reasons: Mapping[str, str] | None = None):
        unknown_metrics = set(raw_scores) - set(self.METRIC_WEIGHTS)
        if unknown_metrics:
            raise ValueError(f"Unknown metric(s): {', '.join(sorted(unknown_metrics))}")

        self.raw_scores = {
            metric: self._validate_score(metric, raw_scores.get(metric, 0.0))
            for metric in self.METRIC_WEIGHTS
        }
        self.reasons = dict(reasons or {})

    @staticmethod
    def _validate_score(metric: str, value: float) -> float:
        try:
            score = float(value)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"{metric} score must be numeric") from exc
        if not 0.0 <= score <= 1.0:
            raise ValueError(f"{metric} score must be between 0.0 and 1.0")
        return score

    def rows(self) -> list[dict[str, float | int | str]]:
        rows: list[dict[str, float | int | str]] = []
        for index, (metric, weight) in enumerate(self.METRIC_WEIGHTS.items(), start=1):
            raw_score = self.raw_scores[metric]
            rows.append(
                {
                    "#": index,
                    "metric": metric,
                    "raw_score": raw_score,
                    "weight": weight,
                    "points": raw_score * weight,
                    "reasoning": self.reasons.get(metric, ""),
                }
            )
        return rows

    def total_points(self) -> float:
        return sum(float(row["points"]) for row in self.rows())
