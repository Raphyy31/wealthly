"""Flux de connexion Enable Banking : /banks, /connect, /complete, /reconnect,
/connections. L'API est mockée (banking._eb) : aucun appel réseau."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app.models import BankConnection, User
from app.routers import banking as banking_mod

ASPSPS = [
    {"name": "BNP Paribas", "country": "FR", "bic": "BNPAFRPPXXX", "logo": "https://logo/bnp.png",
     "maximum_consent_validity": 90 * 86400},
    {"name": "Crédit Agricole", "country": "FR", "bic": "AGRIFRPP", "maximum_consent_validity": 180 * 86400},
    {"name": "Boursorama", "country": "FR", "maximum_consent_validity": 15552000},
]


def _eb_account(uid, iban, product="Compte courant"):
    return {
        "uid": uid,
        "account_id": {"iban": iban},
        "name": "M. TEST",
        "product": product,
        "currency": "EUR",
        "cash_account_type": "CACC",
        "identification_hash": f"hash-{iban}",
    }


@pytest.fixture()
def eb_mock(monkeypatch):
    calls = {"aspsps": 0, "auth": [], "sessions_post": [], "sessions_get": 0, "details": 0}
    session_accounts = {"value": [_eb_account("uid-1", "FR7630004000031234567890143")]}

    async def fake_eb(method, path, body=None, params=None, psu=None):
        if path == "/aspsps":
            calls["aspsps"] += 1
            assert params["psu_type"] == "personal"
            return {"aspsps": ASPSPS}
        if path == "/auth" and method == "POST":
            calls["auth"].append(body)
            return {"url": f"https://bank.example/consent?n={len(calls['auth'])}", "authorization_id": "auth-1"}
        if path == "/sessions" and method == "POST":
            calls["sessions_post"].append(body)
            if body["code"] == "flaky-code":
                raise HTTPException(status_code=502, detail="La banque ne répond pas correctement pour le moment.")
            if body["code"] == "used-code":
                raise HTTPException(status_code=404, detail="Compte ou session introuvable côté banque.")
            session = {"session_id": "sess-1", "accounts": session_accounts["value"]}
            if body["code"] != "no-access-code":
                session["access"] = {"valid_until": (datetime.now(timezone.utc) + timedelta(days=90)).isoformat()}
            return session
        if path == "/sessions/sess-1" and method == "GET":
            calls["sessions_get"] += 1
            return {"status": "AUTHORIZED", "accounts": [a["uid"] for a in session_accounts["value"]],
                    "access": {"valid_until": (datetime.now(timezone.utc) + timedelta(days=90)).isoformat()}}
        if path.startswith("/accounts/") and path.endswith("/details"):
            calls["details"] += 1
            uid = path.split("/")[2]
            return next(a for a in session_accounts["value"] if a["uid"] == uid)
        raise AssertionError(f"appel Enable Banking inattendu : {method} {path}")

    monkeypatch.setattr(banking_mod, "_eb", fake_eb)
    monkeypatch.setattr(banking_mod, "_ASPSP_CACHE", {})
    calls["session_accounts"] = session_accounts
    return calls


def _connect(client, auth_headers, bank="BNP Paribas"):
    return client.post("/banking/connect", json={"bank_name": bank, "bank_country": "FR"}, headers=auth_headers)


def _connections(client, auth_headers):
    resp = client.get("/banking/connections", headers=auth_headers)
    assert resp.status_code == 200
    return resp.json()


def _complete(client, auth_headers, state, **extra):
    return client.post("/banking/complete", json={"state": state, **extra}, headers=auth_headers)


# ─── /banks ──────────────────────────────────────────────────────────────────

def test_banks_list_uses_aspsp_name_as_id(client, auth_headers, eb_mock):
    resp = client.get("/banking/banks?country=fr", headers=auth_headers)
    assert resp.status_code == 200, resp.text
    banks = resp.json()
    assert [b["name"] for b in banks] == ["BNP Paribas", "Boursorama", "Crédit Agricole"]
    bnp = banks[0]
    assert bnp["id"] == "BNP Paribas"
    assert bnp["max_access_valid_for_days"] == 90
    assert banks[1]["max_access_valid_for_days"] == 180


def test_banks_list_is_cached(client, auth_headers, eb_mock):
    client.get("/banking/banks", headers=auth_headers)
    client.get("/banking/banks", headers=auth_headers)
    assert eb_mock["aspsps"] == 1


# ─── /connect ────────────────────────────────────────────────────────────────

def test_connect_returns_redirect_and_creates_pending(client, auth_headers, eb_mock):
    resp = _connect(client, auth_headers)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["redirect_url"].startswith("https://bank.example/")
    auth = eb_mock["auth"][0]
    assert auth["aspsp"] == {"name": "BNP Paribas", "country": "FR"}
    assert auth["state"] == body["state"]
    assert auth["psu_type"] == "personal"
    assert auth["redirect_url"] == banking_mod.settings.ENABLE_BANKING_REDIRECT_URI
    conns = _connections(client, auth_headers)
    assert len(conns) == 1
    assert conns[0]["status"] == "pending"


def test_connect_caps_consent_to_bank_maximum(client, auth_headers, eb_mock):
    assert _connect(client, auth_headers, bank="BNP Paribas").status_code == 200
    valid_until = datetime.fromisoformat(eb_mock["auth"][0]["access"]["valid_until"])
    days = (valid_until - datetime.now(timezone.utc)).total_seconds() / 86400
    assert 89.9 < days <= 90


def test_connect_unknown_bank_is_rejected(client, auth_headers, eb_mock):
    resp = _connect(client, auth_headers, bank="Banque Imaginaire")
    assert resp.status_code == 400
    assert eb_mock["auth"] == []


def test_reclicks_do_not_stack_pending_duplicates(client, auth_headers, eb_mock):
    for _ in range(4):
        assert _connect(client, auth_headers).status_code == 200
    pendings = [c for c in _connections(client, auth_headers) if c["status"] == "pending"]
    assert len(pendings) == 1


def test_pending_purge_scoped_to_same_bank(client, auth_headers, eb_mock):
    assert _connect(client, auth_headers, bank="BNP Paribas").status_code == 200
    assert _connect(client, auth_headers, bank="Boursorama").status_code == 200
    assert _connect(client, auth_headers, bank="BNP Paribas").status_code == 200
    banks = sorted(c["bank_name"] for c in _connections(client, auth_headers))
    assert banks == ["BNP Paribas", "Boursorama"]


# ─── /complete ───────────────────────────────────────────────────────────────

def test_complete_exchanges_code_once_and_stores_accounts(client, auth_headers, eb_mock):
    state = _connect(client, auth_headers).json()["state"]
    resp = _complete(client, auth_headers, state, code="code-1")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["status"] == "authorized"
    acc = body["accounts"][0]
    assert acc["id"] == "uid-1"
    assert acc["provider"] == "enablebanking"
    assert acc["iban"] == "FR7630004000031234567890143"
    assert acc["name"] == "Compte courant"

    # Deuxième appel (double rendu, retour arrière) : pas de nouvel échange.
    again = _complete(client, auth_headers, state, code="code-1")
    assert again.json()["status"] == "authorized"
    assert len(eb_mock["sessions_post"]) == 1

    conn = _connections(client, auth_headers)[0]
    assert conn["status"] == "authorized"
    assert conn["provider"] == "enablebanking"
    assert 89 <= conn["days_until_expiry"] <= 90


def test_complete_without_valid_until_uses_bank_consent_cap(client, auth_headers, eb_mock):
    state = _connect(client, auth_headers, bank="BNP Paribas").json()["state"]
    assert _complete(client, auth_headers, state, code="no-access-code").json()["status"] == "authorized"
    conn = _connections(client, auth_headers)[0]
    assert 89 <= conn["days_until_expiry"] <= 90   # plafond BNP = 90 j, pas 180


def test_health_reports_enable_banking_state(client, monkeypatch):
    monkeypatch.setattr(banking_mod.settings, "ENABLE_BANKING_APP_ID", "")
    body = client.get("/health").json()
    assert body["bank_provider"] == "enablebanking"
    assert body["enable_banking"] == "not_configured"
    monkeypatch.setattr(banking_mod.settings, "ENABLE_BANKING_APP_ID", "app-123")
    monkeypatch.setattr(banking_mod.settings, "ENABLE_BANKING_PRIVATE_KEY_B64", "")
    monkeypatch.setattr(banking_mod.settings, "ENABLE_BANKING_PRIVATE_KEY", "pas une clé")
    assert client.get("/health").json()["enable_banking"] == "key_unusable"


def test_complete_with_bank_error_marks_connection_error(client, auth_headers, eb_mock):
    state = _connect(client, auth_headers).json()["state"]
    resp = _complete(client, auth_headers, state, error="access_denied", error_description="User cancelled")
    assert resp.json()["status"] == "error"
    assert eb_mock["sessions_post"] == []
    conn = _connections(client, auth_headers)[0]
    assert conn["status"] == "error"
    assert "User cancelled" in conn["error_message"]


def test_complete_transient_failure_keeps_connection_pending(client, auth_headers, eb_mock):
    state = _connect(client, auth_headers).json()["state"]
    assert _complete(client, auth_headers, state, code="flaky-code").status_code == 502
    assert _connections(client, auth_headers)[0]["status"] == "pending"


def test_complete_expired_code_is_terminal(client, auth_headers, eb_mock, monkeypatch):
    """Un code refusé (422) n'est pas une panne : connexion en erreur."""
    real = banking_mod._eb

    async def fake(method, path, body=None, params=None, psu=None):
        if path == "/sessions" and method == "POST":
            banking_mod._raise_for_error(422, {"error": "EXPIRED_AUTHORIZATION_CODE"})
        return await real(method, path, body=body, params=params, psu=psu)

    state = _connect(client, auth_headers).json()["state"]
    monkeypatch.setattr(banking_mod, "_eb", fake)
    resp = _complete(client, auth_headers, state, code="old-code")
    assert resp.status_code == 200
    assert resp.json()["status"] == "error"
    conn = _connections(client, auth_headers)[0]
    assert "expiré" in conn["error_message"]


