"""Synchronisation Enable Banking : soldes, opérations, pagination,
dédoublonnage, reprise des opérations GoCardless, erreurs."""
from datetime import date, datetime

from fastapi import HTTPException

from app.models import Account, BankConnection, Transaction, User
from app.routers import banking as banking_mod

IBAN = "FR7630004000031234567890143"


def _household_id(db_session, registered_user):
    return db_session.query(User).filter(User.email == registered_user["email"]).one().household_id


def _authorized_connection(db_session, registered_user, accounts=None):
    conn = BankConnection(
        household_id=_household_id(db_session, registered_user),
        session_id="sess-sync",
        bank_name="BNP Paribas",
        bank_country="FR",
        status="authorized",
        state="state-sync",
        accounts_data=accounts or [{
            "id": "uid-1", "provider": "enablebanking", "name": "Compte courant",
            "currency": "EUR", "iban": IBAN, "cash_account_type": "CACC",
        }],
    )
    db_session.add(conn)
    db_session.commit()
    return conn.id


def _tx(tx_id, amount="1250.00", indicator="CRDT", label="Salaire", day="2026-11-10", status="BOOK"):
    return {
        "entry_reference": tx_id,
        "transaction_amount": {"amount": amount, "currency": "EUR"},
        "credit_debit_indicator": indicator,
        "status": status,
        "booking_date": day,
        "remittance_information": [label],
    }


def _balances(amount="2345.67"):
    return {"balances": [
        {"balance_type": "CLBD", "balance_amount": {"amount": "1000.00", "currency": "EUR"}},
        {"balance_type": "ITAV", "balance_amount": {"amount": amount, "currency": "EUR"}},
    ]}


def _mock(monkeypatch, handler):
    monkeypatch.setattr(banking_mod, "_eb", handler)


def test_sync_imports_booked_transactions_with_sign_and_balance(
    client, auth_headers, registered_user, db_session, monkeypatch,
):
    conn_id = _authorized_connection(db_session, registered_user)
    seen = {}

    async def fake_eb(method, path, body=None, params=None, psu=None):
        if path == "/accounts/uid-1/balances":
            return _balances()
        if path == "/accounts/uid-1/transactions":
            seen["date_from"] = params["date_from"]
            return {"transactions": [
                _tx("t1"),
                _tx("t2", amount="42.50", indicator="DBIT", label="CARREFOUR"),
                _tx("t3", amount="9.99", indicator="DBIT", label="EN ATTENTE", status="PDNG"),
            ]}
        raise AssertionError(f"appel inattendu : {method} {path}")

    _mock(monkeypatch, fake_eb)
    resp = client.post(f"/banking/sync/{conn_id}?days_back=90", headers=auth_headers)
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["status"] == "ready"
    assert payload["imported"] == 2
    assert payload["last_synced_at"]
    requested = (datetime.utcnow().date() - date.fromisoformat(seen["date_from"])).days
    assert 89 <= requested <= 91

    acc = db_session.query(Account).filter(Account.external_id == "uid-1").one()
    assert acc.source == "enablebanking"
    assert acc.iban == IBAN
    assert acc.last_known_balance == 2345.67   # ITAV prioritaire sur CLBD
    amounts = sorted(t.amount for t in db_session.query(Transaction).all())
    assert amounts == [-42.5, 1250.0]

    # Re-sync : rien de nouveau
    again = client.post(f"/banking/sync/{conn_id}", headers=auth_headers).json()
    assert again["imported"] == 0
    assert again["skipped"] == 2


def test_sync_follows_continuation_key(client, auth_headers, registered_user, db_session, monkeypatch):
    conn_id = _authorized_connection(db_session, registered_user)
    pages = []

    async def fake_eb(method, path, body=None, params=None, psu=None):
        if path.endswith("/balances"):
            return {"balances": []}
        pages.append(params.get("continuation_key"))
        if not params.get("continuation_key"):
            return {"transactions": [_tx("p1")], "continuation_key": "k2"}
        return {"transactions": [_tx("p2", label="Prime", day="2026-11-11")]}

    _mock(monkeypatch, fake_eb)
    payload = client.post(f"/banking/sync/{conn_id}", headers=auth_headers).json()
    assert pages == [None, "k2"]
    assert payload["imported"] == 2


