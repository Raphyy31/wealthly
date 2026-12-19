def test_every_response_has_a_request_reference(client):
    response = client.get("/health")

    assert response.status_code == 200
    request_id = response.headers.get("x-request-id")
    assert request_id
    assert len(request_id) == 12


def test_error_responses_also_have_a_request_reference(client):
    response = client.get("/route-that-does-not-exist")

    assert response.status_code == 404
    assert response.headers.get("x-request-id")


def test_health_db_reports_ok_on_working_database(client, db_engine, monkeypatch):
    import app.main as main_mod
    monkeypatch.setattr(main_mod, "engine", db_engine)   # base de test, tables créées
    body = client.get("/health/db").json()
    assert body["db"] == "ok"
    assert body["error_class"] is None


def test_db_error_classifier_never_leaks_raw_message():
    from app.main import _classify_db_error
    assert _classify_db_error(Exception('FATAL: Tenant or user not found')) == "supabase_paused_or_wrong_project"
    assert _classify_db_error(Exception('FATAL: password authentication failed for user "x"')) == "wrong_password"
    assert _classify_db_error(Exception("FATAL: remaining connection slots are reserved")) == "too_many_connections"
    assert _classify_db_error(Exception("something odd at host db.secret.example")) == "error"


def test_db_error_message_is_masked():
    from app.main import _sanitize_db_message
    raw = ('(psycopg2.OperationalError) connection to server at "aws-0-eu-west-3.pooler.supabase.com" '
           '(52.47.1.2), port 6543 failed: FATAL:  (ENOTFOUND) tenant/user postgres.abcdefghijkl not found\n'
           '(Background on this error at: https://sqlalche.me/e/20/e3q8)')
    out = _sanitize_db_message(Exception(raw))
    assert "supabase.com" not in out and "52.47" not in out and "abcdefghijkl" not in out
    assert "not found" in out and "6543" in out
