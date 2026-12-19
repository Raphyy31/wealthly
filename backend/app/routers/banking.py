"""
Enable Banking (open banking DSP2) — connexion et synchronisation bancaire.

Remplace GoCardless Bank Account Data depuis 2026-12. Les endpoints et la
forme des réponses sont inchangés pour le front.

Flux :
  1. GET  /banks             — banques (ASPSP) d'un pays
  2. POST /connect           — POST /auth Enable Banking → URL de la banque
  3. La banque renvoie vers ENABLE_BANKING_REDIRECT_URI?code=…&state=…
     (ou ?error=…&state=… si l'utilisateur annule)
  4. POST /complete          — POST /sessions {code} → session + comptes
  5. POST /sync/{id}         — soldes + opérations de chaque compte

Authentification : JWT d'application RS256 signé localement
(`app/services/enablebanking.py`), pas d'échange de token.

Variables Railway :
  - ENABLE_BANKING_APP_ID
  - ENABLE_BANKING_PRIVATE_KEY_B64 (base64 du .pem)
  - ENABLE_BANKING_REDIRECT_URI (identique à l'URL déclarée dans le control panel)

Les connexions créées avec GoCardless ne sont plus lisibles : elles sont
présentées « à reconnecter » ; à la reconnexion, comptes et opérations
existants sont rattachés (IBAN, puis même jour + même montant) sans doublon.
"""
import asyncio
import hashlib
import hmac
import ipaddress
import logging
import re
import time
import unicodedata
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.config import settings
from app.database import get_db
from app.models import Account, BankConnection, Category, Transaction, User
from app.services import enablebanking as eb

PROVIDER = "enablebanking"
LEGACY_PROVIDER = "gocardless"
SYNCED_SOURCES = (PROVIDER, LEGACY_PROVIDER)

LEGACY_RECONNECT_MESSAGE = (
    "Connexion créée avec l'ancien fournisseur bancaire : reconnecte ta banque "
    "pour reprendre la synchronisation (tes comptes et opérations sont conservés)."
)
SESSION_GONE_MESSAGE = (
    "Consentement bancaire expiré ou révoqué : reconnecte ta banque depuis "
    "Réglages → Comptes bancaires."
)


def _iso_utc(dt) -> str | None:
    """Datetime UTC naïf → ISO 8601 suffixé `Z` (sinon le front le lit en
    heure locale : « sync il y a 2 h » alors qu'elle date de 5 min)."""
    if dt is None:
        return None
    return dt.replace(microsecond=0).isoformat() + "Z"


def parse_iso_date(s: str):
    """Parse a YYYY-MM-DD date string into a date object."""
    return datetime.strptime(s[:10], "%Y-%m-%d").date()


def _parse_iso_datetime(s: str | None) -> datetime | None:
    """ISO 8601 (avec ou sans offset) → datetime UTC naïf, None si illisible."""
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _dedup_hash(account_id: str, date: str, amount: float, label: str) -> str:
    """Même hash que les imports CSV du front : une opération synchronisée et
    la même importée en CSV ne se dédoublent pas. BLAKE2b 16 octets."""
    payload = f"{account_id}|{date}|{amount:.2f}|{(label or '')[:60].lower()}"
    return hashlib.blake2b(payload.encode("utf-8"), digest_size=16).hexdigest()


logger = logging.getLogger("yotori.banking")
router = APIRouter(prefix="/banking", tags=["banking"])


# ─── Client HTTP Enable Banking ─────────────────────────────────────────────

class SessionGone(HTTPException):
    """Session Enable Banking expirée, révoquée, fermée ou inexistante :
    seule une reconnexion (nouveau SCA) peut rétablir l'accès."""

    def __init__(self, detail: str = SESSION_GONE_MESSAGE):
        super().__init__(status_code=403, detail=detail)


class WrongPeriod(HTTPException):
    """La banque refuse la période d'historique demandée."""

    def __init__(self, detail: str = "Période d'historique refusée par la banque"):
        super().__init__(status_code=400, detail=detail)


_SESSION_GONE_MARKERS = ("EXPIRED", "CLOSED", "REVOKED", "NOT_EXIST", "INVALID", "CANCELLED")

# Codes d'erreur Enable Banking (enum ErrorCode de la doc) qui méritent un
# message explicite, surtout lors des premières connexions.
_KNOWN_ERRORS: dict[str, tuple[int, str]] = {
    "NO_ACCOUNTS_ADDED": (403, "Application Enable Banking en mode restreint : ajoute ce compte dans « Linked accounts » du control panel, puis relance la connexion."),
    "REDIRECT_URI_NOT_ALLOWED": (502, "Adresse de retour refusée par Enable Banking : ENABLE_BANKING_REDIRECT_URI doit être identique à l'URL déclarée dans le control panel (slash final compris)."),
    "WRONG_ASPSP_PROVIDED": (400, "Banque inconnue chez Enable Banking."),
    "EXPIRED_AUTHORIZATION_CODE": (400, "Le code d'autorisation de la banque a expiré : relance la connexion."),
    "WRONG_AUTHORIZATION_CODE": (400, "Code d'autorisation de la banque invalide : relance la connexion."),
    "ALREADY_AUTHORIZED": (400, "Ce code d'autorisation a déjà été utilisé : relance la connexion."),
    "PSU_HEADER_NOT_PROVIDED": (400, "Cette banque n'accepte que les lectures faites en ta présence : lance « Sync » depuis l'app."),
}


def _error_code(body) -> str:
    if isinstance(body, dict):
        return str(body.get("error") or body.get("code") or "").upper()
    return ""


def _error_message(body) -> str:
    if isinstance(body, dict):
        return str(body.get("message") or body.get("detail") or body.get("error") or "")[:200]
    return str(body or "")[:200]