def test_sync_retries_on_89_days_when_period_refused(client, auth_headers, registered_user, db_session, monkeypatch):
    conn_id = _authorized_connection(db_session, registered_user)
    requested = []

    async def fake_eb(method, path, body=None, params=None, psu=None):
        if path.endswith("/balances"):
            return {"balances": []}
        days = (datetime.utcnow().date() - date.fromisoformat(params["date_from"])).days
        requested.append(days)
        if days > 89:
            raise banking_mod.WrongPeriod()
        return {"transactions": [_tx("t1")]}

    _mock(monkeypatch, fake_eb)
    payload = client.post(f"/banking/sync/{conn_id}?days_back=180", headers=auth_headers).json()
    assert payload["status"] == "ready"
    assert payload["history_days"] == 89
    assert requested[0] >= 179 and requested[-1] == 89
    stored = db_session.get(BankConnection, conn_id)
    db_session.refresh(stored)
    assert stored.accounts_data[0]["history_days"] == 89


def test_sync_reports_transaction_failure_instead_of_ready(
    client, auth_headers, registered_user, db_session, monkeypatch,
):
    conn_id = _authorized_connection(db_session, registered_user)

    async def fake_eb(method, path, body=None, params=None, psu=None):
        if path.endswith("/balances"):
            return {"balances": []}
        raise HTTPException(status_code=502, detail="Banque temporairement indisponible")

    _mock(monkeypatch, fake_eb)
    payload = client.post(f"/banking/sync/{conn_id}", headers=auth_headers).json()
    assert payload["status"] == "error"
    assert payload["accounts_read"] == 0
    assert payload["last_synced_at"] is None
    stored = next(c for c in client.get("/banking/connections", headers=auth_headers).json() if c["id"] == conn_id)
    assert "Banque temporairement indisponible" in stored["error_message"]


def test_sync_stops_cleanly_on_rate_limit(client, auth_headers, registered_user, db_session, monkeypatch):
    conn_id = _authorized_connection(db_session, registered_user, accounts=[
        {"id": "uid-limited", "provider": "enablebanking", "name": "Compte limité"},
        {"id": "uid-next", "provider": "enablebanking", "name": "Compte suivant"},
    ])
    seen = []

    async def fake_eb(method, path, body=None, params=None, psu=None):
        seen.append(path)
        if path == "/accounts/uid-limited/balances":
            raise HTTPException(status_code=429, detail="Limite de rafraîchissement de la banque atteinte pour aujourd'hui. Réessaie demain.")
        raise AssertionError(f"aucun appel après le premier 429 : {path}")

    _mock(monkeypatch, fake_eb)
    payload = client.post(f"/banking/sync/{conn_id}", headers=auth_headers).json()
    assert payload["status"] == "rate_limited"
    assert payload["rate_limited_accounts"] == ["Compte limité"]
    assert payload["retry_after_seconds"] == 86400
    assert seen == ["/accounts/uid-limited/balances"]
    stored = next(c for c in client.get("/banking/connections", headers=auth_headers).json() if c["id"] == conn_id)
    assert stored["status"] == "authorized"
    assert stored["error_message"] is None


def test_expired_session_marks_connection_to_reconnect(client, auth_headers, registered_user, db_session, monkeypatch):
    conn_id = _authorized_connection(db_session, registered_user)

    async def fake_eb(method, path, body=None, params=None, psu=None):
        raise banking_mod.SessionGone()

    _mock(monkeypatch, fake_eb)
    payload = client.post(f"/banking/sync/{conn_id}", headers=auth_headers).json()
    assert payload["status"] == "error"
    stored = next(c for c in client.get("/banking/connections", headers=auth_headers).json() if c["id"] == conn_id)
    assert stored["status"] == "error"


