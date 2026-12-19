"""
Per-IP rate limiting on auth endpoints.

We expose a single Limiter instance so both main.py (to register the exception
handler + set app.state.limiter) and routers/auth.py (for the decorators) bind
to the same one.

Limits are intentionally generous for legitimate users on shared NATs (offices,
mobile carriers) but tight enough to slow down credential-stuffing or password-
reset spamming.
"""
import ipaddress

from fastapi import Request
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.config import settings


def client_ip(request: Request) -> str:
    """IP réelle du client derrière le proxy Railway.

    Sans ça, la clé du limiteur était l'adresse de la connexion directe, c'est-
    à-dire le proxy Railway : TOUS les utilisateurs partageaient alors les mêmes
    quotas (10 connexions/min, 10 configurations 2FA/heure…) et recevaient des
    429 au hasard dès que l'app avait un peu de trafic.

    On lit X-Forwarded-For de DROITE à gauche et on prend la première adresse
    publique : les entrées de droite sont ajoutées par les proxys (adresses
    privées / CGNAT ignorées), un client ne peut injecter qu'à GAUCHE. Ça reste
    juste que Railway ajoute ou non sa propre IP en dernier, et un faux
    X-Forwarded-For envoyé par le client n'est jamais lu.
    Sans adresse publique (dev local, tests), repli sur l'ancienne règle
    TRUSTED_PROXY_HOPS puis sur l'adresse de la connexion directe.
    """
    direct = request.client.host if request.client else None
    xff = request.headers.get("x-forwarded-for")
    hops = [h.strip() for h in xff.split(",") if h.strip()] if xff else []

    def _ip(val):
        try:
            return ipaddress.ip_address(val)
        except (ValueError, TypeError):
            return None

    for hop in reversed(hops):
        ip = _ip(hop)
        if ip is not None and ip.is_global:
            return str(ip)

    candidate = None
    if hops:
        n = max(0, int(getattr(settings, "TRUSTED_PROXY_HOPS", 1) or 1))
        idx = len(hops) - 1 - n
        candidate = hops[idx] if 0 <= idx < len(hops) else hops[-1]
    for val in (candidate, direct):
        if _ip(val) is not None:
            return val
    return direct or get_remote_address(request)


limiter = Limiter(key_func=client_ip)


def rate_limit_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    """Custom 429 handler — returns the French message users see in toasts."""
    return JSONResponse(
        status_code=429,
        content={"detail": "Trop de tentatives. Réessayez dans quelques instants."},
    )
