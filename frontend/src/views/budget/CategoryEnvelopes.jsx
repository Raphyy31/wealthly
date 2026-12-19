// ============================================================================
// Enveloppes du mois — une ligne par catégorie : dépensé / enveloppe, barre
// avec repère du rythme normal à ce jour, statut en clair, projection de fin
// de mois et tendance 6 mois. Clic = historique 12 mois de la catégorie.
// Les enveloppes se remplissent seules (moyenne 3 mois) ; on les ajuste d'un
// geste dans la vue Famille (budgets du foyer).
// ============================================================================
import { useMemo, useState } from 'react';
import { Pencil, Check, X, RotateCcw } from 'lucide-react';
import { buildEnvelopes, rollUpByTopCategory } from '../../budgetEnvelopes.js';
import { CatIcon } from '../../components/CatIcon.jsx';

const STATUS_COPY = {
  over: (r, fmt) => `dépassée de ${fmt(r.gap)}`,
  ahead: (r, fmt) => `en avance de ${fmt(r.gap)} sur le rythme`,
  new: () => 'nouvelle ce mois-ci',
  unassigned: () => 'à classer pour rejoindre une enveloppe',
  ok: (r, fmt, isCurrent) => {
    if (r.fixed) {
      if (r.spent >= r.envelope * 0.98) return 'payée ce mois-ci · charge fixe';
      if (r.spent === 0) return isCurrent ? `à venir · charge fixe` : 'non prélevée ce mois-là';
      return `en partie payée · reste ${fmt(r.envelope - r.spent)}`;
    }
    return isCurrent && r.envelope ? `reste ${fmt(Math.max(0, r.envelope - r.spent))}` : 'dans l’enveloppe';
  },
};

function Sparkline({ trend }) {
  const max = Math.max(1, ...trend.map(t => t.amount));
  return (
    <span className="env-spark" aria-hidden="true">
      {trend.map((t, i) => (
        <span
          key={t.month}
          className={i === trend.length - 1 ? 'is-current' : ''}
          style={{ height: `${Math.max(8, (t.amount / max) * 100)}%`, opacity: t.amount > 0 ? 1 : 0.25 }}
        />
      ))}
    </span>
  );
}

function EnvelopeEditor({ initial, onSave, onReset, onCancel }) {
  const [value, setValue] = useState(String(initial ?? ''));
  return (
    <span className="env-edit" onClick={(e) => e.stopPropagation()}>
      <input
        type="number"
        min="0"
        step="5"
        inputMode="decimal"
        value={value}
        autoFocus
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSave(Number(value) || 0);
          if (e.key === 'Escape') onCancel();
        }}
        aria-label="Montant de l’enveloppe"
      />
      <button type="button" className="env-icon-btn" onClick={() => onSave(Number(value) || 0)} aria-label="Enregistrer"><Check size={13}/></button>
      {onReset && <button type="button" className="env-icon-btn" onClick={onReset} title="Revenir au calcul automatique" aria-label="Revenir au calcul automatique"><RotateCcw size={13}/></button>}
      <button type="button" className="env-icon-btn" onClick={onCancel} aria-label="Annuler"><X size={13}/></button>
    </span>
  );
}

/** Calcul partagé par « Reste à dépenser » et la liste des enveloppes. */
export function useEnvelopes({ categoryMonthly, categories, month, currentMonth, userBudgets, canEditBudgets }) {
  const byTop = useMemo(() => rollUpByTopCategory(categoryMonthly, categories), [categoryMonthly, categories]);
  return useMemo(() => buildEnvelopes({
    byCat: byTop,
    month,
    currentMonth,
    userBudgets: canEditBudgets ? userBudgets : null,
  }), [byTop, month, currentMonth, userBudgets, canEditBudgets]);
}

