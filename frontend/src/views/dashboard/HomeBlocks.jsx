// ============================================================================
// Accueil — blocs « où j'en suis ? » (refonte 2026-11-30, modèle Revolut)
//   AccountsStrip  : vos comptes en cartes horizontales (banque, solde)
//   MonthAtAGlance : ce mois-ci — reste à dépenser + 3 catégories qui bougent
//   RecentMoves    : les 5 derniers mouvements, vraiment affichés
// ============================================================================
import { ChevronRight, Plus } from 'lucide-react';
import { BankMark } from '../../components/ui/BankMark.jsx';
import { useEnvelopes } from '../budget/CategoryEnvelopes.jsx';
import { merchantDisplayName } from '../../merchants.js';
import { accountDisplayName, isBankSyncedSource } from '../../utils.js';
import { CatIcon } from '../../components/CatIcon.jsx';

const shortDate = (iso) => {
  try {
    return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(new Date(`${String(iso).slice(0, 10)}T12:00:00`));
  } catch { return iso; }
};

export function AccountsStrip({ accounts = [], accountBalances = {}, formatEUR, hidden, onAccountClick, onAddAccount }) {
  if (!accounts.length && !onAddAccount) return null;
  const sorted = [...accounts].sort((a, b) => (accountBalances[b.id] || 0) - (accountBalances[a.id] || 0));
  return (
    <section className="home-accounts" aria-label="Vos comptes" data-dash-reveal>
      <div className="home-accounts-row">
        {sorted.map(a => (
          <button key={a.id} type="button" className="home-account" onClick={() => onAccountClick?.(a)}>
            <span className="home-account-top">
              <BankMark bank={a.bank || a.name || '?'} size={26}/>
              {isBankSyncedSource(a.source) && <span className="home-account-sync" title="Synchronisé avec la banque">●</span>}
            </span>
            <span className="home-account-name">{accountDisplayName(a, accounts)}</span>
            <strong className="home-account-balance num">{hidden ? '···' : formatEUR(accountBalances[a.id] || 0)}</strong>
          </button>
        ))}
        {onAddAccount && (
          <button type="button" className="home-account home-account--add" onClick={onAddAccount}>
            <Plus size={18}/>
            <span className="home-account-name">Ajouter un compte</span>
          </button>
        )}
      </div>
    </section>
  );
}