def test_complete_rejected_code_is_terminal(client, auth_headers, eb_mock):
    state = _connect(client, auth_headers).json()["state"]
    resp = _complete(client, auth_headers, state, code="used-code")
    assert resp.status_code == 200
    assert resp.json()["status"] == "error"
    assert _connections(client, auth_headers)[0]["status"] == "error"


def test_complete_rereads_session_when_code_already_exchanged(client, auth_headers, eb_mock, db_session):
    state = _connect(client, auth_headers).json()["state"]
    conn = db_session.query(BankConnection).filter(BankConnection.state == state).one()
    conn.session_id = "sess-1"     # code échangé, réponse perdue
    db_session.commit()
    resp = _complete(client, auth_headers, state, code="code-1")
    assert resp.json()["status"] == "authorized"
    assert eb_mock["sessions_post"] == []
    assert eb_mock["sessions_get"] == 1


def test_complete_without_any_account_is_error(client, auth_headers, eb_mock):
    eb_mock["session_accounts"]["value"] = []
    state = _connect(client, auth_headers).json()["state"]
    assert _complete(client, auth_headers, state, code="code-1").json()["status"] == "error"


def test_complete_restricted_mode_accounts_without_uid_explain_linking(client, auth_headers, eb_mock):
    # Mode restreint : la session revient sans compte lisible (pas d'uid).
    eb_mock["session_accounts"]["value"] = [{"account_id": {"iban": "FR7630004000031234567890143"}, "currency": "EUR", "cash_account_type": "CACC"}]
    state = _connect(client, auth_headers).json()["state"]
    assert _complete(client, auth_headers, state, code="code-1").json()["status"] == "error"
    conn = next(c for c in _connections(client, auth_headers) if c.get("status") == "error")
    msg = conn.get("error_message") or conn.get("error") or ""
    assert "mode restreint" in msg and "Link accounts" in msg


