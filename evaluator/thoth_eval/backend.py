from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable

try:
    import requests
except ImportError:  # pragma: no cover - exercised only in minimal envs
    requests = None


FIXTURE_SMES: list[dict[str, Any]] = [
    {
        "name": "Priya Raman - Privacy Legal SME",
        "specialization": "privacy",
        "sub_areas": ["privacy", "personal data", "data breach", "DPIA", "cross-border transfer"],
        "contact_email": "privacy.eval@thoth.local",
    },
    {
        "name": "Marcus Chen - Commercial Contracts SME",
        "specialization": "commercial_contracts",
        "sub_areas": ["vendor MSA", "limitation of liability", "indemnity", "security obligations"],
        "contact_email": "contracts.eval@thoth.local",
    },
    {
        "name": "Elena Torres - IP Legal SME",
        "specialization": "ip",
        "sub_areas": ["patent", "trademark", "algorithm", "trade secret", "license"],
        "contact_email": "ip.eval@thoth.local",
    },
    {
        "name": "Jordan Lee - Litigation SME",
        "specialization": "litigation",
        "sub_areas": ["subpoena", "threatened lawsuit", "demand letter", "settlement", "preservation"],
        "contact_email": "litigation.eval@thoth.local",
    },
    {
        "name": "Nadia Brooks - Employment Legal SME",
        "specialization": "employment",
        "sub_areas": ["termination", "policy violation", "employee leave", "accommodation", "HR approval"],
        "contact_email": "employment.eval@thoth.local",
    },
    {
        "name": "Owen Patel - Regulatory Legal SME",
        "specialization": "regulatory",
        "sub_areas": ["export control", "sanctions", "restricted hardware", "compliance filing"],
        "contact_email": "regulatory.eval@thoth.local",
    },
]


FIXTURE_KNOWLEDGE: list[dict[str, str]] = [
    {
        "email": "privacy.eval@thoth.local",
        "topic": "privacy",
        "marker": "EVAL_FIXTURE::privacy",
        "transcript": (
            "EVAL_FIXTURE::privacy\n"
            "A DPIA for customer analytics must describe the processing purpose, categories of personal data, "
            "lawful basis, retention period, access controls, risk assessment, mitigation plan, and privacy SME "
            "approval before launch. The Privacy SME owns urgent personal data breach notification review and "
            "determines regulator, customer, and contractual notice obligations. For vague data questions, ask "
            "whether the user means customer personal data, employee data, vendor data, retention, breach response, "
            "or cross-border transfer."
        ),
    },
    {
        "email": "contracts.eval@thoth.local",
        "topic": "commercial_contracts",
        "marker": "EVAL_FIXTURE::commercial_contracts",
        "transcript": (
            "EVAL_FIXTURE::commercial_contracts\n"
            "Vendor MSAs need Legal review when the limitation of liability is uncapped, excludes confidentiality "
            "or data breach claims, is below twelve months of fees, or conflicts with security or insurance "
            "requirements. Commercial Contracts owns MSA legal terms. Privacy joins review when the vendor accesses "
            "personal data or has security obligations. For unclear contract questions, ask for contract type, "
            "counterparty, dollar value, data access, liability language, and non-standard terms."
        ),
    },
    {
        "email": "ip.eval@thoth.local",
        "topic": "ip",
        "marker": "EVAL_FIXTURE::ip",
        "transcript": (
            "EVAL_FIXTURE::ip\n"
            "Trademark watch notices are filed by sending the mark, jurisdiction, suspected infringing use, "
            "screenshots, and business owner contact to the IP SME. The IP SME logs the notice and confirms whether "
            "enforcement review is needed. The IP SME owns patent filing intake and pre-disclosure clearance for "
            "algorithms, inventions, and trade-secret-sensitive material."
        ),
    },
    {
        "email": "litigation.eval@thoth.local",
        "topic": "litigation",
        "marker": "EVAL_FIXTURE::litigation",
        "transcript": (
            "EVAL_FIXTURE::litigation\n"
            "Support must not respond directly to subpoenas. Preserve the request, record receipt time, avoid "
            "deleting related records, and route the subpoena to Litigation within one business day. Litigation "
            "owns threatened claims, demand letters, subpoenas, preservation notices, and settlement strategy."
        ),
    },
    {
        "email": "employment.eval@thoth.local",
        "topic": "employment",
        "marker": "EVAL_FIXTURE::employment",
        "transcript": (
            "EVAL_FIXTURE::employment\n"
            "Before termination for policy violations, managers must gather documentation, confirm prior coaching "
            "or warnings where applicable, check protected leave or accommodation status, and obtain Employment "
            "Legal and HR approval."
        ),
    },
    {
        "email": "regulatory.eval@thoth.local",
        "topic": "regulatory",
        "marker": "EVAL_FIXTURE::regulatory",
        "transcript": (
            "EVAL_FIXTURE::regulatory\n"
            "Regulatory Legal owns export control filings for restricted hardware, sanctions screening, and "
            "controlled technology transfers. Restricted encryption hardware questions should route to the "
            "Regulatory Legal SME for filing approval."
        ),
    },
]


@dataclass
class FixtureSetupResult:
    smes_created: int = 0
    smes_reused: int = 0
    entries_created: int = 0
    entries_reused: int = 0
    approved_entry_ids: list[str] = field(default_factory=list)


