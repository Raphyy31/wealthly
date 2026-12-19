"""La clé du rate limiter est l'IP réelle du client, pas celle du proxy."""
from starlette.requests import Request

from app.rate_limit import client_ip, limiter


def _req(xff=None, direct="10.0.0.7"):
    headers = [(b"x-forwarded-for", xff.encode())] if xff else []
    return Request({"type": "http", "headers": headers, "client": (direct, 1234), "method": "GET", "path": "/"})


def test_two_clients_behind_the_same_proxy_get_different_keys():
    a = client_ip(_req("81.10.20.30, 10.0.0.7"))
    b = client_ip(_req("92.40.50.60, 10.0.0.7"))
    assert a == "81.10.20.30" and b == "92.40.50.60"


def test_spoofed_left_entries_are_ignored():
    # Le client envoie lui-même un faux X-Forwarded-For : il se retrouve à gauche.
    assert client_ip(_req("1.2.3.4, 81.10.20.30, 10.0.0.7")) == "81.10.20.30"


def test_spoof_is_ignored_when_proxy_only_appends_the_client():
    # Variante où le proxy n'ajoute que l'IP du client (pas la sienne) :
    # l'entrée injectée à gauche ne doit toujours pas être retenue.
    assert client_ip(_req("1.2.3.4, 81.10.20.30")) == "81.10.20.30"


def test_private_and_cgnat_hops_are_skipped():
    assert client_ip(_req("81.10.20.30, 100.64.3.2, 10.0.0.7")) == "81.10.20.30"


def test_single_hop_and_garbage_fall_back_safely():
    assert client_ip(_req("81.10.20.30")) == "81.10.20.30"
    assert client_ip(_req("not-an-ip, 10.0.0.7")) == "10.0.0.7"
    assert client_ip(_req(None, direct="127.0.0.1")) == "127.0.0.1"


def test_limiter_uses_client_ip():
    assert limiter._key_func is client_ip
