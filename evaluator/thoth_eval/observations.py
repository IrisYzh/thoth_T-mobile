from __future__ import annotations

from collections import defaultdict


class MetricAccumulator:
    """Aggregate only observations that actually exercise a metric."""

    def __init__(self) -> None:
        self._scores: dict[str, list[float]] = defaultdict(list)

    def add(self, metric: str, score: float, applicable: bool = True) -> None:
        if not applicable:
            return
        numeric = float(score)
        if not 0.0 <= numeric <= 1.0:
            raise ValueError(f"{metric} score must be between 0.0 and 1.0")
        self._scores[metric].append(numeric)

    def average(self, metric: str) -> float | None:
        values = self._scores.get(metric, [])
        if not values:
            return None
        return sum(values) / len(values)

    def denominator(self, metric: str) -> int:
        return len(self._scores.get(metric, []))

    def averages(self) -> dict[str, float]:
        return {
            metric: sum(values) / len(values)
            for metric, values in self._scores.items()
            if values
        }