def _raise_for_error(status: int, body) -> None:
    """Traduit une réponse d'erreur Enable Banking en exception métier.
    Retourne normalement si l'erreur est transitoire (l'appelant retente)."""
    code = _error_code(body)
    message = _error_message(body)

    if "RATE_LIMIT" in code or status == 429:
        if "ASPSP" in code:
            # Quota journalier DSP2 de la banque (~4 lectures/jour sans
            # l'utilisateur) : retenter ne ferait qu'empirer les choses.
            raise HTTPException(
                status_code=429,
                detail="Limite de rafraîchissement de la banque atteinte pour aujourd'hui. Réessaie demain.",
            )
        return  # limite Enable Banking (rafale) → retenté avec backoff

    if "SESSION" in code and any(m in code for m in _SESSION_GONE_MARKERS):
        raise SessionGone()

    if "PERIOD" in code:
        raise WrongPeriod(message or "Période d'historique refusée par la banque")

    if code in _KNOWN_ERRORS:
        http_status, detail = _KNOWN_ERRORS[code]
        raise HTTPException(status_code=http_status, detail=detail)

    if "TIMEOUT" in code or status >= 500 or status == 408:
        return  # transitoire → retenté

    if status == 401:
        # Jamais de 401 vers le front : api.js le lirait comme une session
        # Yotori expirée et déconnecterait l'utilisateur.
        raise HTTPException(
            status_code=502,
            detail="Enable Banking refuse l'authentification de l'application : vérifie ENABLE_BANKING_APP_ID et la clé privée sur Railway.",
        )
    if status == 403:
        suffix = f" ({message})" if message else ""
        raise HTTPException(status_code=403, detail=f"Accès refusé par la banque{suffix}. Reconnecte ta banque depuis Réglages.")
    if status == 404:
        raise HTTPException(status_code=404, detail="Compte ou session introuvable côté banque. La connexion est peut-être obsolète.")
    # 400 / 422 : requête refusée, la relancer à l'identique ne servirait à
    # rien (≠ 502, réservé aux pannes côté banque).
    http_status = 400 if status in (400, 422) else 502
    raise HTTPException(status_code=http_status, detail=f"Erreur banque ({status}{' · ' + code if code else ''}) {message}".strip())


async def _eb(
    method: str,
    path: str,
    body: dict | None = None,
    params: dict | None = None,
    psu: dict | None = None,
) -> dict:
    """Requête authentifiée vers l'API Enable Banking.

    3 tentatives (backoff 1,5 s → 3 s) sur les erreurs transitoires (5xx,
    réseau, timeout banque, limite de rafale Enable Banking). Les erreurs
    métier lèvent tout de suite une HTTPException au message lisible.
    """
    if not settings.ENABLE_BANKING_APP_ID:
        raise HTTPException(
            status_code=503,
            detail="Connexion bancaire non configurée. Renseignez ENABLE_BANKING_APP_ID + ENABLE_BANKING_PRIVATE_KEY_B64 dans Railway.",
        )
    try:
        token = eb.app_jwt()
    except eb.EnableBankingNotConfigured as e:
        raise HTTPException(status_code=503, detail=f"Connexion bancaire non configurée : {e}")

    url = f"{settings.ENABLE_BANKING_API_BASE.rstrip('/')}{path}"
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    if psu:
        headers.update(psu)

    last_status: int | None = None
    last_exc: Exception | None = None
    jwt_retried = False
    attempt = 0
    while attempt < 3:
        if attempt > 0:
            await asyncio.sleep(1.5 * (2 ** (attempt - 1)))
            logger.info("[enablebanking] retry %d/3 for %s %s", attempt + 1, method, path)
        attempt += 1
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                r = await client.request(
                    method, url, headers=headers,
                    json=body if method != "GET" else None,
                    params=params,
                )
        except (httpx.TimeoutException, httpx.NetworkError) as e:
            last_exc, last_status = e, None
            logger.warning("[enablebanking] network error on %s %s: %s", method, path, e)
            continue

        if r.status_code < 400:
            if r.status_code == 204 or not r.content:
                return {}
            return r.json()

        try:
            err_body = r.json()
        except Exception:
            err_body = r.text[:300]
        logger.warning("[enablebanking] %s %s -> %s %s", method, path, r.status_code, err_body)

        # JWT refusé (horloge, clé tournée) : on régénère une fois, sans
        # consommer le budget de tentatives.
        if r.status_code == 401 and not jwt_retried and "SESSION" not in _error_code(err_body):
            jwt_retried = True
            eb.reset_cache()
            headers["Authorization"] = f"Bearer {eb.app_jwt()}"
            attempt -= 1
            continue

        _raise_for_error(r.status_code, err_body)
        last_status = r.status_code

    if last_status == 429:
        raise HTTPException(status_code=429, detail="La banque est temporairement débordée. Réessaie dans une minute.")
    if last_status is not None:
        raise HTTPException(status_code=502, detail="La banque ne répond pas correctement pour le moment. Réessaie dans quelques instants.")
    if last_exc is not None:
        raise HTTPException(status_code=504, detail="Connexion à la banque trop lente. Réessaie dans quelques instants.")
    raise HTTPException(status_code=502, detail="Échec de connexion à la banque après plusieurs tentatives.")


def _psu_headers(request: Request | None) -> dict | None:
    """En-têtes PSU quand l'utilisateur est présent : ils signalent à la banque
    une lecture « à la demande » (non soumise au quota DSP2 de ~4 accès/jour
    réservé aux lectures en tâche de fond)."""
    if request is None:
        return None
    forwarded = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    candidate = forwarded or (request.client.host if request.client else "")
    headers = {}
    try:
        ip = ipaddress.ip_address(candidate)
        if ip.is_global:
            headers["Psu-Ip-Address"] = str(ip)
    except ValueError:
        pass
    ua = (request.headers.get("user-agent") or "").strip()
    if headers and ua:
        headers["Psu-User-Agent"] = ua[:255]
    return headers or None


# ─── Banques (ASPSP) ────────────────────────────────────────────────────────

_ASPSP_CACHE_TTL = 6 * 3600
_ASPSP_CACHE: dict[str, tuple[float, list[dict]]] = {}


async def _aspsps(country: str) -> list[dict]:
    """Liste des ASPSP d'un pays, cachée 6 h par process."""
    country = country.upper()
    cached = _ASPSP_CACHE.get(country)
    if cached and cached[0] > time.time():
        return cached[1]
    data = await _eb("GET", "/aspsps", params={"country": country, "psu_type": "personal"})
    items = data.get("aspsps") if isinstance(data, dict) else data
    items = [a for a in (items or []) if a.get("name")]
    _ASPSP_CACHE[country] = (time.time() + _ASPSP_CACHE_TTL, items)
    return items


