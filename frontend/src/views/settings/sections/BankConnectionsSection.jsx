// Source: Settings.jsx lines 1391-1576 — BankConnectionsSection
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Cloud, Plus, RefreshCw, AlertCircle, Unlink, Activity, Clock3, CheckCircle2 } from 'lucide-react';
import * as api from '../../../api.js';
import { BankConnectModal } from '../../../components/BankConnectModal.jsx';
import { BankReconnectModal, reconnectStatus } from '../../../components/BankReconnectModal.jsx';
import { isDemoMode } from '../../../demoData.js';
import { formatBankName } from '../../../utils.js';

const DEMO_DISABLED_STYLE = { opacity: 0.5, pointerEvents: 'none', cursor: 'not-allowed' };
const DEMO_TOOLTIP = 'Indisponible en mode démo';

// Parse defensif d'un ISO timestamp en UTC. Si la string n'a pas de suffix
// Z ni d'offset (+HH:MM), JS la traite comme local time -> ecart de 1-2h
// pendant l'heure d'ete francaise. Bug remonte par user 2026-05-19
// ("sync il y a 5 min affiche il y a 2h"). Le backend envoie maintenant
// avec Z mais on garde le defensif pour les anciennes valeurs en cache.
function parseUtcIso(isoStr) {
  if (!isoStr) return null;
  const s = String(isoStr);
  // Detecte la presence d'un suffix timezone (Z ou +HH:MM ou -HH:MM).
  // Si absent, on suffixe Z pour forcer une lecture UTC.
  const hasTz = /[Z]$|[+-]\d{2}:?\d{2}$/.test(s);
  return new Date(hasTz ? s : s + 'Z');
}

// Helper "il y a Xj/Xh" pour rendre les dates de sync lisibles instantanément.
function relativeTime(isoStr) {
  const d0 = parseUtcIso(isoStr);
  if (!d0 || Number.isNaN(d0.getTime())) return 'jamais';
  const diffMs = Date.now() - d0.getTime();
  // Clamp negatif (clock skew leger) sur "a l'instant" plutot que "il y a -1 min".
  if (diffMs < 0) return 'à l\'instant';
  const min = Math.floor(diffMs / 60000);
  const h = Math.floor(min / 60);
  const d = Math.floor(h / 24);
  if (min < 1) return 'à l\'instant';
  if (min < 60) return `il y a ${min} min`;
  if (h < 24) return `il y a ${h} h`;
  if (d < 7) return `il y a ${d} ${d > 1 ? 'jours' : 'jour'}`;
  return `il y a ${Math.floor(d / 7)} sem.`;
}

// Stale = sync date > 24h. Critical = > 7 jours.
function syncFreshness(isoStr) {
  const d0 = parseUtcIso(isoStr);
  if (!d0 || Number.isNaN(d0.getTime())) return 'never';
  const ageH = (Date.now() - d0.getTime()) / 3600000;
  if (ageH > 168) return 'critical';
  if (ageH > 24) return 'stale';
  return 'fresh';
}

const isRateLimitMessage = (message) => /(?:^|\s)429(?:\s|:)|temporair(?:e|ement).*d[ée]bord|quota.*(?:gocardless|banque)|limite de rafra[iî]chissement/i.test(String(message || ''));
const RATE_LIMIT_COPY = 'Votre banque limite temporairement les mises à jour. Vos banques restent connectées et les dernières données sont conservées. Yotori Finance réessaiera plus tard.';