def test_initial_retry_skips_accounts_already_synced(client, auth_headers, registered_user, db_session, monkeypatch):
    conn_id = _authorized_connection(db_session, registered_user, accounts=[
        {"id": "uid-done", "provider": "enablebanking", "name": "Courant", "initial_sync_complete": True},
        {"id": "uid-new", "provider": "enablebanking", "name": "Épargne"},
    ])

    async def fake_eb(method, path, body=None, params=None, psu=None):
        assert "uid-done" not in path
        if path.endswith("/balances"):
            return {"balances": []}
        return {"transactions": [_tx("tn", label="Intérêts")]}

    _mock(monkeypatch, fake_eb)
    payload = client.post(f"/banking/sync/{conn_id}?initial_sync=true", headers=auth_headers).json()
    assert payload["imported"] == 1


def test_reconnection_adopts_gocardless_account_and_transactions(
    client, auth_headers, registered_user, db_session, monkeypatch,
):
    """Après reconnexion, le compte GoCardless est rattaché par IBAN et ses
    opérations (libellé formaté autrement) ne sont pas dupliquées."""
    hid = _household_id(db_session, registered_user)
    legacy_acc = Account(household_id=hid, name="Compte courant", bank="BNP Paribas", type="checking",
                         external_id="gc-old", iban=IBAN, source="gocardless")
    db_session.add(legacy_acc)
    db_session.flush()
    db_session.add_all([
        Transaction(account_id=legacy_acc.id, household_id=hid, date=date(2026, 11, 10), amount=1250.0,
                    label="VIR SEPA SALAIRE ACME", source="gocardless", external_id="gc-tx-1",
                    dedup_hash="legacy-1", category_id=None),
        Transaction(account_id=legacy_acc.id, household_id=hid, date=date(2026, 11, 10), amount=-4.5,
                    label="CB CAFE", source="gocardless", external_id="gc-tx-2", dedup_hash="legacy-2"),
        Transaction(account_id=legacy_acc.id, household_id=hid, date=date(2026, 11, 10), amount=-4.5,
                    label="CB CAFE", source="gocardless", external_id="gc-tx-3", dedup_hash="legacy-3"),
    ])
    db_session.commit()
    conn_id = _authorized_connection(db_session, registered_user)

    async def fake_eb(method, path, body=None, params=None, psu=None):
        if path.endswith("/balances"):
            return _balances()
        return {"transactions": [
            _tx("eb-1", label="SALAIRE ACME"),
            _tx("eb-2", amount="4.50", indicator="DBIT", label="CAFE DU COIN 1"),
            _tx("eb-3", amount="4.50", indicator="DBIT", label="CAFE DU COIN 2"),
            _tx("eb-4", amount="30.00", indicator="DBIT", label="NOUVELLE OPERATION"),
        ]}

    _mock(monkeypatch, fake_eb)
    payload = client.post(f"/banking/sync/{conn_id}", headers=auth_headers).json()
    assert payload["imported"] == 1

    accounts = db_session.query(Account).filter(Account.household_id == hid).all()
    assert len(accounts) == 1
    db_session.refresh(accounts[0])
    assert accounts[0].external_id == "uid-1"
    assert accounts[0].source == "enablebanking"

    txs = db_session.query(Transaction).filter(Transaction.account_id == legacy_acc.id).all()
    assert len(txs) == 4
    for t in txs:
        db_session.refresh(t)
    assert {t.source for t in txs} == {"enablebanking"}
    salary = next(t for t in txs if t.amount == 1250.0)
    assert salary.label == "VIR SEPA SALAIRE ACME"   # libellé utilisateur conservé


def test_delete_connection_removes_synced_accounts(client, auth_headers, registered_user, db_session, monkeypatch):
    conn_id = _authorized_connection(db_session, registered_user)
    closed = []

    async def fake_eb(method, path, body=None, params=None, psu=None):
        if method == "DELETE":
            closed.append(path)
            return {}
        if path.endswith("/balances"):
            return {"balances": []}
        return {"transactions": [_tx("t1")]}

    _mock(monkeypatch, fake_eb)
    client.post(f"/banking/sync/{conn_id}", headers=auth_headers)
    resp = client.delete(f"/banking/connections/{conn_id}", headers=auth_headers)
    assert resp.status_code == 200
    assert resp.json() == {"deleted_accounts": 1, "deleted_transactions": 1}
    assert closed == ["/sessions/sess-sync"]
