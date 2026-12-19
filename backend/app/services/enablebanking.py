"""
Enable Banking — authentification de l'application (JWT RS256) + helpers.

Doc API : https://enablebanking.com/docs/api/reference/

Chaque appel à l'API porte un JWT signé avec la clé privée de l'application
(RS256), dont le header `kid` est l'Application ID. Pas d'échange de token :
on signe nous-mêmes, durée de vie 1 h (max autorisé 24 h). Le jeton est mis
en cache process et régénéré 5 min avant expiration.

Les appels HTTP eux-mêmes vivent dans `app/routers/banking.py` (`_eb`) pour
rester remplaçables par un mock dans les tests.
"""
from __future__ import annotations

import base64
import binascii
import threading
import time

from jose import jwt as jose_jwt

from app.config import settings


class EnableBankingNotConfigured(RuntimeError):
    """Application ID ou clé privée absents / illisibles."""


_JWT_TTL_SECONDS = 3600
_JWT_REFRESH_MARGIN = 300

_cache: dict = {"token": None, "exp": 0, "fingerprint": None}
_lock = threading.Lock()


def _private_key_pem() -> str:
    """Lit la clé privée depuis l'env : base64 (recommandé sur Railway, une
    seule ligne) ou PEM brut (avec de vrais retours ligne ou des `\\n`)."""
    b64 = settings.ENABLE_BANKING_PRIVATE_KEY_B64
    if b64:
        try:
            pem = base64.b64decode(b64, validate=False).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError) as e:
            raise EnableBankingNotConfigured(
                "ENABLE_BANKING_PRIVATE_KEY_B64 n'est pas un base64 valide du fichier .pem"
            ) from e
    else:
        pem = (settings.ENABLE_BANKING_PRIVATE_KEY or "").replace("\\n", "\n").strip()
    if "PRIVATE KEY" not in pem:
        raise EnableBankingNotConfigured(
            "Clé privée Enable Banking absente ou invalide "
            "(attendu : contenu du .pem, en-tête « -----BEGIN PRIVATE KEY----- »)"
        )
    return pem


def is_configured() -> bool:
    try:
        return bool(settings.ENABLE_BANKING_APP_ID) and bool(_private_key_pem())
    except EnableBankingNotConfigured:
        return False


def config_status() -> str:
    """Ligne de log au démarrage — ne révèle jamais la clé."""
    app_id = settings.ENABLE_BANKING_APP_ID
    if not app_id:
        return "NOT configured — set ENABLE_BANKING_APP_ID + ENABLE_BANKING_PRIVATE_KEY_B64"
    try:
        app_jwt()
    except EnableBankingNotConfigured as e:
        return f"app_id={app_id[:8]}… but key unusable: {e}"
    except Exception as e:  # clé présente mais refusée par la lib crypto
        return f"app_id={app_id[:8]}… but JWT signing failed: {type(e).__name__}"
    return f"configured (app_id={app_id[:8]}…, redirect={settings.ENABLE_BANKING_REDIRECT_URI})"


def health_status() -> str:
    """État court pour /health (aucun secret) : configured | not_configured |
    key_unusable."""
    if not settings.ENABLE_BANKING_APP_ID:
        return "not_configured"
    try:
        app_jwt()
    except Exception:
        return "key_unusable"
    return "configured"


def app_jwt() -> str:
    """JWT d'application, mis en cache jusqu'à 5 min de son expiration."""
    app_id = settings.ENABLE_BANKING_APP_ID
    if not app_id:
        raise EnableBankingNotConfigured("ENABLE_BANKING_APP_ID n'est pas défini")
    pem = _private_key_pem()
    fingerprint = (app_id, hash(pem))
    now = int(time.time())
    with _lock:
        if (
            _cache["token"]
            and _cache["fingerprint"] == fingerprint
            and _cache["exp"] - _JWT_REFRESH_MARGIN > now
        ):
            return _cache["token"]
        exp = now + _JWT_TTL_SECONDS
        token = jose_jwt.encode(
            {"iss": "enablebanking.com", "aud": "api.enablebanking.com", "iat": now, "exp": exp},
            pem,
            algorithm="RS256",
            headers={"kid": app_id},
        )
        _cache.update(token=token, exp=exp, fingerprint=fingerprint)
        return token


def reset_cache() -> None:
    with _lock:
        _cache.update(token=None, exp=0, fingerprint=None)


# ─── Mapping des réponses ────────────────────────────────────────────────────