function retryDelayLabel(seconds) {
  if (!seconds || seconds <= 0) return null;
  if (seconds < 60) return 'moins d’une minute';
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} h`;
}

const diagnosticTitle = (verdict) => ({
  ok: 'Connexion opérationnelle',
  warning: 'Une vérification est conseillée',
  expired: 'Accès bancaire expiré',
  error: 'Reconnexion nécessaire',
})[verdict] || 'État de la connexion';

function friendlyDiagnosticIssue(issue) {
  const text = String(issue || '');
  if (/jamais synchronis/i.test(text)) return 'Aucune opération n’a encore été récupérée.';
  if (/dernière sync/i.test(text)) return text.replace('sync', 'mise à jour');
  if (/consentement.*expir/i.test(text)) return 'L’autorisation bancaire doit être renouvelée.';
  if (/statut.*(?:RJ|SU)|refus|suspend/i.test(text)) return 'La banque a refusé ou suspendu l’accès.';
  if (/impossible de joindre/i.test(text)) return 'Le service bancaire ne répond pas pour le moment.';
  if (/aucun session_id|jamais été complétée/i.test(text)) return 'Le parcours de connexion bancaire n’a pas été terminé.';
  if (/incohérence/i.test(text)) return 'L’état local a été remis à jour automatiquement.';
  return text.replace(/GoCardless\s*:\s*/i, '').replace(/\s*\(status\s+[A-Z]+\)/i, '');
}

function connectionState(connection, cooldownSeconds = 0) {
  if (connection.status === 'pending') return { color: 'var(--warning)', label: 'Autorisation à terminer', detail: 'Finalise le parcours bancaire pour activer la récupération.' };
  if (['error', 'expired', 'suspended'].includes(connection.status)) return { color: 'var(--negative)', label: 'Action requise', detail: 'Reconnecte cette banque pour reprendre les mises à jour.' };
  if (isRateLimitMessage(connection.error_message)) {
    const delay = retryDelayLabel(cooldownSeconds);
    return { color: 'var(--warning)', label: 'Mise à jour en pause', detail: `Dernières données conservées · ${delay ? `nouvel essai dans ${delay}` : 'nouvel essai automatique plus tard'}.` };
  }
  if (connection.error_message) return { color: 'var(--warning)', label: 'Récupération incomplète', detail: 'La connexion reste active, mais certaines opérations n’ont pas pu être actualisées.' };
  if (!connection.last_synced_at) return { color: 'var(--accent)', label: 'Première récupération en cours', detail: 'La banque prépare encore les opérations.' };
  return { color: 'var(--positive)', label: 'À jour', detail: `Dernier succès ${relativeTime(connection.last_synced_at)} · mise à jour automatique activée.` };
}

export function BankConnectionsSection() {
  const { t } = useTranslation();
  const demo = isDemoMode();
  const [connections, setConnections] = useState([]);
  const [loading, setLoading] = useState(false);
  const [picker, setPicker] = useState(false);
  const [reconnectConn, setReconnectConn] = useState(null); // connexion à reconnecter (ouvre le modal)
  const [syncingId, setSyncingId] = useState(null);
  const [refreshingId, setRefreshingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [syncMessage, setSyncMessage] = useState(null);
  const [diagId, setDiagId] = useState(null);          // connection actuellement en cours de diagnostic
  const [diagResult, setDiagResult] = useState(null);  // { connection_id, verdict, issues[], recommendation }
  const [cooldownSeconds, setCooldownSeconds] = useState(() => api.banking.getSyncCooldownSeconds?.() || 0);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.banking.listConnections();
      setConnections(list || []);
    } catch (e) {
      setSyncMessage({ kind: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return undefined;
    const timer = window.setInterval(() => {
      setCooldownSeconds(api.banking.getSyncCooldownSeconds?.() || 0);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  // Retour d'onglet (l'utilisateur revient du consentement banque ouvert
  // ailleurs, ou de l'app GoCardless mobile) → la liste se rafraîchit toute
  // seule. Avant : il fallait recharger la page pour voir l'état à jour.
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') reload(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [reload]);

  const handleSync = async (id) => {
    setSyncingId(id);
    setSyncMessage(null);
    try {
      const res = await api.banking.sync(id);
      if (res.status === 'rate_limited') {
        const remaining = Number(res.retry_after_seconds) || api.banking.getSyncCooldownSeconds?.() || 300;
        setCooldownSeconds(remaining);
        setSyncMessage({ kind: 'warn', text: `${RATE_LIMIT_COPY} Nouvel essai possible dans ${retryDelayLabel(remaining)}.` });
      } else if (res.status === 'processing' && !res.imported) {
        // GoCardless prépare encore les données côté banque → pas une erreur.
        setSyncMessage({ kind: 'warn', text: 'Ta banque prépare encore les opérations. Réessaie dans une minute — elles arriveront aussi automatiquement.' });
      } else if (res.status === 'error') {
        setSyncMessage({ kind: 'error', text: res.errors?.join(' · ') || 'Aucune opération n’a pu être récupérée.' });
      } else {
        setSyncMessage({
          kind: res.errors?.length ? 'warn' : 'ok',
          text: res.errors?.length
            ? t('settings.banks.syncedErrors', { imported: res.imported, skipped: res.skipped, errors: res.errors.join(', ') })
            : t('settings.banks.syncedSummary', { count: res.imported, imported: res.imported, skipped: res.skipped }),
        });
      }
      await reload();
    } catch (e) {
      setSyncMessage(isRateLimitMessage(e?.detail || e?.message)
        ? { kind: 'warn', text: RATE_LIMIT_COPY }
        : { kind: 'error', text: e.message });
    } finally {
      setSyncingId(null);
    }
  };

  const handleRefresh = async (id) => {
    setRefreshingId(id);
    setSyncMessage(null);
    try {
      const res = await api.banking.refreshConnection(id);
      if (res.accounts?.length > 0) {
        setSyncMessage({ kind: 'ok', text: t('settings.banks.fetchedAccounts', { count: res.accounts.length }) });
      } else {
        const debugKeys = res.debug_raw_keys ? ` (keys: ${res.debug_raw_keys.join(', ')})` : '';
        setSyncMessage({ kind: 'warn', text: t('settings.banks.noAccountsReturned', { status: res.session_status || '?', debug: debugKeys }) });
      }
      await reload();
    } catch (e) {
      setSyncMessage({ kind: 'error', text: e.message });
    } finally {
      setRefreshingId(null);
    }
  };

  const handleDiagnose = async (id) => {
    setDiagId(id);
    setDiagResult(null);
    setSyncMessage(null);
    try {
      const r = await api.banking.diagnose(id);
      setDiagResult(r);
    } catch (e) {
      setSyncMessage({ kind: 'error', text: `Diagnostic impossible : ${e?.detail || e?.message || 'erreur inconnue'}` });
    } finally {
      setDiagId(null);
    }
  };

  const handleDelete = async (id) => {
    setDeletingId(id);
    setConfirmDeleteId(null);
    setSyncMessage(null);
    try {
      await api.banking.deleteConnection(id);
      await reload();
    } catch (e) {
      setSyncMessage({ kind: 'error', text: e.message });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="card">
      <div className="card-header">
        <h3>
          <Cloud size={16} style={{ color: 'var(--accent)' }}/>
          {t('settings.banks.title')}
          {loading && <RefreshCw size={12} className="spin" style={{marginLeft:6,opacity:.5}}/>}
        </h3>
        <button
          className="ds-btn primary"
          style={demo ? { ...DEMO_DISABLED_STYLE, fontSize: 12, padding: '6px 14px' } : { fontSize: 12, padding: '6px 14px' }}
          onClick={() => !demo && setPicker(true)}
          title={demo ? DEMO_TOOLTIP : undefined}
        >
          <Plus size={13}/> {t('settings.banks.connect')}
        </button>
      </div>

      {syncMessage && (
        <div className="settings-info" style={{
          color: syncMessage.kind === 'error' ? 'var(--danger)' : syncMessage.kind === 'warn' ? 'var(--warning)' : 'var(--success)',
        }}>
          <AlertCircle size={14}/><span>{syncMessage.text}</span>
        </div>
      )}

      {connections.length === 0 && !loading && (
        <div className="empty-mini">
          <Cloud size={24}/>
          <p>{t('settings.banks.empty')}</p>
          <button
            className="ds-btn primary"
            style={demo ? { ...DEMO_DISABLED_STYLE, marginTop: 8 } : { marginTop: 8 }}
            onClick={() => !demo && setPicker(true)}
            title={demo ? DEMO_TOOLTIP : undefined}
          >
            {t('settings.banks.connectMine')}
          </button>
        </div>
      )}

      <div className="member-list">
        {connections.map((c) => (
          <div key={c.id} className="member-card">
            <span className="member-avatar large" style={{
              background: c.status === 'authorized' ? '#10b981' : c.status === 'error' ? '#ef4444' : '#f59e0b',
            }}>
              {formatBankName(c.bank_name, c.institution_name).charAt(0)}
            </span>
            <div className="member-card-info" style={{ flex: 1 }}>
              <div className="member-card-name">{formatBankName(c.bank_name, c.institution_name)}</div>
              <div className="member-card-role">
                <span style={{ color: connectionState(c, cooldownSeconds).color, fontWeight: 600 }}>{connectionState(c, cooldownSeconds).label}</span>
                {c.accounts?.length > 0 && ` · ${t('settings.banks.accountsCount', { count: c.accounts.length })}`}
                {reconnectStatus(c) !== 'ok' && ` · ${reconnectStatus(c) === 'expired' ? 'accès expiré' : `expire dans ${Math.max(0, Math.round(c.days_until_expiry || 0))} j`}`}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 3 }}>{connectionState(c, cooldownSeconds).detail}</div>
              {c.error_message && (
                <div style={{
                  fontSize: 11,
                  color: isRateLimitMessage(c.error_message) ? 'var(--warning)' : 'var(--danger-text)',
                  marginTop: 2,
                }}>
                  {isRateLimitMessage(c.error_message)
                    ? 'Mise à jour temporairement limitée · dernières données conservées'
                    : c.error_message}
                </div>
              )}
              {/* Diagnostic result (panneau dépliable sous la connexion) */}
              {diagResult && diagResult.connection_id === c.id && (
                <div className="bank-diag-result" style={{
                  marginTop: 10, padding: 12, borderRadius: 8,
                  background: diagResult.verdict === 'ok' ? 'var(--positive-soft)'
                            : diagResult.verdict === 'expired' || diagResult.verdict === 'error' ? 'var(--negative-soft)'
                            : 'var(--warning-soft)',
                  border: '1px solid ' + (diagResult.verdict === 'ok' ? 'var(--positive)'
                            : diagResult.verdict === 'expired' || diagResult.verdict === 'error' ? 'var(--negative)'
                            : 'var(--warning)'),
                  fontSize: 12,
                  color: 'var(--ink)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, marginBottom: 7 }}>
                    {diagResult.verdict === 'ok' ? <CheckCircle2 size={14}/> : <AlertCircle size={14}/>}
                    {diagnosticTitle(diagResult.verdict)}
                  </div>
                  {diagResult.last_sync_age_hours != null && (
                    <div>Dernière mise à jour réussie : il y a {diagResult.last_sync_age_hours} h</div>
                  )}
                  {diagResult.connection_age_days != null && (
                    <div>Autorisation bancaire active depuis {diagResult.connection_age_days} j.</div>
                  )}
                  {diagResult.issues?.length > 0 && (
                    <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                      {diagResult.issues.map((iss, i) => <li key={i}>{friendlyDiagnosticIssue(iss)}</li>)}
                    </ul>
                  )}
                  {diagResult.recommendation && (
                    <div style={{ marginTop: 8, fontStyle: 'italic', fontFamily: 'Geist, system-ui, sans-serif' }}>
                      → {diagResult.verdict === 'expired' || diagResult.verdict === 'error'
                        ? 'Utilise le bouton « Reconnecter » pour rétablir les mises à jour.'
                        : diagResult.verdict === 'warning'
                          ? 'Lance une mise à jour. Si elle échoue encore, reconnecte la banque.'
                          : 'Aucune action nécessaire.'}
                    </div>
                  )}
                </div>
              )}
            </div>
            {reconnectStatus(c) !== 'ok' && c.status !== 'pending' && (
              <button
                className="ds-btn primary"
                style={demo ? { ...DEMO_DISABLED_STYLE, fontSize: 11, padding: '5px 12px', whiteSpace: 'nowrap' } : { fontSize: 11, padding: '5px 12px', whiteSpace: 'nowrap' }}
                onClick={() => !demo && setReconnectConn(c)}
                title={demo ? DEMO_TOOLTIP : 'Reconnecter cette banque (consentement DSP2 à renouveler)'}
              >
                <RefreshCw size={12}/> Reconnecter
              </button>
            )}
            {c.status === 'authorized' && (
              <button
                className="ds-btn"
                style={{ fontSize: 11, padding: '5px 10px', whiteSpace: 'nowrap' }}
                onClick={() => handleDiagnose(c.id)}
                disabled={diagId === c.id}
                title="Vérifier si la connexion et l’autorisation bancaire fonctionnent"
              >
                <Activity size={12} className={diagId === c.id ? 'spin' : ''}/> Vérifier l’état
              </button>
            )}
            {c.status === 'authorized' && (!c.accounts || c.accounts.length === 0) && (
              <button
                className="ds-btn primary"
                style={{ fontSize: 11, padding: '5px 12px', whiteSpace: 'nowrap' }}
                onClick={() => handleRefresh(c.id)}
                disabled={refreshingId === c.id}
                title={t('settings.banks.fetchAccountsTitle')}
              >
                <RefreshCw size={12} className={refreshingId === c.id ? 'spin' : ''}/> {t('settings.banks.fetchAccounts')}
              </button>
            )}
            {c.status === 'authorized' && c.accounts?.length > 0 && (
              <button
                className="ds-btn"
                style={{ fontSize: 11, padding: '5px 10px', whiteSpace: 'nowrap' }}
                onClick={() => handleSync(c.id)}
                disabled={syncingId === c.id || cooldownSeconds > 0}
                title={cooldownSeconds > 0 ? `Nouvel essai dans ${retryDelayLabel(cooldownSeconds)}` : 'Récupérer les dernières opérations'}
              >
                {cooldownSeconds > 0 ? <Clock3 size={12}/> : <RefreshCw size={12} className={syncingId === c.id ? 'spin' : ''}/>} {cooldownSeconds > 0 ? `Pause ${retryDelayLabel(cooldownSeconds)}` : 'Mettre à jour'}
              </button>
            )}
            {confirmDeleteId === c.id ? (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{t('confirms.confirmShort')}</span>
                <button
                  className="ds-btn danger"
                  style={{ fontSize: 11, padding: '4px 10px' }}
                  onClick={() => handleDelete(c.id)}
                  disabled={deletingId === c.id}
                >
                  {deletingId === c.id ? <RefreshCw size={11} className="spin"/> : t('actions.yes')}
                </button>
                <button
                  className="ds-btn"
                  style={{ fontSize: 11, padding: '4px 10px' }}
                  onClick={() => setConfirmDeleteId(null)}
                >
                  {t('actions.no')}
                </button>
              </div>
            ) : (
              <button
                className="icon-btn-sm"
                title={t('settings.banks.disconnect')}
                onClick={() => setConfirmDeleteId(c.id)}
                disabled={deletingId === c.id}
              >
                <Unlink size={13}/>
              </button>
            )}
          </div>
        ))}
      </div>

      <p className="settings-footnote" dangerouslySetInnerHTML={{ __html: t('settings.banks.footnote') }} />

      {picker && <BankConnectModal onClose={() => { setPicker(false); reload(); }}/>}
      {reconnectConn && (
        <BankReconnectModal
          connections={[reconnectConn]}
          onClose={() => setReconnectConn(null)}
        />
      )}
    </section>
  );
}