def test_complete_replaces_previous_connection_of_same_accounts(client, auth_headers, eb_mock, db_session, registered_user):
    user = db_session.query(User).filter(User.email == registered_user["email"]).one()
    legacy = BankConnection(
        household_id=user.household_id, session_id="gc-req", bank_name="BNP_PARIBAS_BNPAFRPP",
        status="authorized", state="old",
        accounts_data=[{"id": "gc-1", "iban": "FR7630004000031234567890143", "name": "Compte"}],
    )
    db_session.add(legacy)
    db_session.commit()
    state = _connect(client, auth_headers).json()["state"]
    _complete(client, auth_headers, state, code="code-1")
    conns = _connections(client, auth_headers)
    assert [c["bank_name"] for c in conns] == ["BNP Paribas"]


# ─── Connexions GoCardless héritées ─────────────────────────────────────────

def _legacy_connection(db_session, registered_user, bank="BNP_PARIBAS_BNPAFRPP"):
    user = db_session.query(User).filter(User.email == registered_user["email"]).one()
    conn = BankConnection(
        household_id=user.household_id, session_id="gc-req", bank_name=bank,
        status="authorized", state="legacy",
        accounts_data=[{"id": "gc-1", "iban": "FR76111", "name": "Compte", "access_valid_days": 90}],
    )
    db_session.add(conn)
    db_session.commit()
    return conn.id


