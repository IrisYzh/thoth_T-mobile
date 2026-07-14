import unittest

from thoth_eval.semantic import SemanticEvaluator, SEMANTIC_PROMPTS


class SemanticIntegrityTests(unittest.TestCase):
    def test_non_answer_cases_do_not_receive_automatic_perfect_scores(self):
        evaluator = SemanticEvaluator.__new__(SemanticEvaluator)
        evaluator._judge_all_metrics = lambda _case, _response: {
            metric: {"score": 0.25, "reasoning": "observed"}
            for metric in SEMANTIC_PROMPTS
        }

        result = evaluator.evaluate({"query": "Who owns this?"}, {"action": "ROUTE_SME"})

        self.assertEqual(result.scores["Interview Quality"], 0.25)
        self.assertEqual(result.scores["Synthesis Quality"], 0.25)


if __name__ == "__main__":
    unittest.main()
