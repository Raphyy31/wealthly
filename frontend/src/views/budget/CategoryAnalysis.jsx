// ============================================================================
// Budget › Analyse — dépenses par catégorie sur 12 mois. Une ligne par
// catégorie : 12 barres, moyenne, mois en cours et écart à la moyenne.
// Clic = historique détaillé (marchands, opérations du mois).
// ============================================================================
import { useMemo, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { buildCategoryHistory, rollUpByTopCategory } from '../../budgetEnvelopes.js';
import { CategoryHistoryPanel } from './CategoryHistoryPanel.jsx';
import { CatIcon } from '../../components/CatIcon.jsx';

const monthShort = (m) => new Intl.DateTimeFormat('fr-FR', { month: 'narrow' }).format(new Date(`${m}-02`));

export function CategoryAnalysis({ categoryMonthly = {}, categories = [], transactions = [], currentMonth, fmt }) {
  const [openCat, setOpenCat] = useState(null);
  const byTop = useMemo(() => rollUpByTopCategory(categoryMonthly, categories), [categoryMonthly, categories]);
  const rows = useMemo(() => Object.entries(byTop)
    .map(([catId, months]) => ({ catId, ...buildCategoryHistory({ months, month: currentMonth }) }))
    .filter(r => r.total12 > 0)
    .sort((a, b) => b.total12 - a.total12), [byTop, currentMonth]);

  const nameOf = (id) => {
    if (id === 'joint-contribution') return 'Versement au compte commun';
    if (id === 'uncategorized') return 'À classer';
    return categories.find(c => c.id === id)?.name || 'Autre';
  };

  if (!rows.length) return null;
  const total12 = rows.reduce((s, r) => s + r.total12, 0);

  return (
    <section className="cana-card" data-reveal>
      <header className="cana-head">
        <div>
          <h3>Dépenses par catégorie</h3>
          <p>12 derniers mois · la barre verte est le mois en cours. Cliquez pour le détail.</p>
        </div>
        <div className="cana-total">
          <small>Total 12 mois</small>
          <strong className="num">{fmt(total12)}</strong>
        </div>
      </header>
      <ul className="cana-list">
        {rows.map(r => {
          const cat = categories.find(c => c.id === r.catId);
          const max = Math.max(1, ...r.series.map(p => p.amount));
          const delta = r.deltaPct;
          return (
            <li key={r.catId}>
              <button type="button" className="cana-row" onClick={() => setOpenCat(r.catId)}>
                <span className="cana-icon" style={{ background: (cat?.color || '#9ca3af') + '22', color: cat?.color || 'var(--ink-3)' }} aria-hidden="true">
                  <CatIcon icon={cat?.icon || (r.catId === 'joint-contribution' ? '👥' : null)} id={cat?.id} size={16}/>
                </span>
                <span className="cana-name">
                  <strong>{nameOf(r.catId)}</strong>
                  <small>moyenne {fmt(r.avg)} / mois</small>
                </span>
                <span className="cana-bars" aria-hidden="true">
                  {r.series.map((p, i) => (
                    <span key={p.month} title={`${p.month} : ${fmt(p.amount)}`}>
                      <span
                        className={i === r.series.length - 1 ? 'is-current' : ''}
                        style={{ height: `${Math.max(4, (p.amount / max) * 100)}%`, opacity: p.amount > 0 ? 1 : 0.25 }}
                      />
                      <em>{monthShort(p.month)}</em>
                    </span>
                  ))}
                </span>
                <span className="cana-now">
                  <strong className="num">{fmt(r.current)}</strong>
                  {delta != null && (
                    <small className={delta > 10 ? 'up' : delta < -10 ? 'down' : ''}>
                      {delta > 0 ? '+' : ''}{delta} % vs moy.
                    </small>
                  )}
                </span>
                <ChevronRight size={15} className="cana-chev" aria-hidden="true"/>
              </button>
            </li>
          );
        })}
      </ul>
      {openCat && (
        <CategoryHistoryPanel
          catId={openCat}
          categoryMonthly={categoryMonthly}
          categories={categories}
          transactions={transactions}
          month={currentMonth}
          fmt={fmt}
          onClose={() => setOpenCat(null)}
        />
      )}
      <style>{CANA_CSS}</style>
    </section>
  );
}

const CANA_CSS = `
.cana-card { border: 1px solid var(--border); background: var(--bg-elev); border-radius: 12px; padding: 18px 18px 8px; margin: 0 0 18px; box-shadow: var(--shadow-sm); }
.cana-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; margin-bottom: 6px; }
.cana-head h3 { margin: 0; font: 600 16px var(--font-sans); color: var(--ink); }
.cana-head p { margin: 4px 0 0; font: 400 12.5px var(--font-sans); color: var(--ink-3); }
.cana-total { display: grid; justify-items: end; gap: 2px; }
.cana-total small { font: 500 11px var(--font-sans); color: var(--ink-3); }
.cana-total strong { font: 600 18px var(--font-sans); color: var(--ink); font-variant-numeric: tabular-nums; }
.cana-list { list-style: none; margin: 0; padding: 0; }
.cana-list li + li { border-top: 1px solid var(--border); }
.cana-row { width: 100%; display: grid; grid-template-columns: 36px minmax(140px, 1fr) minmax(180px, 2fr) 110px 16px; gap: 14px; align-items: center; padding: 10px 6px; border: 0; background: none; text-align: left; cursor: pointer; border-radius: 8px; color: inherit; font: inherit; }
.cana-row:hover { background: var(--bg-sunk); }
.cana-row:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.cana-icon { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; font-size: 16px; }
.cana-name { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.cana-name strong { font: 600 13.5px var(--font-sans); color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cana-name small { font: 400 11.5px var(--font-sans); color: var(--ink-3); }
.cana-bars { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 3px; height: 40px; align-items: end; }
.cana-bars > span { position: relative; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; padding-bottom: 12px; }
.cana-bars > span > span { width: 100%; max-width: 12px; border-radius: 2px 2px 0 0; background: color-mix(in srgb, var(--ink-3) 40%, transparent); }
.cana-bars > span > span.is-current { background: var(--accent); }
.cana-bars em { position: absolute; bottom: 0; font: 500 9px var(--font-sans); font-style: normal; color: var(--ink-3); text-transform: uppercase; }
.cana-now { display: grid; justify-items: end; gap: 2px; }
.cana-now strong { font: 600 14px var(--font-sans); color: var(--ink); font-variant-numeric: tabular-nums; }
.cana-now small { font: 500 11px var(--font-sans); color: var(--ink-3); }
.cana-now small.up { color: var(--negative); }
.cana-now small.down { color: var(--positive); }
.cana-chev { color: var(--ink-3); }
@media (max-width: 760px) {
  .cana-row { grid-template-columns: 32px minmax(0, 1fr) auto; }
  .cana-bars, .cana-chev { display: none; }
}
`;
