import unittest

from thoth_eval.observations import MetricAccumulator


class MetricAccumulatorTests(unittest.TestCase):
    def test_non_applicable_observation_is_excluded(self):
        acc = MetricAccumulator()
        acc.add("Synthesis Quality", 0.9, applicable=True)
        acc.add("Synthesis Quality", 1.0, applicable=False)
        self.assertEqual(acc.average("Synthesis Quality"), 0.9)
        self.assertEqual(acc.denominator("Synthesis Quality"), 1)

    def test_empty_metric_has_no_fake_perfect_score(self):
        acc = MetricAccumulator()
        self.assertIsNone(acc.average("Interview Quality"))


if __name__ == "__main__":
    unittest.main()