def _consent_cap_days(aspsp: dict | None) -> int:
    """Durée de consentement maximale de la banque, en jours.
    `maximum_consent_validity` est exprimé en secondes."""
    raw = (aspsp or {}).get("maximum_consent_validity")
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return settings.ENABLE_BANKING_CONSENT_DAYS
    if value <= 0:
        return settings.ENABLE_BANKING_CONSENT_DAYS
    # Valeur en secondes (15 552 000 = 180 j). Une petite valeur serait déjà
    # en jours : on ne la reconvertit pas.
    return max(1, value // 86400) if value > 1000 else value


def _consent_days(aspsp: dict | None) -> int:
    return max(1, min(settings.ENABLE_BANKING_CONSENT_DAYS, _consent_cap_days(aspsp)))


def _normalize_bank_name(value: str) -> str:
    folded = unicodedata.normalize("NFKD", value or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", folded.lower())


def _match_legacy_institution(institution_id: str, aspsps: list[dict]) -> dict | None:
    """Retrouve l'ASPSP Enable Banking d'un identifiant d'institution
    GoCardless (« BNP_PARIBAS_BNPAFRPP ») : par BIC, puis par nom normalisé."""
    parts = [p for p in (institution_id or "").split("_") if p]
    if not parts:
        return None
    bic = parts[-1].upper() if re.fullmatch(r"[A-Z0-9]{8,11}", parts[-1].upper()) else None
    if bic:
        for a in aspsps:
            a_bic = (a.get("bic") or "").upper()
            if a_bic and a_bic[:8] == bic[:8]:
                return a
        parts = parts[:-1]
    wanted = _normalize_bank_name("".join(parts))
    if not wanted:
        return None
    for a in aspsps:
        if _normalize_bank_name(a["name"]) == wanted:
            return a
    for a in aspsps:
        name = _normalize_bank_name(a["name"])
        if name and (name.startswith(wanted) or wanted.startswith(name)):
            return a
    return None


# ─── Modèles de requête ─────────────────────────────────────────────────────

class ConnectRequest(BaseModel):
    bank_name: str = Field(..., min_length=1, max_length=200)   # nom de l'ASPSP (« BNP Paribas »)
    bank_country: str = Field("FR", min_length=2, max_length=2)


class CompleteRequest(BaseModel):
    state: Optional[str] = Field(None, max_length=100)
    ref: Optional[str] = Field(None, max_length=100)      # ancien retour GoCardless
    code: Optional[str] = Field(None, max_length=500)
    error: Optional[str] = Field(None, max_length=200)
    error_description: Optional[str] = Field(None, max_length=500)


# ─── Endpoints : banques + connexion ────────────────────────────────────────

@router.get("/banks")
async def list_banks(
    country: str = Query("FR", min_length=2, max_length=2),
    current_user: User = Depends(get_current_user),
):
    """Banques disponibles dans un pays. `id` = nom de l'ASPSP, c'est lui
    qu'on renvoie ensuite à /connect."""
    items = await _aspsps(country)
    out = [
        {
            "id": a["name"],
            "name": a["name"],
            "bic": a.get("bic"),
            "logo": a.get("logo"),
            "country": (a.get("country") or country).upper(),
            "max_access_valid_for_days": _consent_cap_days(a),
            "beta": bool(a.get("beta")),
        }
        for a in items
    ]
    out.sort(key=lambda b: _normalize_bank_name(b["name"]))
    return out


def _purge_stale_pending(db: Session, household_id: str, bank_name: str | None = None) -> int:
    """Supprime les connexions `pending` mortes du foyer : toutes celles de la
    banque relancée (un clic ne doit jamais créer de doublon) et celles de
    plus de 48 h toutes banques confondues."""
    q = db.query(BankConnection).filter(
        BankConnection.household_id == household_id,
        BankConnection.status == "pending",
    )
    cutoff = datetime.utcnow() - timedelta(hours=48)
    stale = [
        c for c in q.all()
        if (bank_name and c.bank_name == bank_name)
        or (c.created_at and c.created_at < cutoff)
    ]
    for c in stale:
        db.delete(c)
    return len(stale)


async def _start_bank_link(db: Session, household_id: str, bank_name: str, bank_country: str) -> dict:
    """POST /auth Enable Banking + BankConnection « pending ». Partagé entre
    la connexion initiale et la reconnexion (SCA banque obligatoire)."""
    country = (bank_country or "FR").upper()
    purged = _purge_stale_pending(db, household_id, bank_name=bank_name)
    if purged:
        logger.info("[banking] link: %d pending obsolète(s) purgé(s) pour %s", purged, bank_name)

    aspsp = None
    try:
        aspsps = await _aspsps(country)
        aspsp = next((a for a in aspsps if a["name"] == bank_name), None)
        if aspsps and aspsp is None:
            raise HTTPException(status_code=400, detail=f"Banque inconnue : {bank_name}")
    except HTTPException as e:
        if e.status_code == 400:
            raise
        # Liste indisponible : on tente quand même, /auth tranchera.
        logger.warning("[banking] ASPSP list unavailable for %s: %s", country, e.detail)

    state = str(uuid.uuid4())
    valid_until = datetime.now(timezone.utc) + timedelta(days=_consent_days(aspsp))
    auth = await _eb("POST", "/auth", body={
        "access": {"valid_until": valid_until.isoformat()},
        "aspsp": {"name": bank_name, "country": country},
        "state": state,
        "redirect_url": settings.ENABLE_BANKING_REDIRECT_URI,
        "psu_type": "personal",
    })
    redirect_url = auth.get("url")
    if not redirect_url:
        raise HTTPException(status_code=502, detail="La banque n'a pas renvoyé d'adresse d'autorisation.")

    conn = BankConnection(
        household_id=household_id,
        session_id=None,          # posé au retour de la banque (POST /sessions)
        bank_name=bank_name,
        bank_country=country,
        status="pending",
        state=state,
    )
    db.add(conn)
    db.commit()
    db.refresh(conn)
    return {"connection_id": conn.id, "redirect_url": redirect_url, "state": state}


@router.post("/connect")
async def connect_bank(
    body: ConnectRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Démarre l'autorisation : renvoie l'URL où l'utilisateur s'authentifie."""
    return await _start_bank_link(db, current_user.household_id, body.bank_name, body.bank_country)


@router.post("/reconnect/{connection_id}")
async def reconnect_bank(
    connection_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Reconnexion en un clic (consentement expiré, ou connexion GoCardless à
    migrer). L'ancienne connexion reste en place jusqu'au retour : /complete
    la supprime alors (comptes communs par IBAN)."""
    household_id = current_user.household_id
    old = db.query(BankConnection).filter(
        BankConnection.id == connection_id,
        BankConnection.household_id == household_id,
    ).first()
    if not old:
        raise HTTPException(status_code=404, detail="Connexion introuvable")
    if not old.bank_name:
        raise HTTPException(status_code=400, detail="Banque inconnue pour cette connexion")

    country = (old.bank_country or "FR").upper()
    bank_name = old.bank_name
    if not eb.is_enablebanking_connection(old.accounts_data) and "_" in bank_name:
        # Identifiant d'institution GoCardless → ASPSP Enable Banking.
        match = _match_legacy_institution(bank_name, await _aspsps(country))
        if not match:
            raise HTTPException(
                status_code=400,
                detail="Banque introuvable chez le nouveau fournisseur. Connecte-la via « Connecter ma banque ».",
            )
        bank_name = match["name"]
    return await _start_bank_link(db, household_id, bank_name, country)


def _access_days(valid_until: str | None) -> int:
    dt = _parse_iso_datetime(valid_until)
    if not dt:
        return settings.ENABLE_BANKING_CONSENT_DAYS
    return max(0, round((dt - datetime.utcnow()).total_seconds() / 86400))


def _merge_markers(new_entries: list[dict], old_entries: list | None) -> list[dict]:
    """Conserve les marqueurs de synchro (première synchro faite, historique
    accepté par la banque) quand les comptes d'une session sont relus."""
    old_by_id = {e.get("id"): e for e in (old_entries or []) if e.get("id")}
    merged = []
    for entry in new_entries:
        prev = old_by_id.get(entry["id"]) or {}
        for key in ("initial_sync_complete", "history_days"):
            if key in prev and key not in entry:
                entry[key] = prev[key]
        merged.append(entry)
    return merged


def _dedup_superseded_connections(db: Session, household_id: str, conn: BankConnection, entries: list) -> None:
    """Une reconnexion remplace l'ancienne connexion des mêmes comptes (IBAN
    ou empreinte identiques). Comptes et opérations importés ne bougent pas :
    la synchro les rattache par IBAN."""
    new_ibans = {a.get("iban") for a in entries if a.get("iban")}
    new_hashes = {a.get("identification_hash") for a in entries if a.get("identification_hash")}
    if not new_ibans and not new_hashes:
        return
    siblings = db.query(BankConnection).filter(
        BankConnection.household_id == household_id,
        BankConnection.id != conn.id,
    ).all()
    for sib in siblings:
        sib_entries = eb.account_entries(sib.accounts_data)
        sib_ibans = {a.get("iban") for a in sib_entries if a.get("iban")}
        sib_hashes = {a.get("identification_hash") for a in sib_entries if a.get("identification_hash")}
        if (new_ibans & sib_ibans) or (new_hashes & sib_hashes):
            logger.info("[banking] connexion %s remplacée par %s", sib.id, conn.id)
            db.delete(sib)


def _session_account_uids(session: dict) -> list[str]:
    """GET /sessions/{id} renvoie les comptes sous forme d'uid (chaînes) ;
    POST /sessions sous forme d'objets. On accepte les deux."""
    uids = []
    for acc in session.get("accounts") or []:
        uid = acc.get("uid") if isinstance(acc, dict) else acc
        if uid and uid not in uids:
            uids.append(uid)
    if not uids:
        for acc in session.get("accounts_data") or []:
            if isinstance(acc, dict) and acc.get("uid") and acc["uid"] not in uids:
                uids.append(acc["uid"])
    return uids


async def _reload_session_accounts(conn: BankConnection, session: dict) -> list[dict]:
    """Relit les comptes d'une session existante (sans réutiliser de code)."""
    valid_until = (session.get("access") or {}).get("valid_until")
    days = _access_days(valid_until)
    old_by_id = {e.get("id"): e for e in eb.account_entries(conn.accounts_data) if e.get("id")}
    entries = []
    for uid in _session_account_uids(session):
        try:
            details = await _eb("GET", f"/accounts/{uid}/details")
            details.setdefault("uid", uid)
            entries.append(eb.account_entry(details, conn.bank_name, valid_until, days))
        except HTTPException as e:
            logger.warning("[banking] account %s details failed: %s", uid[:8], e.detail)
            prev = dict(old_by_id.get(uid) or {})
            prev.update({"id": uid, "provider": PROVIDER, "institution_id": conn.bank_name,
                         "access_valid_until": valid_until, "access_valid_days": days})
            prev.setdefault("name", "Compte")
            prev.setdefault("currency", "EUR")
            entries.append(prev)
    return _merge_markers(entries, eb.account_entries(conn.accounts_data))


_SESSION_TERMINAL = {"EXPIRED", "REVOKED", "CLOSED", "CANCELLED", "INVALID"}

# Autorisation validée mais aucun compte lisible. Cause n°1 en pratique :
# l'application Enable Banking est en mode restreint (activée par « Link
# accounts ») — seuls les comptes liés dans son control panel sont lisibles,
# les autres sont absents de la session ou sans `uid`.
NO_ACCOUNT_MESSAGE = (
    "Aucun compte lisible n'a été partagé par la banque. Tant que l'application "
    "Enable Banking est en mode restreint, seuls les comptes liés dans son "
    "control panel (Applications → WealthLy → Link accounts) sont accessibles : "
    "liez ce compte, puis relancez la connexion. Sinon, relancez en "
    "sélectionnant au moins un compte."
)


def _apply_entries(db: Session, household_id: str, conn: BankConnection, entries: list[dict]) -> None:
    if entries:
        conn.status = "authorized"
        conn.accounts_data = entries
        conn.error_message = None
        _dedup_superseded_connections(db, household_id, conn, entries)
    else:
        conn.status = "error"
        conn.error_message = NO_ACCOUNT_MESSAGE


@router.post("/complete")
async def complete_connection(
    body: CompleteRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Retour de la banque : `?code=&state=` (ou `?error=&state=`). Le code
    est échangé UNE fois contre une session ; un appel répété relit la
    session déjà créée."""
    household_id = current_user.household_id
    state = body.state or body.ref
    if not state:
        raise HTTPException(status_code=400, detail="Référence (state) absente du retour de la banque")

    conn = db.query(BankConnection).filter(
        BankConnection.state == state,
        BankConnection.household_id == household_id,
    ).first()
    if not conn:
        raise HTTPException(status_code=404, detail="Connexion introuvable (référence inconnue)")

    def _response(session_status: str | None = None) -> dict:
        return {
            "status": conn.status,
            "connection_id": conn.id,
            "accounts": eb.account_entries(conn.accounts_data),
            "session_status": session_status,
            "error_message": conn.error_message if conn.status == "error" else None,
        }

    if conn.status == "authorized":
        return _response("AUTHORIZED")

    if body.error:
        conn.status = "error"
        detail = f" ({body.error_description})" if body.error_description else ""
        conn.error_message = f"Autorisation annulée ou refusée à la banque{detail}."[:1000]
        db.commit()
        logger.info("[banking] complete %s → bank error %s", conn.id, body.error)
        return _response(body.error.upper())

    if conn.session_id:
        # Le code a déjà été échangé (réponse perdue, double appel) : on relit
        # la session au lieu de rejouer un code à usage unique.
        try:
            session = await _eb("GET", f"/sessions/{conn.session_id}")
        except SessionGone:
            conn.status = "error"
            conn.error_message = SESSION_GONE_MESSAGE
            db.commit()
            return _response("EXPIRED")
        status = (session.get("status") or "").upper()
        if status in _SESSION_TERMINAL:
            conn.status = "error"
            conn.error_message = f"Session bancaire {status.lower()} : relance la connexion."
        else:
            _apply_entries(db, household_id, conn, await _reload_session_accounts(conn, session))
        db.commit()
        db.refresh(conn)
        return _response(status or None)

    if not body.code:
        conn.status = "error"
        conn.error_message = "Retour de la banque sans code d'autorisation : relance la connexion."
        db.commit()
        return _response("NO_CODE")

    try:
        session = await _eb("POST", "/sessions", body={"code": body.code})
    except HTTPException as e:
        if e.status_code >= 500 or e.status_code == 429:
            raise
        conn.status = "error"
        conn.error_message = f"Autorisation bancaire non finalisée : {e.detail}"[:1000]
        db.commit()
        return _response("INVALID_CODE")

    session_id = session.get("session_id")
    if not session_id:
        raise HTTPException(status_code=502, detail="La banque n'a pas renvoyé de session.")
    # Persisté tout de suite : un nouvel appel relira la session.
    conn.session_id = session_id
    db.commit()

    valid_until = (session.get("access") or {}).get("valid_until")
    if not valid_until:
        # Pas de date renvoyée : on reprend le plafond de la banque (celui
        # demandé à /connect), compté depuis la création de la connexion.
        aspsp = None
        try:
            aspsp = next((a for a in await _aspsps(conn.bank_country or "FR") if a["name"] == conn.bank_name), None)
        except HTTPException:
            pass
        start = conn.created_at or datetime.utcnow()
        valid_until = (start + timedelta(days=_consent_days(aspsp))).replace(microsecond=0).isoformat() + "Z"
    days = _access_days(valid_until)
    raw_accounts = [a for a in (session.get("accounts") or []) if isinstance(a, dict)]
    entries = [
        eb.account_entry(acc, conn.bank_name, valid_until, days)
        for acc in raw_accounts
        if acc.get("uid")
    ]
    if not entries:
        # Distingue « aucun compte » de « comptes sans uid » (mode restreint,
        # compte bloqué…) dans les logs — sans aucune donnée du compte.
        logger.warning(
            "[banking] complete %s : session %s… sans compte lisible (%d compte(s) renvoyé(s), %d sans uid)",
            conn.id, session_id[:8], len(raw_accounts), sum(1 for a in raw_accounts if not a.get("uid")),
        )
    _apply_entries(db, household_id, conn, entries)
    db.commit()
    db.refresh(conn)
    logger.info("[banking] complete %s → %s, %d compte(s)", conn.id, conn.status, len(entries))
    return _response("AUTHORIZED")


# ─── Synchronisation ────────────────────────────────────────────────────────

_IMPORTED_STATUSES = {"", "BOOK", "OTHR"}   # PDNG/CNCL/RJCT/HOLD/SCHD ignorés
_MAX_TX_PAGES = 60
_FALLBACK_HISTORY_DAYS = 89


def _guess_account_type(acc_info: dict) -> str:
    product = (acc_info.get("product") or acc_info.get("name") or "").lower()
    cash_type = (acc_info.get("cash_account_type") or "").upper()
    if "pea" in product.split() or product.startswith("pea"):
        return "pea"
    if "assurance vie" in product or "assurance-vie" in product:
        return "life_insurance"
    if "livret" in product or "epargne" in product or "épargne" in product or "saving" in product or cash_type == "SVGS":
        return "savings"
    if "credit" in product or "crédit" in product or cash_type in ("CARD", "LOAN"):
        return "credit"
    return "checking"


async def _fetch_transactions(uid: str, date_from: str, psu: dict | None) -> list[dict]:
    """Toutes les opérations depuis `date_from`, en suivant continuation_key."""
    params = {"date_from": date_from}
    out: list[dict] = []
    for _ in range(_MAX_TX_PAGES):
        data = await _eb("GET", f"/accounts/{uid}/transactions", params=dict(params), psu=psu)
        out.extend(data.get("transactions") or [])
        key = data.get("continuation_key")
        if not key:
            break
        params["continuation_key"] = key
    return out


def _find_or_adopt_legacy(db: Session, wl_acc: Account, tx_date, amount: float, adopted: set) -> Transaction | None:
    """Reconnexion depuis GoCardless : même compte, même jour, même montant,
    opération encore marquée `gocardless` et pas déjà adoptée."""
    candidates = db.query(Transaction).filter(
        Transaction.account_id == wl_acc.id,
        Transaction.source == LEGACY_PROVIDER,
        Transaction.date == tx_date,
    ).all()
    for tx in candidates:
        if tx.id not in adopted and abs((tx.amount or 0) - amount) <= 0.005:
            return tx
    return None


async def _sync_one_connection(
    conn: BankConnection,
    household_id: str,
    days_back: int,
    db: Session,
    initial_sync: bool = False,
    psu: dict | None = None,
) -> dict:
    """Synchro d'une connexion — utilisée par /sync/{id} et par le cron."""
    if conn.status != "authorized" or not conn.accounts_data:
        raise HTTPException(status_code=400, detail="Connexion non autorisée")
    if not eb.is_enablebanking_connection(conn.accounts_data):
        raise HTTPException(status_code=409, detail=LEGACY_RECONNECT_MESSAGE)

    # RLS : indispensable pour le cron (aucun user authentifié) ; ré-affirmé
    # automatiquement après chaque commit.
    from app.database import set_rls_context
    set_rls_context(db, household_id)

    from app.models import Member  # import local : évite un cycle au chargement
    household_members = db.query(Member).filter(Member.household_id == household_id).all()

    total_new = total_updated = total_skipped = 0
    batch_hashes: set[str] = set()
    adopted_legacy: set[str] = set()
    new_tx_ids: list[str] = []
    errors: list[str] = []
    rate_limited_accounts: list[str] = []
    rate_limit_daily = False
    session_gone = False
    accounts_read = 0
    history_used = days_back

    def remember_rate_limit(exc: Exception, label: str) -> bool:
        nonlocal rate_limit_daily
        if not isinstance(exc, HTTPException) or exc.status_code != 429:
            return False
        if label not in rate_limited_accounts:
            rate_limited_accounts.append(label)
        detail = str(exc.detail or "").lower()
        rate_limit_daily = rate_limit_daily or "aujourd" in detail or "demain" in detail
        logger.info("[banking] rate limit on %s — stopping this connection sync", label)
        return True

    account_entries = [dict(item) for item in eb.account_entries(conn.accounts_data)]
    for acc_info in account_entries:
        uid = acc_info.get("id")
        if not uid:
            continue
        acc_label = acc_info.get("name") or uid
        if initial_sync and acc_info.get("initial_sync_complete"):
            continue

        # ── Compte Yotori : par identifiant, sinon par IBAN (reconnexion) ──
        wl_acc = db.query(Account).filter(
            Account.household_id == household_id,
            Account.external_id == uid,
        ).first()
        iban = acc_info.get("iban")
        if not wl_acc and iban:
            wl_acc = db.query(Account).filter(
                Account.household_id == household_id,
                Account.source.in_(SYNCED_SOURCES),
                Account.iban == iban,
            ).first()
            if wl_acc:
                logger.info("[banking] compte %s rattaché par IBAN → %s", wl_acc.id, uid[:8])
                wl_acc.external_id = uid
                wl_acc.source = PROVIDER

        # ── Solde ──
        try:
            bal_data = await _eb("GET", f"/accounts/{uid}/balances", psu=psu)
            balances = bal_data.get("balances") or []
        except SessionGone:
            session_gone = True
            break
        except HTTPException as e:
            if remember_rate_limit(e, acc_label):
                break   # /transactions partage le même quota : on s'arrête
            logger.warning("[banking] balance fetch failed for %s: %s", uid[:8], e.detail)
            balances = []
        official_balance = eb.pick_balance(balances)

        if not wl_acc:
            wl_acc = Account(
                household_id=household_id,
                name=acc_info.get("name") or "Compte",
                bank=conn.bank_name,
                type=_guess_account_type(acc_info),
                currency=(acc_info.get("currency") or "EUR").upper(),
                initial_balance=official_balance if official_balance is not None else 0.0,
                external_id=uid,
                iban=iban,
                source=PROVIDER,
                members=[m for m in household_members if m.role == "adult"],
            )
            db.add(wl_acc)
            db.flush()
        elif not wl_acc.iban and iban:
            wl_acc.iban = iban

        if official_balance is not None:
            wl_acc.last_known_balance = official_balance
            wl_acc.last_balance_at = datetime.utcnow()

        # ── Opérations ──
        days = min(days_back, int(acc_info.get("history_days") or days_back))
        date_from = (datetime.utcnow() - timedelta(days=days)).date().isoformat()
        try:
            try:
                raw_txs = await _fetch_transactions(uid, date_from, psu)
            except WrongPeriod:
                if days <= _FALLBACK_HISTORY_DAYS:
                    raise
                days = _FALLBACK_HISTORY_DAYS
                acc_info["history_days"] = days
                date_from = (datetime.utcnow() - timedelta(days=days)).date().isoformat()
                logger.info("[banking] %s : période refusée, nouvel essai sur %d j", uid[:8], days)
                raw_txs = await _fetch_transactions(uid, date_from, psu)
        except SessionGone:
            session_gone = True
            break
        except HTTPException as e:
            if remember_rate_limit(e, acc_label):
                break
            logger.error("[banking] tx fetch failed for %s: %s", uid[:8], e.detail)
            errors.append(f"{acc_label} : {str(e.detail)[:80]}")
            continue

        history_used = min(history_used, days)
        accounts_read += 1
        acc_info["initial_sync_complete"] = True

        for raw in raw_txs:
            if (raw.get("status") or "").upper() not in _IMPORTED_STATUSES:
                continue
            amount = eb.signed_amount(raw)
            label = eb.tx_label(raw)
            date_str = raw.get("booking_date") or raw.get("value_date") or raw.get("transaction_date")
            tx_date = parse_iso_date(date_str) if date_str else datetime.utcnow().date()
            ext_id = eb.tx_external_id(uid, raw, label, amount, tx_date.isoformat())
            dh = _dedup_hash(wl_acc.id, tx_date.isoformat(), amount, label)

            # 0) déjà vue dans ce lot
            if dh in batch_hashes:
                total_skipped += 1
                continue

            # 1) même identifiant externe déjà importé
            existing = db.query(Transaction).filter(
                Transaction.account_id == wl_acc.id,
                Transaction.external_id == ext_id,
            ).first()
            adopted = False

            # 2) même hash (import CSV ou libellé identique)
            if not existing:
                existing = db.query(Transaction).filter(
                    Transaction.household_id == household_id,
                    Transaction.dedup_hash == dh,
                ).first()
                if existing and (not existing.external_id or existing.source == LEGACY_PROVIDER):
                    existing.external_id = ext_id
                    existing.source = PROVIDER
                    adopted = True

            # 3) opération GoCardless héritée (libellé formaté différemment)
            if not existing:
                existing = _find_or_adopt_legacy(db, wl_acc, tx_date, amount, adopted_legacy)
                if existing:
                    existing.external_id = ext_id
                    existing.source = PROVIDER
                    adopted_legacy.add(existing.id)
                    adopted = True

            if existing:
                changed = False
                if abs((existing.amount or 0) - amount) > 0.005:
                    existing.amount = amount
                    changed = True
                # Le libellé d'une opération reprise de l'ancien fournisseur
                # est conservé (catégories et règles de l'utilisateur).
                if not adopted and label and (existing.label or "") != label:
                    existing.label = label
                    changed = True
                if changed:
                    total_updated += 1
                else:
                    total_skipped += 1
            else:
                try:
                    from app.categorization import categorize_transaction as _cat
                    result = _cat(label=label, amount=amount, household_id=household_id, db=db, date=tx_date)
                    cat_id = None
                    if result.slug:
                        c = db.query(Category).filter(
                            Category.household_id == household_id,
                            Category.slug == result.slug,
                        ).first()
                        cat_id = c.id if c else None
                    payee_id_resolved = result.payee_id
                    cat_source = result.source
                    transfer_auto = True if result.is_transfer else None
                except Exception:
                    cat_id = payee_id_resolved = cat_source = transfer_auto = None

                new_tx = Transaction(
                    account_id=wl_acc.id,
                    household_id=household_id,
                    date=tx_date,
                    amount=amount,
                    label=label,
                    source=PROVIDER,
                    external_id=ext_id,
                    dedup_hash=dh,
                    category_id=cat_id,
                    payee_id=payee_id_resolved,
                    cat_source=cat_source,
                    is_transfer_override=transfer_auto,
                    review_status="pending",
                )
                db.add(new_tx)
                db.flush()
                new_tx_ids.append(new_tx.id)
                total_new += 1
            batch_hashes.add(dh)

    if accounts_read > 0:
        conn.last_synced_at = datetime.utcnow()
    conn.accounts_data = account_entries

    if session_gone:
        conn.status = "error"
        conn.error_message = SESSION_GONE_MESSAGE
        errors = [SESSION_GONE_MESSAGE]
    elif errors:
        conn.error_message = " · ".join(errors)[:1000]
    elif accounts_read > 0 or rate_limited_accounts:
        conn.error_message = None
    db.commit()

    if session_gone:
        sync_status = "error"
    elif rate_limited_accounts:
        sync_status = "rate_limited"
    elif errors and accounts_read == 0:
        sync_status = "error"
    elif errors:
        sync_status = "partial"
    else:
        sync_status = "ready"

    return {
        "connection_id": conn.id,
        "imported": total_new,
        "updated": total_updated,
        "skipped": total_skipped,
        "errors": errors,
        "rate_limited_accounts": rate_limited_accounts,
        "retry_after_seconds": 86400 if rate_limit_daily else (300 if rate_limited_accounts else None),
        "pending_accounts": [],
        "accounts_read": accounts_read,
        "status": sync_status,
        "history_days": history_used,
        "last_synced_at": _iso_utc(conn.last_synced_at),
        "new_tx_ids": new_tx_ids,
    }


@router.post("/sync/{connection_id}")
async def sync_transactions(
    connection_id: str,
    request: Request,
    days_back: int = Query(90, ge=1, le=720),
    initial_sync: bool = Query(False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Synchro déclenchée par l'utilisateur (présent → en-têtes PSU)."""
    household_id = current_user.household_id
    conn = db.query(BankConnection).filter(
        BankConnection.id == connection_id,
        BankConnection.household_id == household_id,
    ).first()
    if not conn:
        raise HTTPException(status_code=404, detail="Connexion introuvable")
    return await _sync_one_connection(
        conn, household_id, days_back, db,
        initial_sync=initial_sync, psu=_psu_headers(request),
    )


@router.post("/cron/sync-all")
async def cron_sync_all(
    request: Request,
    days_back: int = Query(7, ge=1, le=90),
    db: Session = Depends(get_db),
):
    """Cron nightly : synchronise toutes les connexions Enable Banking
    autorisées de tous les foyers. Auth : header X-Cron-Secret."""
    expected = (settings.CRON_SECRET or "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="CRON_SECRET non configuré côté serveur")
    provided = request.headers.get("X-Cron-Secret", "")
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=403, detail="Header X-Cron-Secret invalide")

    from sqlalchemy import text as _text
    from app.models import Household
    total_imported = total_updated = total_skipped = 0
    failures: list[dict] = []
    results: list[dict] = []
    skipped_legacy = 0
    for hh in db.query(Household).all():
        try:
            db.execute(_text("SELECT set_config('app.current_household_id', :h, true)"), {"h": str(hh.id)})
        except Exception:
            pass
        conns = db.query(BankConnection).filter(
            BankConnection.household_id == hh.id,
            BankConnection.status == "authorized",
        ).all()
        for conn in conns:
            if not eb.is_enablebanking_connection(conn.accounts_data):
                skipped_legacy += 1
                continue
            try:
                res = await _sync_one_connection(conn, hh.id, days_back, db)
                total_imported += res.get("imported", 0)
                total_updated += res.get("updated", 0)
                total_skipped += res.get("skipped", 0)
                results.append({
                    "connection_id": conn.id, "household_id": hh.id,
                    "imported": res.get("imported", 0), "updated": res.get("updated", 0),
                    "status": res.get("status"), "errors": res.get("errors", []),
                })
            except Exception as e:
                logger.error("[cron-sync] connection %s failed: %s", conn.id, e)
                failures.append({"connection_id": conn.id, "household_id": hh.id, "error": str(getattr(e, "detail", e))[:200]})

    return {
        "connections_synced": len(results),
        "connections_failed": len(failures),
        "connections_to_reconnect": skipped_legacy,
        "total_imported": total_imported,
        "total_updated": total_updated,
        "total_skipped": total_skipped,
        "results": results,
        "failures": failures,
        "completed_at": _iso_utc(datetime.utcnow()),
    }


# ─── Connexions : liste / diagnostic / rafraîchissement / suppression ──────

def _consent_expiry(conn: BankConnection) -> tuple[datetime | None, int]:
    """(date d'expiration, durée en jours) du consentement : `valid_until`
    renvoyé par la banque, sinon created_at + durée connue (90 j par défaut,
    connexions GoCardless)."""
    entries = eb.account_entries(conn.accounts_data)
    dates = [d for d in (_parse_iso_datetime(a.get("access_valid_until")) for a in entries) if d]
    if dates:
        exp = min(dates)
        days = round((exp - conn.created_at).total_seconds() / 86400) if conn.created_at else _access_days(None)
        return exp, max(0, days)
    known = []
    for a in entries:
        try:
            known.append(int(a["access_valid_days"]))
        except (KeyError, TypeError, ValueError):
            continue
    days = min(known) if known else 90
    return (conn.created_at + timedelta(days=days)) if conn.created_at else None, days


@router.get("/connections")
def list_connections(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    household_id = current_user.household_id
    if _purge_stale_pending(db, household_id):
        db.commit()
    rows = db.query(BankConnection).filter(
        BankConnection.household_id == household_id,
    ).order_by(BankConnection.created_at.desc()).all()
    now = datetime.utcnow()
    out = []
    for c in rows:
        status, error_message = c.status, c.error_message
        legacy = c.status == "authorized" and not eb.is_enablebanking_connection(c.accounts_data)
        if legacy:
            status, error_message = "error", LEGACY_RECONNECT_MESSAGE
        exp, _ = _consent_expiry(c)
        out.append({
            "id": c.id,
            "bank_name": c.bank_name,
            "bank_country": c.bank_country,
            "provider": LEGACY_PROVIDER if legacy else PROVIDER,
            "status": status,
            "accounts": eb.account_entries(c.accounts_data),
            "last_synced_at": _iso_utc(c.last_synced_at),
            "created_at": _iso_utc(c.created_at),
            "expires_at": _iso_utc(exp),
            "days_until_expiry": round((exp - now).total_seconds() / 86400, 1) if exp else None,
            "error_message": error_message,
        })
    return out


@router.get("/connections/{connection_id}/diagnose")
async def diagnose_connection(
    connection_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Santé d'une connexion : état local + statut réel de la session Enable
    Banking. Verdict ok / warning / expired / error + recommandation."""
    household_id = current_user.household_id
    conn = db.query(BankConnection).filter(
        BankConnection.id == connection_id,
        BankConnection.household_id == household_id,
    ).first()
    if not conn:
        raise HTTPException(status_code=404, detail="Connexion introuvable")

    result = {
        "connection_id": conn.id,
        "bank_name": conn.bank_name,
        "local_status": conn.status,
        "last_synced_at": _iso_utc(conn.last_synced_at),
        "created_at": _iso_utc(conn.created_at),
        "session_id": conn.session_id,
        "accounts_count": len(eb.account_entries(conn.accounts_data)),
        "verdict": "ok",
        "issues": [],
        "recommendation": None,
    }

    if conn.last_synced_at:
        age_hours = (datetime.utcnow() - conn.last_synced_at).total_seconds() / 3600
        result["last_sync_age_hours"] = round(age_hours, 1)
        if age_hours > 168:
            result["issues"].append(f"Dernière synchro il y a {int(age_hours / 24)} jours.")
            result["verdict"] = "warning"
    else:
        result["last_sync_age_hours"] = None
        result["issues"].append("Jamais synchronisé.")
        result["verdict"] = "warning"

    exp, consent_days = _consent_expiry(conn)
    if conn.created_at:
        result["connection_age_days"] = int((datetime.utcnow() - conn.created_at).total_seconds() / 86400)
        result["consent_valid_days"] = consent_days
    if exp:
        days_left = (exp - datetime.utcnow()).total_seconds() / 86400
        result["expires_at"] = _iso_utc(exp)
        if days_left <= 0:
            result["issues"].append("Consentement expiré.")
            result["verdict"] = "expired"
        elif days_left <= 7:
            result["issues"].append(f"Consentement expirant dans {max(1, int(days_left))} jour(s).")
            result["verdict"] = "warning"

    if conn.status == "authorized" and not eb.is_enablebanking_connection(conn.accounts_data):
        result["provider_status"] = "LEGACY"
        result["issues"].append("Connexion créée avec l'ancien fournisseur bancaire.")
        result["verdict"] = "expired"
    elif conn.session_id:
        try:
            session = await _eb("GET", f"/sessions/{conn.session_id}")
            status = (session.get("status") or "").upper()
        except SessionGone:
            status = "EXPIRED"
        except HTTPException as e:
            status = "unreachable"
            result["issues"].append(f"Impossible de joindre la banque : {e.detail}")
        result["provider_status"] = status
        if status in _SESSION_TERMINAL:
            result["verdict"] = "expired" if status in ("EXPIRED", "REVOKED", "CLOSED") else "error"
            result["issues"].append(f"Session bancaire : {status}. Reconnexion requise.")
            if conn.status != "error":
                conn.status = "error"
                conn.error_message = SESSION_GONE_MESSAGE
                db.commit()
        elif status == "AUTHORIZED" and conn.status == "error" and conn.accounts_data:
            result["issues"].append("La session bancaire est valide : état local corrigé.")
            conn.status = "authorized"
            conn.error_message = None
            db.commit()
    else:
        result["provider_status"] = "no_session"
        result["issues"].append("Autorisation jamais finalisée à la banque.")
        result["verdict"] = "error"

    if result["verdict"] == "expired":
        result["recommendation"] = "Reconnecte ta banque : Réglages → Comptes bancaires → Reconnecter."
    elif result["verdict"] == "warning":
        result["recommendation"] = "Clique « Sync » pour récupérer les dernières opérations. Si le problème persiste, reconnecte ta banque."
    elif result["verdict"] == "error":
        result["recommendation"] = "Supprime cette connexion puis reconnecte ta banque."
    return result


@router.post("/refresh/{connection_id}")
async def refresh_connection(
    connection_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Relit les comptes de la session (comptes ajoutés/retirés à la banque,
    ou complétion interrompue)."""
    household_id = current_user.household_id
    conn = db.query(BankConnection).filter(
        BankConnection.id == connection_id,
        BankConnection.household_id == household_id,
    ).first()
    if not conn:
        raise HTTPException(status_code=404, detail="Connexion introuvable")
    if not conn.session_id:
        raise HTTPException(status_code=400, detail="Autorisation jamais finalisée : relance la connexion.")
    if conn.accounts_data and not eb.is_enablebanking_connection(conn.accounts_data):
        raise HTTPException(status_code=409, detail=LEGACY_RECONNECT_MESSAGE)

    try:
        session = await _eb("GET", f"/sessions/{conn.session_id}")
        status = (session.get("status") or "").upper()
    except SessionGone:
        session, status = {}, "EXPIRED"

    if status in _SESSION_TERMINAL:
        conn.status = "error"
        conn.error_message = SESSION_GONE_MESSAGE
    else:
        _apply_entries(db, household_id, conn, await _reload_session_accounts(conn, session))
    db.commit()
    db.refresh(conn)
    return {
        "id": conn.id,
        "status": conn.status,
        "accounts": eb.account_entries(conn.accounts_data),
        "session_status": status or None,
    }


async def _close_session_safe(session_id: str) -> None:
    """Ferme la session Enable Banking en tâche de fond (best-effort)."""
    try:
        await _eb("DELETE", f"/sessions/{session_id}")
    except Exception as e:
        logger.warning("[enablebanking] delete session %s failed: %s", session_id, getattr(e, "detail", e))


@router.delete("/connections/{connection_id}", status_code=200)
async def delete_connection(
    connection_id: str,
    background_tasks: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Supprime la connexion ET les comptes synchronisés qui en dépendent
    (opérations en cascade). Les comptes manuels ne sont jamais touchés."""
    household_id = current_user.household_id
    conn = db.query(BankConnection).filter(
        BankConnection.id == connection_id,
        BankConnection.household_id == household_id,
    ).first()
    if not conn:
        raise HTTPException(status_code=404, detail="Connexion introuvable")

    external_ids = [a.get("id") for a in eb.account_entries(conn.accounts_data) if a.get("id")]
    deleted_accounts = deleted_transactions = 0
    if external_ids:
        to_delete = db.query(Account).filter(
            Account.household_id == household_id,
            Account.source.in_(SYNCED_SOURCES),
            Account.external_id.in_(external_ids),
        ).all()
        for acc in to_delete:
            deleted_transactions += db.query(Transaction).filter(Transaction.account_id == acc.id).count()
            db.delete(acc)
            deleted_accounts += 1

    bank_label = conn.bank_name or conn.id
    session_id = conn.session_id
    close_remote = bool(session_id) and eb.is_enablebanking_connection(conn.accounts_data)
    db.delete(conn)
    # Suppression locale d'abord : immédiate, même si la banque est lente.
    db.commit()
    if close_remote:
        background_tasks.add_task(_close_session_safe, session_id)

    logger.info("[banking] disconnected %s — removed %d accounts, %d transactions",
                bank_label, deleted_accounts, deleted_transactions)
    return {"deleted_accounts": deleted_accounts, "deleted_transactions": deleted_transactions}
