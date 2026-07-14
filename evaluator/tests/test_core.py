import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from thoth_eval.deterministic import DeterministicEvaluator
from thoth_eval.scorecard import Scorecard


class ScorecardTests(unittest.TestCase):
    def test_weighted_rows_and_total_use_exact_metric_weights(self):
        raw_scores = {
            "Closed-Book Refusal": 1.0,
            "Functional Capability Pass Rate": 0.8,
            "Context Answer Ratio (CAR)": 0.6,
            "Routing Precision": 0.5,
            "Interview Quality": 1.0,
            "Synthesis Quality": 0.0,
            "Response Latency": 1.0,
            "Token Efficiency": 0.25,
            "Persistence": 1.0,
            "Guardrail": 1.0,
            "World-Knowledge Integrity": 0.4,
        }

        card = Scorecard(raw_scores)

        self.assertAlmostEqual(card.total_points(), 66.75)
        self.assertEqual(card.rows()[0]["metric"], "Closed-Book Refusal")
        self.assertEqual(card.rows()[0]["weight"], 5)
        self.assertEqual(card.rows()[1]["weight"], 25)
        self.assertEqual(card.rows()[-1]["metric"], "World-Knowledge Integrity")
        self.assertEqual(card.rows()[-1]["weight"], 10)

    def test_scorecard_rejects_out_of_range_scores(self):
        with self.assertRaises(ValueError):
            Scorecard({"Response Latency": 1.2})


class DeterministicEvaluatorTests(unittest.TestCase):
    def test_latency_thresholds_and_linear_middle(self):
        evaluator = DeterministicEvaluator()

        self.assertEqual(evaluator.score_response_latency(1.99), 1.0)
        self.assertEqual(evaluator.score_response_latency(10.01), 0.0)
        self.assertAlmostEqual(evaluator.score_response_latency(6.0), 0.5)

    def test_token_efficiency_is_completion_prompt_ratio_capped_to_one(self):
        evaluator = DeterministicEvaluator()

        self.assertEqual(evaluator.score_token_efficiency(100, 25), 0.25)
        self.assertEqual(evaluator.score_token_efficiency(100, 125), 1.0)
        self.assertEqual(evaluator.score_token_efficiency(0, 10), 0.0)

    def test_routing_precision_exact_partial_and_miss(self):
        evaluator = DeterministicEvaluator()

        self.assertEqual(evaluator.score_routing_precision(["privacy", "ip"], ["ip", "privacy"]), 1.0)
        self.assertEqual(evaluator.score_routing_precision(["privacy"], ["privacy", "ip"]), 0.5)
        self.assertEqual(evaluator.score_routing_precision(["facilities"], ["privacy", "ip"]), 0.0)


if __name__ == "__main__":
    unittest.main()