// ── « Reste à dépenser » : LE chiffre du budget (modèle Revolut) ──────────
export function RemainingToSpend({ env, monthLabel, fmt }) {
  if (!env?.rows?.length || !env.totals.envelope) return null;
  const { totals, isCurrent, dayOfMonth, daysInMonth, elapsed } = env;
  const remaining = totals.envelope - totals.spent;
  const over = remaining < 0;
  const daysLeft = Math.max(0, daysInMonth - dayOfMonth);
  // Rythme : catégories variables uniquement (les charges fixes tombent en
  // une fois et fausseraient la comparaison).
  const variable = env.rows.filter(r => r.expectedToDate != null);
  const spentVar = variable.reduce((s, r) => s + r.spent, 0);
  const expectedVar = variable.reduce((s, r) => s + r.expectedToDate, 0);
  const paceGap = spentVar - expectedVar;
  const ahead = isCurrent && paceGap > 20 && paceGap > expectedVar * 0.1;
  const pct = Math.min(100, (totals.spent / totals.envelope) * 100);

  return (
    <section className={`rts-card ${over ? 'is-over' : ''}`} data-reveal>
      <div className="rts-main">
        <span className="rts-label">{isCurrent ? 'Reste à dépenser' : `Bilan · ${monthLabel}`}</span>
        <strong className="rts-value num">
          {over ? `−${fmt(Math.abs(remaining))}` : fmt(remaining)}
        </strong>
        <span className="rts-sub">
          {over ? 'au-delà de vos enveloppes' : `sur ${fmt(totals.envelope)} d’enveloppes`}
          {isCurrent && !over && daysLeft > 0 && <> · {daysLeft} jour{daysLeft > 1 ? 's' : ''} restant{daysLeft > 1 ? 's' : ''} · ≈ {fmt(remaining / daysLeft)} / jour</>}
          {isCurrent && daysLeft === 0 && <> · dernier jour du mois</>}
        </span>
      </div>
      <div className="rts-side">
        <span className="rts-bar" aria-hidden="true"><span style={{ width: `${pct}%` }}/></span>
        <span className="rts-facts">
          <span><b className="num">{fmt(totals.spent)}</b> dépensés</span>
          {isCurrent && elapsed < 0.95 && <span>≈ <b className="num">{fmt(totals.projection)}</b> en fin de mois</span>}
          {isCurrent && (
            <span className={ahead ? 'is-ahead' : ''}>
              {ahead ? `En avance de ${fmt(paceGap)} sur le rythme` : 'Dans le rythme du mois'}
            </span>
          )}
        </span>
      </div>
    </section>
  );
}

