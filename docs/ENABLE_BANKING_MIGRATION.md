# Bascule GoCardless → Enable Banking

**État au 2026-12-02 : bascule déployée en prod** (`main` 54a4df3+). Le code a
été recoupé avec la référence officielle de l'API (codes d'erreur, statuts,
unités). Prod : `GET /health` → `"enable_banking": "not_configured"` tant que
les variables Railway ne sont pas posées (voir plus bas) — toute la partie
bancaire répond alors 503 « non configurée ».

## Ce qui est en place
- `app/config.py` : variables `ENABLE_BANKING_*`. La redirection par défaut vaut
  `https://wealthly-six.vercel.app/`, **avec le slash final**, à l'identique de
  l'application déclarée dans le control panel.
- `app/services/enablebanking.py` : JWT d'application (RS256, `kid` =
  Application ID, 1 h, mis en cache), lecture de la clé (base64 ou PEM brut),
  fonctions de mapping (`pick_balance`, `signed_amount`, `tx_label`,
  `tx_external_id`, `account_entry`, `is_enablebanking_connection`).
- `app/routers/banking.py` : client `_eb` + endpoints, mêmes routes et mêmes
  formes de réponse qu'avant pour le front.
- Front : callback `?code=&state=&error=` → `/banking/complete`, libellés
  neutres, `isBankSyncedSource()` accepte `gocardless` et `enablebanking`.
- `main.py` journalise l'état de la configuration au démarrage
  (`[enablebanking] configured (...)` ou la raison de l'échec).

## Correspondance des endpoints

| Endpoint Yotori | Appel Enable Banking |
|---|---|
| `GET /banks` | `GET /aspsps?country=FR&psu_type=personal`, cache 6 h. `id` = `name` de l'ASPSP. |
| `POST /connect` | `POST /auth` (`valid_until` = min(`ENABLE_BANKING_CONSENT_DAYS`, `maximum_consent_validity` de la banque)). Connexion `pending`, `session_id` vide. |
| `POST /complete` | `{state, code}` → `POST /sessions {code}`, `session_id` persisté aussitôt. Si `session_id` est déjà posé → `GET /sessions/{id}` (un code ne sert qu'une fois). `{state, error}` → connexion en erreur. |
| `POST /sync/{id}` | `GET /accounts/{uid}/balances` puis `/transactions?date_from=` en suivant `continuation_key`. Seuls `BOOK`/`OTHR` (ou sans statut) sont importés. En-têtes `Psu-Ip-Address` + `Psu-User-Agent` quand l'utilisateur est présent (IP publique uniquement). Période refusée (`*PERIOD*`) → nouvel essai sur 89 j, mémorisé par compte (`history_days`). |
| `POST /refresh/{id}` | `GET /sessions/{id}` puis `GET /accounts/{uid}/details`. |
| `GET /connections/{id}/diagnose` | `GET /sessions/{id}` → `provider_status` (AUTHORIZED, EXPIRED, REVOKED, CLOSED, CANCELLED, INVALID…). |
| `DELETE /connections/{id}` | Suppression locale d'abord, puis `DELETE /sessions/{id}` en tâche de fond. |
| `POST /reconnect/{id}` | Comme `/connect`. Connexion GoCardless : ASPSP retrouvé par BIC (suffixe de l'institution, 8 premiers caractères), sinon par nom normalisé. |
| `POST /cron/sync-all` | Toutes les connexions Enable Banking autorisées, foyer par foyer (RLS). Les connexions GoCardless sont comptées dans `connections_to_reconnect` et ignorées. |

## Erreurs
- `*RATE_LIMIT*` + `ASPSP` : quota journalier de la banque → HTTP 429 sans
  nouvel essai, la synchro passe en `rate_limited` (`retry_after_seconds` 86 400).
- Autre `RATE_LIMIT`, 5xx, `*TIMEOUT*`, réseau : 3 essais (1,5 s puis 3 s).
- `*SESSION*` + EXPIRED/CLOSED/REVOKED/NOT_EXIST/INVALID/CANCELLED :
  `SessionGone` → connexion en erreur, « reconnecte ta banque ».
- 401 Enable Banking hors session : JWT régénéré une fois, puis 502 « vérifie
  ENABLE_BANKING_APP_ID et la clé ». Jamais de 401 renvoyé au front (il
  déconnecterait l'utilisateur).
- Messages dédiés (`_KNOWN_ERRORS`) : `NO_ACCOUNTS_ADDED` (mode restreint,
  compte non lié dans le control panel), `REDIRECT_URI_NOT_ALLOWED`,
  `EXPIRED_AUTHORIZATION_CODE`, `WRONG_AUTHORIZATION_CODE`,
  `ALREADY_AUTHORIZED`, `PSU_HEADER_NOT_PROVIDED`, `WRONG_ASPSP_PROVIDED`.
- Autres 400/422 → HTTP 400 (requête refusée, pas de nouvel essai) ; 408 et
  5xx → retentés.

## Reprise des connexions GoCardless
- `/connections` renvoie `status:"error"`, `provider:"gocardless"` et un
  message « reconnecte ta banque » → la modale de reconnexion s'affiche.
- `/sync` sur une telle connexion → 409 avec le même message.
- Au retour de la reconnexion, `/complete` supprime l'ancienne connexion
  (IBAN ou `identification_hash` communs).
- À la première synchro, le compte `gocardless` est rattaché par IBAN
  (`external_id` → uid Enable Banking, `source` → `enablebanking`). Chaque
  opération est d'abord cherchée par identifiant, puis par hash, puis parmi
  les opérations `gocardless` du même compte, même jour et même montant (une
  opération héritée n'est reprise qu'une fois). Le libellé d'une opération
  reprise est conservé.

## Railway (à faire)
- `ENABLE_BANKING_APP_ID` = l'ID de l'application « WealthLy » (control panel)
- `ENABLE_BANKING_PRIVATE_KEY_B64` = base64 du `.pem` sur une ligne
  (`base64 -i cle.pem | tr -d '\n'` sur Mac)
- `ENABLE_BANKING_REDIRECT_URI` : facultatif, à poser seulement si l'URL
  déclarée dans le control panel n'est pas `https://wealthly-six.vercel.app/`.
- Après déploiement, ouvrir
  `https://wealthly-production-45aa.up.railway.app/health` : il doit afficher
  `"enable_banking": "configured"` (`key_unusable` = clé illisible, mauvais
  base64 ou mauvais fichier). Le détail est dans les logs Railway, ligne
  `[enablebanking] …` au démarrage.
- Mode **Restricted** : seuls les comptes liés dans le control panel
  (« Linked accounts ») sont lisibles. Usage commercial = contrat + KYB.
- Les variables `GOCARDLESS_*` peuvent être retirées.