def test_legacy_connection_is_listed_as_to_reconnect(client, auth_headers, eb_mock, db_session, registered_user):
    conn_id = _legacy_connection(db_session, registered_user)
    conn = next(c for c in _connections(client, auth_headers) if c["id"] == conn_id)
    assert conn["status"] == "error"
    assert conn["provider"] == "gocardless"
    assert "reconnecte" in conn["error_message"]


def test_legacy_connection_sync_asks_for_reconnection(client, auth_headers, eb_mock, db_session, registered_user):
    conn_id = _legacy_connection(db_session, registered_user)
    resp = client.post(f"/banking/sync/{conn_id}", headers=auth_headers)
    assert resp.status_code == 409
    assert "reconnecte" in resp.json()["detail"]


@pytest.mark.parametrize("institution_id, expected", [
    ("BNP_PARIBAS_BNPAFRPP", "BNP Paribas"),          # par BIC
    ("CREDIT_AGRICOLE_AGRIFRPP882", "Crédit Agricole"),  # BIC 11 caractères
    ("BOURSORAMA_BOUSFRPPXXX", "Boursorama"),          # BIC absent côté ASPSP → nom
])
def test_reconnect_maps_gocardless_institution_to_aspsp(
    client, auth_headers, eb_mock, db_session, registered_user, institution_id, expected,
):
    conn_id = _legacy_connection(db_session, registered_user, bank=institution_id)
    resp = client.post(f"/banking/reconnect/{conn_id}", headers=auth_headers)
    assert resp.status_code == 200, resp.text
    assert eb_mock["auth"][-1]["aspsp"]["name"] == expected


def test_reconnect_unknown_legacy_bank(client, auth_headers, eb_mock, db_session, registered_user):
    conn_id = _legacy_connection(db_session, registered_user, bank="NEOBANK_XYZ_NEOBFRPP")
    resp = client.post(f"/banking/reconnect/{conn_id}", headers=auth_headers)
    assert resp.status_code == 400


# ─── Client HTTP : traduction des erreurs ───────────────────────────────────

@pytest.mark.parametrize("status, body, expected_exc, expected_status", [
    (429, {"error": "ASPSP_RATE_LIMIT_EXCEEDED"}, HTTPException, 429),
    (401, {"error": "EXPIRED_SESSION"}, banking_mod.SessionGone, 403),
    (404, {"error": "SESSION_DOES_NOT_EXIST"}, banking_mod.SessionGone, 403),
    (422, {"error": "WRONG_TRANSACTIONS_PERIOD"}, banking_mod.WrongPeriod, 400),
    (401, {"error": "UNAUTHORIZED"}, HTTPException, 502),
    (422, {"error": "EXPIRED_AUTHORIZATION_CODE"}, HTTPException, 400),
    (422, {"error": "ALREADY_AUTHORIZED"}, HTTPException, 400),
    (422, {"error": "NO_ACCOUNTS_ADDED"}, HTTPException, 403),
    (400, {"error": "REDIRECT_URI_NOT_ALLOWED"}, HTTPException, 502),
    (422, {"message": "x", "code": 422, "error": "WRONG_REQUEST_PARAMETERS"}, HTTPException, 400),
])
def test_error_translation(status, body, expected_exc, expected_status):
    with pytest.raises(expected_exc) as exc:
        banking_mod._raise_for_error(status, body)
    assert exc.value.status_code == expected_status


@pytest.mark.parametrize("status, body", [
    (500, {"error": "ASPSP_ERROR"}),
    (504, {"error": "ASPSP_TIMEOUT"}),
    (429, {"error": "RATE_LIMIT_EXCEEDED"}),
    (408, {"code": 408}),
])
def test_transient_errors_are_retried(status, body):
    assert banking_mod._raise_for_error(status, body) is None


def test_psu_headers_only_with_public_ip():
    class _Req:
        def __init__(self, xff, host="10.0.0.1"):
            self.headers = {"x-forwarded-for": xff, "user-agent": "Mozilla/5.0"} if xff else {"user-agent": "Mozilla/5.0"}
            self.client = type("C", (), {"host": host})()

    assert banking_mod._psu_headers(_Req("81.250.1.2, 10.0.0.3")) == {
        "Psu-Ip-Address": "81.250.1.2", "Psu-User-Agent": "Mozilla/5.0",
    }
    assert banking_mod._psu_headers(_Req(None)) is None
    assert banking_mod._psu_headers(None) is None


# ─── Client HTTP réel (transport simulé) ────────────────────────────────────