export function CategoryEnvelopes({
  categoryMonthly,
  categories,
  month,
  currentMonth,
  monthLabel,
  userBudgets,
  canEditBudgets,
  onSetBudget,
  onOpenHistory,
  fmt,
  env: providedEnv = null,
  hideTotal = false,   // « Reste à dépenser » affiche déjà le total
}) {
  const [editing, setEditing] = useState(null);
  const computedEnv = useEnvelopes({ categoryMonthly, categories, month, currentMonth, userBudgets, canEditBudgets });
  const env = providedEnv || computedEnv;

  const catOf = (id) => categories.find(c => c.id === id);
  const displayName = (id) => {
    if (id === 'joint-contribution') return 'Versement au compte commun';
    if (id === 'uncategorized') return 'À classer';
    return catOf(id)?.name || 'Autre';
  };

  if (!env.rows.length) return null;
  const { totals } = env;
  const pct = totals.envelope > 0 ? Math.min(100, (totals.spent / totals.envelope) * 100) : 0;

  return (
    <section className="env-card" data-reveal>
      <header className="env-head">
        <div>
          <h3>Enveloppes · {monthLabel}</h3>
          <p>
            Calculées sur vos 3 derniers mois{canEditBudgets ? ', ajustables d’un clic' : ''}.
            {' '}Cliquez une catégorie pour voir son historique.
          </p>
        </div>
        {!hideTotal && (
          <div className="env-total">
            <strong className="num">{fmt(totals.spent)}</strong>
            <span> / {fmt(totals.envelope)}</span>
            {env.isCurrent && env.elapsed < 0.95 && <small>≈ {fmt(totals.projection)} fin de mois</small>}
            <span className="env-total-bar"><span style={{ width: `${pct}%` }}/></span>
          </div>
        )}
      </header>

      <ul className="env-list">
        {env.rows.map(r => {
          const cat = catOf(r.catId);
          const fill = r.envelope ? Math.min(100, (r.spent / r.envelope) * 100) : 100;
          const pace = r.expectedToDate != null && r.envelope ? Math.min(100, (r.expectedToDate / r.envelope) * 100) : null;
          const copy = (STATUS_COPY[r.status] || STATUS_COPY.ok)(r, fmt, env.isCurrent);
          const isEditing = editing === r.catId;
          const editable = canEditBudgets && !['joint-contribution', 'uncategorized'].includes(r.catId);
          return (
            <li
              key={r.catId}
              className={`env-row status-${r.status}`}
              onClick={() => !isEditing && onOpenHistory?.(r.catId)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter' && !isEditing) onOpenHistory?.(r.catId); }}
            >
              <span className="env-icon" style={{ background: (cat?.color || '#9ca3af') + '22', color: cat?.color || 'var(--ink-3)' }} aria-hidden="true">
                <CatIcon icon={cat?.icon || (r.catId === 'joint-contribution' ? '👥' : null)} id={cat?.id} size={16}/>
              </span>
              <span className="env-main">
                <span className="env-line">
                  <strong>{displayName(r.catId)}</strong>
                  <Sparkline trend={r.trend}/>
                </span>
                <span className="env-bar" aria-hidden="true">
                  <span className="env-bar-fill" style={{ width: `${fill}%` }}/>
                  {pace != null && <span className="env-bar-pace" style={{ left: `${pace}%` }} title="Rythme normal à ce jour"/>}
                </span>
                <span className="env-status">
                  {copy}
                  {r.projection != null && r.status !== 'new' && !r.fixed && <> · ≈ {fmt(r.projection)} fin de mois</>}
                </span>
              </span>
              <span className="env-amounts">
                <strong className="num">{fmt(r.spent)}</strong>
                {isEditing ? (
                  <EnvelopeEditor
                    initial={r.envelope}
                    onSave={(v) => { setEditing(null); onSetBudget?.(r.catId, v); }}
                    onReset={r.source === 'budget' ? () => { setEditing(null); onSetBudget?.(r.catId, 0); } : null}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <span className="env-envelope">
                    {r.envelope ? <>/ {fmt(r.envelope)}{r.source === 'budget' && <em title="Enveloppe ajustée par vous"> ·ajustée</em>}</> : '—'}
                    {editable && (
                      <button
                        type="button"
                        className="env-icon-btn"
                        onClick={(e) => { e.stopPropagation(); setEditing(r.catId); }}
                        aria-label={`Ajuster l’enveloppe ${displayName(r.catId)}`}
                        title="Ajuster l’enveloppe"
                      >
                        <Pencil size={12}/>
                      </button>
                    )}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <style>{ENV_CSS}</style>
    </section>
  );
}

const ENV_CSS = `
.env-card { border: 1px solid var(--border); background: var(--bg-elev); border-radius: 12px; padding: 18px 18px 8px; margin: 18px 0; box-shadow: var(--shadow-sm); }
.env-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; margin-bottom: 8px; }
.env-head h3 { margin: 0; font: 600 16px var(--font-sans); color: var(--ink); }
.env-head p { margin: 4px 0 0; font: 400 12.5px var(--font-sans); color: var(--ink-3); max-width: 520px; }
.env-total { display: grid; justify-items: end; gap: 2px; font: 400 13px var(--font-sans); color: var(--ink-3); min-width: 190px; }
.env-total strong { font: 600 20px var(--font-sans); color: var(--ink); font-variant-numeric: tabular-nums; }
.env-total small { font-size: 11.5px; }
.env-total-bar { width: 190px; height: 5px; border-radius: 999px; background: var(--bg-sunk); overflow: hidden; margin-top: 4px; }
.env-total-bar span { display: block; height: 100%; background: var(--accent); border-radius: inherit; }
.env-list { list-style: none; margin: 0; padding: 0; }
.env-row { display: grid; grid-template-columns: 36px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 12px 6px; border-top: 1px solid var(--border); cursor: pointer; border-radius: 8px; transition: background .12s; }
.env-row:first-child { border-top: none; }
.env-row:hover { background: var(--bg-sunk); }
.env-row:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.env-icon { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; font-size: 16px; }
.env-main { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.env-line { display: flex; align-items: center; gap: 10px; min-width: 0; }
.env-line strong { font: 600 13.5px var(--font-sans); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.env-spark { display: inline-flex; align-items: flex-end; gap: 2px; height: 16px; flex-shrink: 0; }
.env-spark span { width: 4px; border-radius: 1px; background: color-mix(in srgb, var(--ink-3) 45%, transparent); }
.env-spark span.is-current { background: var(--accent); }
.env-bar { position: relative; height: 6px; border-radius: 999px; background: var(--bg-sunk); }
.env-bar-fill { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: var(--accent); }
.status-ahead .env-bar-fill { background: var(--warning); }
.status-over .env-bar-fill { background: var(--negative); }
.status-new .env-bar-fill, .status-unassigned .env-bar-fill { background: color-mix(in srgb, var(--ink-3) 50%, transparent); }
.env-bar-pace { position: absolute; top: -3px; width: 2px; height: 12px; margin-left: -1px; border-radius: 1px; background: var(--ink); opacity: .55; }
.env-status { font: 400 12px var(--font-sans); color: var(--ink-3); }
.status-ahead .env-status { color: var(--warning); }
.status-over .env-status { color: var(--negative); }
.env-amounts { display: grid; justify-items: end; gap: 2px; text-align: right; }
.env-amounts strong { font: 600 14px var(--font-sans); color: var(--ink); font-variant-numeric: tabular-nums; }
.env-envelope { display: inline-flex; align-items: center; gap: 4px; font: 400 12px var(--font-sans); color: var(--ink-3); font-variant-numeric: tabular-nums; }
.env-envelope em { font-style: normal; color: var(--accent); }
.env-icon-btn { display: inline-grid; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; color: var(--ink-3); cursor: pointer; }
.env-icon-btn:hover { background: var(--bg-sunk); color: var(--ink); }
.env-icon-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.env-edit { display: inline-flex; align-items: center; gap: 2px; }
.env-edit input { width: 84px; padding: 4px 6px; border: 1px solid var(--border-strong); border-radius: 6px; background: var(--bg); color: var(--ink); font: 500 12.5px var(--font-sans); text-align: right; }
.env-edit input:focus { outline: none; box-shadow: var(--focus-ring); }
@media (max-width: 640px) {
  .env-card { padding: 14px 12px 6px; }
  .env-total { justify-items: start; }
  .env-spark { display: none; }
}
`;