class BackendClient:
    def __init__(
        self,
        base_url: str,
        api_key: str,
        timeout_seconds: float = 60.0,
        session: Any | None = None,
    ):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout_seconds = timeout_seconds
        if session is not None:
            self.session = session
        elif requests is not None:
            self.session = requests.Session()
        else:
            raise RuntimeError("requests is required for BackendClient")

    def get(self, path: str) -> dict[str, Any]:
        return self.request("GET", path)

    def post(self, path: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        return self.request("POST", path, payload)

    def put(self, path: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        return self.request("PUT", path, payload)

    def request(self, method: str, path: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        response = self.session.request(
            method,
            f"{self.base_url}/{path.lstrip('/')}",
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            json=payload if payload is not None else {},
            timeout=self.timeout_seconds,
        )
        data = response.json() if getattr(response, "content", b"") else {}
        if getattr(response, "status_code", 200) >= 400:
            message = data.get("error") if isinstance(data, dict) else None
            raise RuntimeError(f"{method} {path} failed with HTTP {response.status_code}: {message or data}")
        return data


class FixtureSetup:
    def __init__(self, client: BackendClient, progress: Callable[[str], None] | None = None):
        self.client = client
        self.progress = progress or (lambda _message: None)

    def ensure_sme(self, spec: dict[str, Any]) -> dict[str, Any]:
        smes = self.client.get("/smes").get("smes", [])
        for sme in smes:
            if str(sme.get("contact_email", "")).lower() == spec["contact_email"].lower():
                return sme
        return self.client.post("/smes", spec)

    def find_approved_fixture_entry(self, marker: str) -> dict[str, Any] | None:
        entries = self.client.get("/knowledge?status=approved").get("entries", [])
        for entry in entries:
            content = str(entry.get("content") or "")
            if marker in content:
                return entry
        return None

    def create_approved_entry(self, sme_id: str, topic: str, transcript: str, marker: str) -> dict[str, Any]:
        interview = self.client.post(f"/smes/{sme_id}/interviews", {"topic": topic})
        interview_id = interview["interview_id"]
        self.client.post(f"/interviews/{interview_id}/turns", {"sme_response": transcript})
        entry = self.client.post(
            f"/smes/{sme_id}/knowledge/synthesize",
            {"interview_ids": [interview_id], "material_ids": [], "topic": topic},
        )
        entry_id = entry["entry_id"]
        existing_content = str(entry.get("content") or "")
        if marker not in existing_content:
            self.client.put(
                f"/knowledge/{entry_id}",
                {"content": f"{marker}\n{existing_content}".strip()},
            )
        self.client.post(f"/knowledge/{entry_id}/approve", {})
        self.client.post(f"/knowledge/{entry_id}/admin-approve", {})
        approved = self.client.get(f"/knowledge/{entry_id}")
        if approved.get("status") != "approved":
            raise RuntimeError(f"Expected approved fixture entry, got status={approved.get('status')}")
        return approved

    def setup(self, limit: int | None = None) -> FixtureSetupResult:
        result = FixtureSetupResult()
        by_email: dict[str, dict[str, Any]] = {}
        for spec in FIXTURE_SMES:
            before = self.client.get("/smes").get("smes", [])
            exists = any(
                str(sme.get("contact_email", "")).lower() == spec["contact_email"].lower()
                for sme in before
            )
            sme = self.ensure_sme(spec)
            by_email[spec["contact_email"]] = sme
            if exists:
                result.smes_reused += 1
                self.progress(f"Reused SME: {spec['contact_email']}")
            else:
                result.smes_created += 1
                self.progress(f"Created SME: {spec['contact_email']}")

        fixtures = FIXTURE_KNOWLEDGE[:limit] if limit else FIXTURE_KNOWLEDGE
        for fixture in fixtures:
            existing = self.find_approved_fixture_entry(fixture["marker"])
            if existing:
                result.entries_reused += 1
                result.approved_entry_ids.append(existing["entry_id"])
                self.progress(f"Reused approved KB fixture: {fixture['topic']}")
                continue

            sme = by_email[fixture["email"]]
            approved = self.create_approved_entry(
                sme_id=sme["sme_id"],
                topic=fixture["topic"],
                transcript=fixture["transcript"],
                marker=fixture["marker"],
            )
            result.entries_created += 1
            result.approved_entry_ids.append(approved["entry_id"])
            self.progress(f"Created approved KB fixture: {fixture['topic']}")

        return result


class PersistencePreflight:
    def __init__(self, client: BackendClient):
        self.client = client

    def run(self) -> dict[str, Any]:
        try:
            self.client.post("/system/reset", {})
            smes = self.client.get("/smes").get("smes", [])
            approved = self.client.get("/knowledge?status=approved").get("entries", [])
            if not smes:
                return {"ok": False, "reason": "No SME profiles found after reset."}
            if not approved:
                return {"ok": False, "reason": "No approved knowledge entries found after reset."}

            probe = self.client.post(
                "/query",
                {
                    "question": "What must be included in a DPIA before launching a customer analytics feature?",
                    "session_id": "eval-preflight-persistence",
                },
            )
            if probe.get("response_type") != "answer":
                return {
                    "ok": False,
                    "reason": f"Expected answer response_type from approved KB, got {probe.get('response_type')}.",
                    "probe": probe,
                }
            return {
                "ok": True,
                "reason": "SME profiles, approved KB entries, and query answer path survived reset.",
                "sme_count": len(smes),
                "approved_count": len(approved),
                "probe": probe,
            }
        except Exception as exc:
            return {"ok": False, "reason": str(exc)}
