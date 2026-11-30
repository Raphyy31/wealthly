# Bascule GoCardless → Enable Banking

État au 2026-11-30, branche `feat/enable-banking`.

## Déjà en place
- `app/config.py` : variables `ENABLE_BANKING_*`. La redirection par défaut vaut
  `https://wealthly-six.vercel.app/`, **avec le slash final**, à l'identique de
  l'application déclarée dans le control panel.
- `app/services/enablebanking.py` : signature du JWT d'application (RS256,
  `kid` = Application ID, TTL 1 h, mis en cache) et lecture de la clé (base64
  ou PEM brut). On y trouve aussi les fonctions de mapping, sans appel réseau :
  `pick_balance` (priorité ITAV, CLAV, CLBD…), `signed_amount` (le signe vient
  de `credit_debit_indicator`, car l'API renvoie des montants positifs),
  `tx_label`, `tx_external_id`, `account_entry` et `is_enablebanking_connection`.
- `main.py` journalise l'état de la configuration au démarrage.

## Reste à faire : `app/routers/banking.py`
Ce fichier n'a pas pu être écrit depuis le poste Sanso, car le hook « Audit
Claude » bloque le code Python qui appelle internet. Les endpoints et la forme
des réponses restent identiques, le front ne change presque pas.

| Endpoint Yotori | Appel Enable Banking |
|---|---|
| `GET /banks` | `GET /aspsps?country=FR&psu_type=personal`. `id` = `name` de l'ASPSP. Mettre la liste en cache 6 h. |
| `POST /connect` | `POST /auth` avec `{access:{valid_until}, aspsp:{name,country}, state, redirect_url, psu_type:"personal"}` et renvoyer `url`. `valid_until` = min(180 j, `maximum_consent_validity` de l'ASPSP). `session_id` reste vide jusqu'au retour. |
| `POST /complete` | Le front envoie `{state, code}` ou `{state, error}`. Appeler `POST /sessions {code}`, qui renvoie `session_id` et `accounts[]`. Stocker `account_entry(...)` pour chaque compte (`id` = `uid`, `provider:"enablebanking"`). Ne jamais réutiliser un code : si `session_id` est déjà posé, faire `GET /sessions/{id}`. |
| `POST /sync/{id}` | `GET /accounts/{uid}/balances` puis `GET /accounts/{uid}/transactions?date_from=` en suivant `continuation_key`. Ignorer `status == "PDNG"`. Transmettre les en-têtes `Psu-Ip-Address` et `Psu-User-Agent` quand l'utilisateur est présent, ce qui lève le quota DSP2 d'environ 4 accès par jour. Si la banque refuse la période (`*PERIOD*`), réessayer sur 89 jours. |
| `POST /refresh/{id}` | `GET /sessions/{id}` : relire les comptes (les uid seuls), puis `GET /accounts/{uid}/details`. |
| `GET /connections/{id}/diagnose` | `GET /sessions/{id}` : `status` peut valoir AUTHORIZED, EXPIRED, REVOKED, CLOSED, CANCELLED ou INVALID. |
| `DELETE /connections/{id}` | `DELETE /sessions/{id}` en tâche de fond, après le commit local. |
| `POST /reconnect/{id}` | Comme `/connect`. Pour une connexion GoCardless, retrouver l'ASPSP grâce au BIC en suffixe de l'identifiant d'institution (`BNP_PARIBAS_BNPAFRPP`), sinon par nom normalisé. |

Points à conserver de l'implémentation GoCardless :
- La purge des connexions en attente : un clic ne doit pas créer de doublon.
- Le RLS (`set_rls_context`) dans la synchro et le cron.
- Les 3 niveaux de dédoublonnage des opérations.
- Le passage en `rate_limited` sans tomber en erreur.
- Le marqueur `initial_sync_complete` par compte.
- La catégorisation automatique à l'import.

Erreurs (corps `{error, message}`) :
- `*RATE_LIMIT*` + `ASPSP` correspond au quota journalier de la banque, donc HTTP 429 sans nouvel essai.
- `*SESSION*` + EXPIRED, CLOSED, REVOKED ou NOT_EXIST : il faut reconnecter.
- 5xx, réseau ou `*TIMEOUT*` : 3 essais, puis le compte passe en « processing ».

Reprise des connexions GoCardless : `is_enablebanking_connection()` renvoie faux.
Dans ce cas, `/connections` doit renvoyer `status:"error"` et un message « à
reconnecter ».
- `Account.source` : nouvelle valeur `enablebanking`. Les comptes `gocardless`
  sont rattachés par IBAN, puis `source` est mise à jour.
- Opérations héritées : avant de créer une opération, adopter celle qui a le
  même compte, le même jour et le même montant avec `source="gocardless"`.
  Cela évite les doublons à la reconnexion.

Côté front : **fait** (branche `feat/enable-banking`). Le callback lit
`?code=&state=&error=&error_description=` (et toujours `?ref=` pour
GoCardless), puis les transmet à `api.banking.complete(state, { code, error, errorDescription })`
sous la forme `{state, code?, error?, error_description?}`. Un code n'est
échangé qu'une fois, sans relance. Les autres changements :
- `formatBankName` renvoie tel quel un nom sans `_` ;
- les libellés « GoCardless » visibles par l'utilisateur sont neutralisés ;
- `isBankSyncedSource()` accepte les sources `gocardless` et `enablebanking`.

Il ne reste donc que `backend/app/routers/banking.py` à réécrire.

## Railway
- `ENABLE_BANKING_APP_ID` = l'ID de l'application « WealthLy » (control panel)
- `ENABLE_BANKING_PRIVATE_KEY_B64` = base64 du `.pem`
- Mode **Restricted** : seuls les comptes liés dans le control panel
  (« Linked accounts ») sont lisibles. Usage commercial = contrat + KYB.
