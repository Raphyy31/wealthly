// ============================================================================
// Historique d'une catégorie — 12 mois en barres + moyenne, écart du mois,
// principaux marchands, et les opérations du mois sélectionné (clic sur une
// barre pour changer de mois).
// ============================================================================
import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { ResponsiveModal } from '../../components/ui/ResponsiveModal.jsx';
import { buildCategoryHistory, rollUpByTopCategory } from '../../budgetEnvelopes.js';
import { merchantDisplayName } from '../../merchants.js';
import { formatDate } from '../../utils.js';
import { CatIcon } from '../../components/CatIcon.jsx';

const monthShort = (m) => new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(new Date(`${m}-02`)).replace('.', '');
const monthLong = (m) => {
  const s = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(new Date(`${m}-02`));
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export function CategoryHistoryPanel({ catId, categoryMonthly, categories, transactions, month, fmt, onClose }) {
  const [selected, setSelected] = useState(month);
  const cat = categories.find(c => c.id === catId);
  const name = catId === 'joint-contribution' ? 'Versement au compte commun'
    : catId === 'uncategorized' ? 'À classer'
      : cat?.name || 'Catégorie';

  const months = useMemo(() => rollUpByTopCategory(categoryMonthly, categories)[catId] || {}, [categoryMonthly, categories, catId]);
  const history = useMemo(() => buildCategoryHistory({ months, month }), [months, month]);
  const txById = useMemo(() => new Map(transactions.map(t => [t.id, t])), [transactions]);

  // Principaux marchands sur les 12 mois affichés.
  const merchants = useMemo(() => {
    const range = new Set(history.series.map(s => s.month));
    const acc = new Map();
    for (const [m, cell] of Object.entries(months)) {
      if (!range.has(m)) continue;
      for (const part of cell.txs || []) {
        const tx = txById.get(part.id);
        const key = merchantDisplayName(tx) || 'Autre';
        const cur = acc.get(key) || { name: key, total: 0, count: 0 };
        cur.total += part.amount;
        cur.count += 1;
        acc.set(key, cur);
      }
    }
    return [...acc.values()].sort((a, b) => b.total - a.total).slice(0, 5);
  }, [months, history, txById]);

  const selectedTxs = useMemo(() => (months[selected]?.txs || [])
    .map(part => ({ ...part, tx: txById.get(part.id) }))
    .filter(p => p.tx)
    .sort((a, b) => String(b.tx.date).localeCompare(String(a.tx.date))), [months, selected, txById]);

  const color = cat?.color || 'var(--accent)';
  const delta = history.deltaPct;

  return (
    <ResponsiveModal open={true} onClose={onClose} title={`Historique ${name}`}>
      <div className="cath-head">
        <span className="cath-icon" style={{ background: (cat?.color || '#9ca3af') + '22', color }} aria-hidden="true"><CatIcon icon={cat?.icon} id={cat?.id} size={16}/></span>
        <div>
          <h2>{name}</h2>
          <p>12 derniers mois · dépenses de la vue affichée</p>
        </div>
        <button className="cath-close" onClick={onClose} aria-label="Fermer"><X size={18}/></button>
      </div>

      <div className="cath-body">
        <div className="cath-stats">
          <div>
            <small>{monthLong(month)}</small>
            <strong className="num">{fmt(history.current)}</strong>
            {delta != null && (
              <em className={delta > 10 ? 'up' : delta < -10 ? 'down' : ''}>
                {delta > 0 ? '+' : ''}{delta} % vs moyenne
              </em>
            )}
          </div>
          <div>
            <small>Moyenne mensuelle</small>
            <strong className="num">{fmt(history.avg)}</strong>
            <em>mois actifs</em>
          </div>
          <div>
            <small>Total 12 mois</small>
            <strong className="num">{fmt(history.total12)}</strong>
            <em>pic : {monthShort(history.max.month)} {fmt(history.max.amount)}</em>
          </div>
        </div>

        <div className="cath-chart">
          <ResponsiveContainer width="100%" height={170}>
            <BarChart data={history.series} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
              <XAxis dataKey="month" tickFormatter={monthShort} tickLine={false} axisLine={false} interval={0}
                     tick={{ fontSize: 10.5, fill: 'var(--ink-3)' }}/>
              <Tooltip
                cursor={{ fill: 'var(--bg-sunk)' }}
                formatter={(v) => [fmt(v), name]}
                labelFormatter={monthLong}
                contentStyle={{ borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-elev)', fontSize: 12 }}
              />
              {history.avg > 0 && <ReferenceLine y={history.avg} stroke="var(--ink-3)" strokeDasharray="4 4"/>}
              <Bar dataKey="amount" radius={[4, 4, 0, 0]} onClick={(d) => d?.month && setSelected(d.month)} style={{ cursor: 'pointer' }}>
                {history.series.map(s => (
                  <Cell key={s.month} fill={s.month === selected ? color : 'var(--ink-3)'} fillOpacity={s.month === selected ? 1 : 0.32}/>
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <p className="cath-legend">Pointillés : moyenne. Cliquez une barre pour voir les opérations du mois.</p>
        </div>

        {merchants.length > 0 && (
          <div className="cath-section">
            <h4>Principaux marchands</h4>
            <ul className="cath-merchants">
              {merchants.map(m => (
                <li key={m.name}>
                  <span>{m.name}</span>
                  <small>{m.count} op.</small>
                  <strong className="num">{fmt(m.total)}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="cath-section">
          <h4>Opérations · {monthLong(selected)}</h4>
          {selectedTxs.length === 0 ? (
            <p className="cath-empty">Aucune dépense ce mois-là.</p>
          ) : (
            <ul className="cath-txs">
              {selectedTxs.map(({ id, amount, tx }) => (
                <li key={`${id}-${amount}`}>
                  <span className="cath-tx-label">{tx.label || 'Opération'}</span>
                  <small>{formatDate(tx.date)}</small>
                  <strong className="num">{fmt(amount)}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <style>{CATH_CSS}</style>
    </ResponsiveModal>
  );
}

const CATH_CSS = `
.cath-head { display: flex; align-items: center; gap: 12px; padding: 20px 22px 14px; border-bottom: 1px solid var(--border); }
.cath-head h2 { margin: 0; font: 600 18px var(--font-sans); color: var(--ink); letter-spacing: -0.01em; }
.cath-head p { margin: 2px 0 0; font: 400 12px var(--font-sans); color: var(--ink-3); }
.cath-icon { width: 40px; height: 40px; border-radius: 11px; display: grid; place-items: center; font-size: 18px; flex-shrink: 0; }
.cath-close { margin-left: auto; display: inline-grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 8px; background: transparent; color: var(--ink-3); cursor: pointer; }
.cath-close:hover { background: var(--bg-sunk); color: var(--ink); }
.cath-body { padding: 16px 22px 22px; display: flex; flex-direction: column; gap: 18px; }
.cath-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.cath-stats > div { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border-radius: 10px; background: var(--bg-sunk); }
.cath-stats small { font: 500 11px var(--font-sans); color: var(--ink-3); }
.cath-stats strong { font: 600 17px var(--font-sans); color: var(--ink); font-variant-numeric: tabular-nums; }
.cath-stats em { font: 500 11.5px var(--font-sans); font-style: normal; color: var(--ink-3); }
.cath-stats em.up { color: var(--negative); }
.cath-stats em.down { color: var(--positive); }
.cath-chart { min-height: 190px; }
.cath-legend { margin: 4px 0 0; font: 400 11px var(--font-sans); color: var(--ink-3); }
.cath-section h4 { margin: 0 0 8px; font: 600 12px var(--font-sans); text-transform: uppercase; letter-spacing: .08em; color: var(--ink-3); }
.cath-merchants, .cath-txs { list-style: none; margin: 0; padding: 0; }
.cath-merchants li, .cath-txs li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 12px; align-items: baseline; padding: 7px 0; border-top: 1px solid var(--border); font: 400 13px var(--font-sans); color: var(--ink); }
.cath-merchants li:first-child, .cath-txs li:first-child { border-top: none; }
.cath-merchants span, .cath-tx-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cath-merchants small, .cath-txs small { color: var(--ink-3); font-size: 11.5px; }
.cath-merchants strong, .cath-txs strong { font-weight: 600; font-variant-numeric: tabular-nums; }
.cath-empty { margin: 0; font: 400 12.5px var(--font-sans); color: var(--ink-3); }
@media (max-width: 640px) {
  .cath-stats { grid-template-columns: 1fr; }
  .cath-head, .cath-body { padding-left: 16px; padding-right: 16px; }
}
`;