# Ordre de préférence des soldes (codes ISO 20022 renvoyés par Enable Banking).
# Même logique que l'ancienne intégration : le solde DISPONIBLE immédiat d'abord
# (Revolut/N26 comptent les opérations pas encore comptabilisées), puis le solde
# comptable de clôture, puis les variantes plus rares.
BALANCE_PRIORITY = ("ITAV", "CLAV", "CLBD", "XPCD", "ITBD", "OPBD", "PRCD")


def pick_balance(balances: list[dict]) -> float | None:
    for kind in BALANCE_PRIORITY:
        match = next((b for b in balances if (b.get("balance_type") or "").upper() == kind), None)
        if match:
            amt = (match.get("balance_amount") or {}).get("amount")
            if amt is not None:
                return float(amt)
    first = next(
        (b for b in balances if (b.get("balance_amount") or {}).get("amount") is not None),
        None,
    )
    return float(first["balance_amount"]["amount"]) if first else None


def signed_amount(tx: dict) -> float:
    """Enable Banking renvoie des montants POSITIFS : le sens est porté par
    `credit_debit_indicator` (DBIT = sortie, CRDT = entrée)."""
    raw = float(((tx.get("transaction_amount") or {}).get("amount")) or 0)
    indicator = (tx.get("credit_debit_indicator") or "").upper()
    if indicator == "DBIT":
        return -abs(raw)
    if indicator == "CRDT":
        return abs(raw)
    return raw


def tx_label(tx: dict) -> str:
    remittance = tx.get("remittance_information") or []
    if isinstance(remittance, str):
        remittance = [remittance]
    label = " ".join(str(r).strip() for r in remittance if r and str(r).strip())
    if not label:
        debit = (tx.get("credit_debit_indicator") or "").upper() == "DBIT"
        party = (tx.get("creditor") if debit else tx.get("debtor")) or {}
        label = party.get("name") or tx.get("note") or ""
    if not label:
        code = tx.get("bank_transaction_code") or {}
        label = code.get("description") or ""
    return " ".join(label.split())[:255]


def tx_external_id(account_uid: str, tx: dict, label: str, amount: float, date_str: str) -> str:
    ext = tx.get("transaction_id") or tx.get("entry_reference")
    if ext:
        return str(ext)
    return f"eb:{account_uid}:{date_str}:{amount:.2f}:{label[:32]}"


def account_entry(acc: dict, bank_name: str, valid_until: str | None, access_days: int) -> dict:
    """Normalise un AccountResource Enable Banking vers l'entrée stockée dans
    `BankConnection.accounts_data` (format partagé avec le reste de l'app :
    `id` = identifiant externe du compte, `iban`, `name`, `currency`…)."""
    ident = acc.get("account_id") or {}
    iban = ident.get("iban")
    if not iban:
        for other in acc.get("all_account_ids") or []:
            if (other.get("scheme_name") or "").upper() == "IBAN" and other.get("identification"):
                iban = other["identification"]
                break
    return {
        "id": acc.get("uid"),
        "provider": "enablebanking",
        "identification_hash": acc.get("identification_hash"),
        "iban": iban,
        # `name` = titulaire du compte chez Enable Banking (« M. DUPONT ») ;
        # le libellé lisible est plutôt `product` (« Livret A ») ou `details`.
        "name": acc.get("product") or acc.get("details") or acc.get("name") or "Compte",
        "currency": (acc.get("currency") or "EUR").upper(),
        "owner_name": acc.get("name") or "",
        "product": acc.get("product") or "",
        "cash_account_type": acc.get("cash_account_type") or "",
        "institution_id": bank_name,
        "access_valid_until": valid_until,
        "access_valid_days": access_days,
    }


def account_entries(accounts_data) -> list[dict]:
    """Comptes stockés d'une connexion, toujours sous forme de dicts. Tolère
    les formats inattendus (identifiants bruts, objet au lieu de liste) des
    connexions anciennes : une donnée mal formée ne doit jamais faire tomber
    la liste des banques."""
    if isinstance(accounts_data, dict):
        accounts_data = [accounts_data]
    if not isinstance(accounts_data, list):
        return []
    out = []
    for item in accounts_data:
        if isinstance(item, dict):
            out.append(item)
        elif isinstance(item, str) and item:
            out.append({"id": item})
    return out


def is_enablebanking_connection(accounts_data) -> bool:
    """Une connexion créée avant la bascule (GoCardless) n'a pas le marqueur
    `provider` dans ses comptes : elle doit être reconnectée."""
    entries = account_entries(accounts_data)
    return bool(entries) and all(e.get("provider") == "enablebanking" for e in entries)