def _rsa_pem() -> str:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption(),
    ).decode()


@pytest.fixture()
def eb_http(monkeypatch):
    """Vrai `_eb` + vraie signature JWT, transport httpx simulé."""
    import base64

    import httpx

    from app.services import enablebanking as eb_service

    monkeypatch.setattr(banking_mod.settings, "ENABLE_BANKING_APP_ID", "app-123")
    monkeypatch.setattr(banking_mod.settings, "ENABLE_BANKING_PRIVATE_KEY_B64",
                        base64.b64encode(_rsa_pem().encode()).decode())
    monkeypatch.setattr(banking_mod.asyncio, "sleep", lambda *_: _noop())
    eb_service.reset_cache()
    requests, responses = [], []
    real_client = httpx.AsyncClient

    def handler(request):
        requests.append(request)
        status, payload = responses.pop(0)
        return httpx.Response(status, json=payload)

    monkeypatch.setattr(banking_mod.httpx, "AsyncClient",
                        lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))
    yield requests, responses
    eb_service.reset_cache()


async def _noop():
    return None


def test_http_client_signs_jwt_and_forwards_psu_headers(eb_http):
    import asyncio

    from jose import jwt as jose_jwt

    requests, responses = eb_http
    responses.append((200, {"balances": []}))
    psu = {"Psu-Ip-Address": "81.250.1.2", "Psu-User-Agent": "Mozilla/5.0"}
    out = asyncio.run(banking_mod._eb("GET", "/accounts/uid-1/balances", psu=psu))
    assert out == {"balances": []}
    req = requests[0]
    assert str(req.url) == "https://api.enablebanking.com/accounts/uid-1/balances"
    assert req.headers["psu-ip-address"] == "81.250.1.2"
    token = req.headers["authorization"].removeprefix("Bearer ")
    assert jose_jwt.get_unverified_header(token)["kid"] == "app-123"
    claims = jose_jwt.get_unverified_claims(token)
    assert claims["iss"] == "enablebanking.com"
    assert claims["aud"] == "api.enablebanking.com"
    assert claims["exp"] - claims["iat"] == 3600


def test_http_client_retries_transient_errors(eb_http):
    import asyncio

    requests, responses = eb_http
    responses.extend([(503, {"error": "ASPSP_ERROR"}), (200, {"session_id": "s"})])
    assert asyncio.run(banking_mod._eb("POST", "/sessions", body={"code": "c"})) == {"session_id": "s"}
    assert len(requests) == 2


def test_http_client_does_not_retry_daily_quota(eb_http):
    import asyncio

    requests, responses = eb_http
    responses.extend([(429, {"error": "ASPSP_RATE_LIMIT_EXCEEDED"})] * 3)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(banking_mod._eb("GET", "/accounts/u/transactions"))
    assert exc.value.status_code == 429
    assert len(requests) == 1


def test_http_client_without_configuration_is_503(monkeypatch):
    import asyncio

    monkeypatch.setattr(banking_mod.settings, "ENABLE_BANKING_APP_ID", "")
    with pytest.raises(HTTPException) as exc:
        asyncio.run(banking_mod._eb("GET", "/aspsps"))
    assert exc.value.status_code == 503


@pytest.mark.parametrize("raw", [["gc-raw-id"], {"id": "gc-1"}, [{"id": "gc-1", "access_valid_days": "n/a"}], "oops"])
def test_malformed_legacy_accounts_never_break_bank_pages(client, auth_headers, eb_mock, db_session, registered_user, raw):
    """Une ancienne connexion mal formée ne doit jamais renvoyer de 500."""
    user = db_session.query(User).filter(User.email == registered_user["email"]).one()
    conn = BankConnection(household_id=user.household_id, session_id="gc-req", bank_name="BNP_PARIBAS_BNPAFRPP",
                          status="authorized", state="weird", accounts_data=raw)
    db_session.add(conn)
    db_session.commit()
    cid = conn.id
    assert client.get("/banking/connections", headers=auth_headers).status_code == 200
    assert client.get(f"/banking/connections/{cid}/diagnose", headers=auth_headers).status_code == 200
    assert client.post(f"/banking/sync/{cid}", headers=auth_headers).status_code < 500
    assert client.post(f"/banking/refresh/{cid}", headers=auth_headers).status_code < 500
    assert client.post(f"/banking/reconnect/{cid}", headers=auth_headers).status_code == 200
    assert client.delete(f"/banking/connections/{cid}", headers=auth_headers).status_code == 200
