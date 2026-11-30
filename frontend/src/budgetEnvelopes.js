// ============================================================================
// Yotori Finance — enveloppes de budget par catégorie
//
// Chaque catégorie reçoit une enveloppe SANS saisie : la moyenne de ses trois
// derniers mois (arrondie aux 5 € supérieurs), sauf si l'utilisateur l'a
// ajustée. Pour le mois en cours on compare la dépense au RYTHME normal à ce
// jour du mois, et on projette la fin de mois.
//
// Les catégories « fixes » (loyer, crèche, abonnement : même montant chaque
// mois) n'ont pas de rythme : elles tombent en une fois, les comparer à une
// progression linéaire crierait au loup.
//
// Module pur — testé, sans React.
// ============================================================================

const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const ceilTo5 = (v) => Math.ceil(v / 5) * 5;
const NO_ENVELOPE = new Set(['uncategorized']);

/** 'YYYY-MM' décalé de `delta` mois. */
export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Les `n` mois qui précèdent `month` (du plus ancien au plus récent). */
export function previousMonths(month, n) {
  return Array.from({ length: n }, (_, i) => shiftMonth(month, i - n));
}

const daysInMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/**
 * Regroupe une série { catId: { month: { amount } } } par catégorie de
 * premier niveau (les sous-catégories remontent vers leur parent).
 */
export function rollUpByTopCategory(categoryMonthly = {}, categories = []) {
  const parentOf = new Map(categories.map(c => [c.id, c.parent || null]));
  const top = (id) => {
    let cur = id;
    for (let i = 0; i < 5 && parentOf.get(cur); i++) cur = parentOf.get(cur);
    return cur;
  };
  const out = {};
  for (const [catId, months] of Object.entries(categoryMonthly)) {
    const key = top(catId);
    if (!out[key]) out[key] = {};
    for (const [month, cell] of Object.entries(months)) {
      const amount = typeof cell === 'number' ? cell : (cell?.amount || 0);
      const txs = typeof cell === 'number' ? [] : (cell?.txs || []);
      if (!out[key][month]) out[key][month] = { amount: 0, txs: [] };
      out[key][month].amount += amount;
      out[key][month].txs.push(...txs);
    }
  }
  return out;
}

/**
 * @param {object} p
 * @param {object} p.byCat         série par catégorie de 1er niveau (cf. rollUpByTopCategory)
 * @param {string} p.month         mois affiché 'YYYY-MM'
 * @param {string} p.currentMonth  mois civil en cours
 * @param {Date}   [p.today]
 * @param {object} [p.userBudgets] { catId: montant } ajustés par l'utilisateur
 * @param {number} [p.lookback=3]
 * @param {number} [p.trendMonths=6]
 */
export function buildEnvelopes({
  byCat = {},
  month,
  currentMonth,
  today = new Date(),
  userBudgets = null,
  lookback = 3,
  trendMonths = 6,
}) {
  const isCurrent = month === currentMonth;
  const dim = daysInMonth(month);
  const dayOfMonth = isCurrent ? Math.min(dim, today.getDate()) : dim;
  const elapsed = isCurrent ? dayOfMonth / dim : 1;
  const history = previousMonths(month, lookback);
  const trendRange = [...previousMonths(month, trendMonths - 1), month];

  const rows = [];
  for (const [catId, months] of Object.entries(byCat)) {
    const amountOf = (m) => Math.max(0, months[m]?.amount || 0);
    const spent = round2(amountOf(month));
    const past = history.map(amountOf);
    const seen = past.filter(v => v > 0);
    const avg = past.reduce((s, v) => s + v, 0) / (past.length || 1);
    const userBudget = userBudgets && Number(userBudgets[catId]) > 0 ? Number(userBudgets[catId]) : null;

    // « Fixe » : présent chaque mois de l'historique, à ±10 % près.
    const fixed = seen.length === past.length && seen.length >= 2
      && (Math.max(...seen) - Math.min(...seen)) <= 0.1 * avg;

    // Opérations pas encore classées : pas d'enveloppe propre, elles
    // rejoindront celle de leur catégorie une fois triées.
    const unassigned = NO_ENVELOPE.has(catId);
    let envelope = null;
    let source = null;
    if (unassigned) { /* pas d'enveloppe */ }
    else if (userBudget) { envelope = userBudget; source = 'budget'; }
    // Charge fixe : montant exact (arrondir à 5 € afficherait « reste 3 € »
    // sur un abonnement déjà payé).
    else if (seen.length > 0) { envelope = fixed ? round2(avg) : ceilTo5(avg); source = 'auto'; }

    if (spent === 0 && !envelope) continue;

    const expectedToDate = isCurrent && envelope && !fixed ? round2(envelope * elapsed) : null;
    let status = 'ok';
    let gap = 0;
    if (unassigned) status = 'unassigned';
    else if (!envelope) status = 'new';
    else if (spent > envelope + 0.5) { status = 'over'; gap = round2(spent - envelope); }
    else if (expectedToDate != null && spent > expectedToDate * 1.15 && spent - expectedToDate >= 20) {
      status = 'ahead'; gap = round2(spent - expectedToDate);
    }

    let projection = null;
    // Projection utile seulement tant qu'il reste du mois à vivre.
    if (isCurrent && envelope && elapsed < 0.95) {
      projection = fixed
        ? round2(Math.max(spent, envelope))
        : round2(spent + envelope * (1 - elapsed));
    }

    rows.push({
      catId,
      spent,
      envelope,
      source,
      fixed,
      avg: round2(avg),
      expectedToDate,
      status,
      gap,
      projection,
      trend: trendRange.map(m => ({ month: m, amount: round2(amountOf(m)) })),
      txIds: (months[month]?.txs || []).map(t => t.id),
    });
  }

  rows.sort((a, b) => (Math.max(b.envelope || 0, b.spent) - Math.max(a.envelope || 0, a.spent)));

  const totals = rows.reduce((acc, r) => {
    acc.spent += r.spent;
    acc.envelope += r.envelope || 0;
    acc.projection += r.projection ?? r.spent;
    return acc;
  }, { spent: 0, envelope: 0, projection: 0 });

  return {
    rows,
    totals: { spent: round2(totals.spent), envelope: round2(totals.envelope), projection: round2(totals.projection) },
    isCurrent,
    elapsed: round2(elapsed),
    dayOfMonth,
    daysInMonth: dim,
  };
}

/** Historique d'une catégorie sur `n` mois, avec moyenne et écart. */
export function buildCategoryHistory({ months = {}, month, n = 12 }) {
  const range = [...previousMonths(month, n - 1), month];
  const series = range.map(m => ({ month: m, amount: round2(Math.max(0, months[m]?.amount || 0)) }));
  const past = series.slice(0, -1);
  const nonZero = past.filter(p => p.amount > 0);
  const avg = nonZero.length ? nonZero.reduce((s, p) => s + p.amount, 0) / nonZero.length : 0;
  const current = series[series.length - 1].amount;
  const max = series.reduce((best, p) => (p.amount > best.amount ? p : best), series[0]);
  return {
    series,
    avg: round2(avg),
    current,
    deltaPct: avg > 0 ? Math.round(((current - avg) / avg) * 100) : null,
    max,
    total12: round2(series.reduce((s, p) => s + p.amount, 0)),
  };
}
