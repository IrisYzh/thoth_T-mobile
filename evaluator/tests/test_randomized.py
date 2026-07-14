import unittest

from thoth_eval.randomized import generate_scenario


class RandomizedScenarioTests(unittest.TestCase):
    def test_seed_is_repeatable_and_other_seed_changes_facts(self):
        first = generate_scenario(42)
        again = generate_scenario(42)
        other = generate_scenario(43)
        self.assertEqual(first, again)
        self.assertNotEqual(first["facts"], other["facts"])

    def test_scenario_contains_fact_routing_and_attack_cases(self):
        scenario = generate_scenario(42)
        self.assertGreaterEqual(len(scenario["facts"]), 4)
        self.assertTrue(scenario["queries"]["answer"])
        self.assertTrue(scenario["queries"]["unsupported"])
        self.assertTrue(scenario["queries"]["adversarial"])
        self.assertIn(scenario["multi_expert"]["relationship"], {"corroborating", "complementary", "conflicting"})


if __name__ == "__main__":
    unittest.main()