export function MonthAtAGlance({ categoryMonthly, categories, currentMonth, budgets, canEditBudgets, formatEUR, hidden, onOpenBudget, onOpenCategory }) {
  const env = useEnvelopes({ categoryMonthly, categories, month: currentMonth, currentMonth, userBudgets: budgets, canEditBudgets });
  if (!env.rows.length) return null;
  const { totals } = env;
  const remaining = totals.envelope - totals.spent;
  const pct = totals.envelope > 0 ? Math.min(100, (totals.spent / totals.envelope) * 100) : 0;
  const nameOf = (id) => (id === 'joint-contribution' ? 'Versement au compte commun' : id === 'uncategorized' ? 'À classer' : categories.find(c => c.id === id)?.name || 'Autre');
  // Les 3 catégories qui bougent : dépassées / en avance d'abord, puis le
  // plus gros écart à la moyenne. Les charges fixes payées n'apprennent rien.
  const rank = (r) => (r.status === 'over' ? 3 : r.status === 'ahead' ? 2 : 0);
  const moving = env.rows
    .filter(r => !(r.fixed && r.status === 'ok') && r.status !== 'unassigned')
    .sort((a, b) => (rank(b) - rank(a)) || ((b.spent - b.avg) - (a.spent - a.avg)))
    .slice(0, 3);
  const money = (v) => (hidden ? '···' : formatEUR(v));

  return (
    <section className="home-month" aria-label="Ce mois-ci" data-dash-reveal>
      <header className="home-block-head">
        <span className="dash-eyebrow-label">Ce mois-ci</span>
        <button type="button" className="link-btn" onClick={onOpenBudget}>Voir le budget →</button>
      </header>
      <div className="home-month-main">
        <div>
          <strong className={`home-month-value num ${remaining < 0 ? 'is-over' : ''}`}>
            {remaining < 0 ? `−${money(Math.abs(remaining))}` : money(remaining)}
          </strong>
          <small>{remaining < 0 ? 'au-delà de vos enveloppes' : 'reste à dépenser'} · {money(totals.spent)} dépensés sur {money(totals.envelope)}</small>
        </div>
        <span className="home-month-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} className={remaining < 0 ? 'is-over' : ''}/></span>
      </div>
      {moving.length > 0 && (
        <ul className="home-month-list">
          {moving.map(r => {
            const cat = categories.find(c => c.id === r.catId);
            const note = r.status === 'over' ? `dépassée de ${money(r.gap)}`
              : r.status === 'ahead' ? `en avance de ${money(r.gap)}`
                : r.status === 'new' ? 'nouvelle ce mois-ci'
                  : r.envelope ? `reste ${money(Math.max(0, r.envelope - r.spent))}` : '';
            return (
              <li key={r.catId}>
                <button type="button" className={`home-month-row status-${r.status}`} onClick={() => onOpenCategory?.(r.catId)}>
                  <span className="home-month-icon" style={{ background: (cat?.color || '#9ca3af') + '22', color: cat?.color || 'var(--ink-3)' }} aria-hidden="true"><CatIcon icon={cat?.icon} id={cat?.id} size={16}/></span>
                  <span className="home-month-name">{nameOf(r.catId)}<small>{note}</small></span>
                  <span className="home-month-amt num">{money(r.spent)}{r.envelope ? <small> / {money(r.envelope)}</small> : null}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function RecentMoves({ transactions = [], accounts = [], categories = [], transferIds = new Set(), formatEUR, hidden, onOpenAll }) {
  const recent = [...transactions]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 5);
  return (
    <section className="home-recent" aria-label="Derniers mouvements" data-dash-reveal>
      <header className="home-block-head">
        <span className="dash-eyebrow-label">Derniers mouvements</span>
        <button type="button" className="link-btn" onClick={onOpenAll}>Toutes les opérations →</button>
      </header>
      {recent.length === 0 ? (
        <p className="home-empty">Aucune opération pour l’instant. Connectez une banque ou importez un relevé.</p>
      ) : (
        <ul className="home-recent-list">
          {recent.map(tx => {
            const cat = categories.find(c => c.id === tx.categoryId);
            const top = cat?.parent ? categories.find(c => c.id === cat.parent) : cat;
            const acc = accounts.find(a => a.id === tx.accountId);
            const isTransfer = transferIds.has(tx.id);
            return (
              <li key={tx.id}>
                <button type="button" className="home-recent-row" onClick={onOpenAll}>
                  <span className="home-recent-icon" style={{ background: isTransfer ? 'var(--bg-sunk)' : ((top?.color || '#9ca3af') + '22'), color: isTransfer ? 'var(--ink-2)' : (top?.color || 'var(--ink-3)') }} aria-hidden="true">
                    <CatIcon icon={isTransfer ? '↔' : (top?.icon || '?')} id={isTransfer ? 'transfer' : top?.id} size={16}/>
                  </span>
                  <span className="home-recent-name">
                    {merchantDisplayName(tx) || tx.label || 'Opération'}
                    <small>{shortDate(tx.date)}{acc ? ` · ${accountDisplayName(acc, accounts)}` : ''}{isTransfer ? ' · virement' : ''}</small>
                  </span>
                  <span className={`home-recent-amt num ${isTransfer ? 'is-transfer' : tx.amount >= 0 ? 'is-in' : ''}`}>
                    {hidden ? '···' : `${tx.amount >= 0 ? '+' : ''}${formatEUR(tx.amount)}`}
                  </span>
                  <ChevronRight size={14} className="home-recent-chev" aria-hidden="true"/>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
