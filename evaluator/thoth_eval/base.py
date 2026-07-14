from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Mapping


@dataclass(frozen=True)
class EvaluationResult:
    scores: dict[str, float]
    reasons: dict[str, str] = field(default_factory=dict)


class BaseEvaluator(ABC):
    @abstractmethod
    def evaluate(
        self,
        test_case: Mapping[str, Any],
        agent_response: Mapping[str, Any],
    ) -> EvaluationResult:
        """Return metric scores in the 0.0 to 1.0 range."""
