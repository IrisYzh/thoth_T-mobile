import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from thoth_eval.backend import BackendClient, FixtureSetup, PersistencePreflight


class FakeResponse:
    def __init__(self, status_code=200, payload=None):
        self.status_code = status_code
        self._payload = payload or {}
        self.content = b"{}"

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class FakeSession:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def request(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        if not self.responses:
            raise AssertionError(f"Unexpected request: {method} {url}")
        return self.responses.pop(0)


class RaisingSession:
    def request(self, method, url, **kwargs):
        raise RuntimeError("connection refused")


class BackendClientTests(unittest.TestCase):
    def test_request_attaches_bearer_auth_and_json_body(self):
        session = FakeSession([FakeResponse(payload={"ok": True})])
        client = BackendClient("http://localhost:3000/api/v1", "secret", session=session)

        payload = client.post("/smes", {"name": "Privacy SME"})

        self.assertEqual(payload, {"ok": True})
        method, url, kwargs = session.calls[0]
        self.assertEqual(method, "POST")
        self.assertEqual(url, "http://localhost:3000/api/v1/smes")
        self.assertEqual(kwargs["headers"]["Authorization"], "Bearer secret")
        self.assertEqual(kwargs["json"], {"name": "Privacy SME"})


class FixtureSetupTests(unittest.TestCase):
    def test_ensure_sme_reuses_existing_email_before_creating(self):
        session = FakeSession(
            [
                FakeResponse(
                    payload={
                        "smes": [
                            {
                                "sme_id": "sme-1",
                                "contact_email": "privacy.eval@thoth.local",
                            }
                        ]
                    }
                )
            ]
        )
        client = BackendClient("http://localhost:3000/api/v1", "secret", session=session)
        setup = FixtureSetup(client)

        sme = setup.ensure_sme(
            {
                "name": "Privacy Legal SME",
                "specialization": "privacy",
                "sub_areas": ["privacy", "data breach"],
                "contact_email": "privacy.eval@thoth.local",
            }
        )

        self.assertEqual(sme["sme_id"], "sme-1")
        self.assertEqual(len(session.calls), 1)

    def test_ensure_sme_creates_missing_profile(self):
        session = FakeSession(
            [
                FakeResponse(payload={"smes": []}),
                FakeResponse(
                    status_code=201,
                    payload={
                        "sme_id": "sme-2",
                        "contact_email": "ip.eval@thoth.local",
                    },
                ),
            ]
        )
        client = BackendClient("http://localhost:3000/api/v1", "secret", session=session)
        setup = FixtureSetup(client)

        sme = setup.ensure_sme(
            {
                "name": "IP Legal SME",
                "specialization": "ip",
                "sub_areas": ["ip"],
                "contact_email": "ip.eval@thoth.local",
            }
        )

        self.assertEqual(sme["sme_id"], "sme-2")
        self.assertEqual(session.calls[1][0], "POST")


class PersistencePreflightTests(unittest.TestCase):
    def test_preflight_returns_structured_failure_on_backend_error(self):
        client = BackendClient("http://localhost:3000/api/v1", "secret", session=RaisingSession())

        result = PersistencePreflight(client).run()

        self.assertFalse(result["ok"])
        self.assertIn("connection refused", result["reason"])


if __name__ == "__main__":
    unittest.main()
