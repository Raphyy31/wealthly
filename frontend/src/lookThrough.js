// ============================================================================
// Yotori Finance — transparisation des virements internes (look-through)
//
// « 100 € du Crédit Agricole vers Revolut, puis La Redoute sur Revolut » :
// le virement n'est pas une dépense, c'est un déplacement d'argent. Ce module
// suit chaque virement interne jusqu'aux dépenses qu'il a réellement
// financées sur le compte destinataire, pour :
//   - l'EXPLIQUER dans la liste des opérations (« → Revolut : La Redoute 89,90 € »),
//   - ventiler son montant par catégorie quand seul le compte d'origine est
//     dans le périmètre affiché (ex. vue Famille : compte joint → Revolut perso).
//
// Règle d'attribution : LIFO borné dans le temps. Une dépense est financée en
// priorité par l'argent arrivé le plus récemment sur le compte (c'est
// l'intention : « je recharge pour payer »). Le même jour, les entrées passent
// avant les sorties (les banques ne donnent pas l'heure). Une entrée de plus
// de `maxLotAgeDays` jours n'est plus considérée comme la source d'une dépense
// (l'argent s'est fondu dans le solde). La part non dépensée reste
// « disponible sur le compte ».
//
// Module pur : aucune dépendance React, aucune API.
// ============================================================================

import { isJointAccount } from './utils.js';

const DAY_MS = 86400000;
const EPS = 0.005;
const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;

// Rôles de compte dont les virements entrants sont de l'épargne, pas de la
// dépense différée : pas de transparisation (l'argent reste placé).
const SAVINGS_ROLES = new Set(['epargne', 'investissement']);

const dayValue = (iso) => new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).getTime();

/**
 * @param {object}   p
 * @param {Array}    p.transactions  toutes les opérations du foyer (non filtrées)
 * @param {Array}    p.accounts      comptes du foyer
 * @param {Array}    p.pairs         paires de virements internes
 *                                   [{ outTxId, inTxId, fromAccountId, toAccountId, amount, date }]
 * @param {number}  [p.maxLotAgeDays=45]
 * @returns {{
 *   byTransfer: Map<string, {
 *     outTxId: string, inTxId: string, fromAccountId: string, toAccountId: string,
 *     amount: number, date: string,
 *     allocations: Array<{ txId: string, amount: number, date: string, label: string, categoryId: string|null }>,
 *     onward: number, spent: number, remaining: number,
 *   }>,
 *   bySpend: Map<string, Array<{ outTxId: string, fromAccountId: string, amount: number }>>,
 * }}
 */
export function buildLookThrough({ transactions = [], accounts = [], pairs = [], maxLotAgeDays = 45 } = {}) {
  const byTransfer = new Map();
  const bySpend = new Map();
  if (!pairs.length || !transactions.length) return { byTransfer, bySpend, byIn: new Map() };

  const accById = new Map(accounts.map(a => [a.id, a]));
  const pairByIn = new Map();
  const outLegs = new Set();
  for (const p of pairs) {
    if (!p?.inTxId || !p?.outTxId) continue;
    pairByIn.set(p.inTxId, p);
    outLegs.add(p.outTxId);
    const dest = accById.get(p.toAccountId);
    if (dest && SAVINGS_ROLES.has(dest.role)) continue;
    // Compte joint : alimenté par plusieurs personnes, attribuer une dépense
    // à UN versement serait arbitraire. La logique « compte commun » du
    // budget (contribution = charge perso) s'en charge déjà.
    if (isJointAccount(dest)) continue;
    byTransfer.set(p.outTxId, {
      outTxId: p.outTxId,
      inTxId: p.inTxId,
      fromAccountId: p.fromAccountId,
      toAccountId: p.toAccountId,
      amount: round2(Math.abs(p.amount)),
      date: p.date,
      allocations: [],
      onward: 0,
      spent: 0,
      remaining: round2(Math.abs(p.amount)),
    });
  }
  if (!byTransfer.size) return { byTransfer, bySpend, byIn: new Map() };

  // Comptes à dérouler : uniquement ceux qui reçoivent un virement suivi.
  const destAccounts = new Set([...byTransfer.values()].map(t => t.toAccountId));
  const byAccount = new Map();
  for (const tx of transactions) {
    if (!tx || !destAccounts.has(tx.accountId)) continue;
    const amount = Number(tx.amount);
    if (!Number.isFinite(amount) || amount === 0 || !tx.date) continue;
    if (!byAccount.has(tx.accountId)) byAccount.set(tx.accountId, []);
    byAccount.get(tx.accountId).push(tx);
  }

  const maxAgeMs = maxLotAgeDays * DAY_MS;

  for (const [, txs] of byAccount) {
    // Chronologique ; le même jour, les entrées avant les sorties.
    txs.sort((a, b) => {
      const d = String(a.date).slice(0, 10).localeCompare(String(b.date).slice(0, 10));
      if (d !== 0) return d;
      return Math.sign(b.amount) - Math.sign(a.amount);
    });

    const lots = []; // pile LIFO : { transfer: entry|null, remaining, at }
    for (const tx of txs) {
      const at = dayValue(tx.date);
      if (tx.amount > 0) {
        const pair = pairByIn.get(tx.id);
        const transfer = pair ? byTransfer.get(pair.outTxId) || null : null;
        // Une entrée non suivie (salaire, remboursement, ami…) est un lot
        // anonyme : elle finance aussi des dépenses, mais rien à expliquer.
        lots.push({ transfer, remaining: transfer ? transfer.amount : tx.amount, at });
        continue;
      }

      let need = Math.abs(tx.amount);
      const isOnward = outLegs.has(tx.id); // virement sortant vers un autre compte
      for (let i = lots.length - 1; i >= 0 && need > EPS; i--) {
        const lot = lots[i];
        if (lot.remaining <= EPS) continue;
        if (at - lot.at > maxAgeMs) continue;
        const take = Math.min(lot.remaining, need);
        lot.remaining = round2(lot.remaining - take);
        need = round2(need - take);
        if (!lot.transfer) continue;
        const t = lot.transfer;
        if (isOnward) {
          t.onward = round2(t.onward + take);
        } else {
          t.allocations.push({
            txId: tx.id,
            amount: round2(take),
            date: String(tx.date).slice(0, 10),
            label: tx.label || '',
            categoryId: tx.categoryId || null,
          });
          t.spent = round2(t.spent + take);
          if (!bySpend.has(tx.id)) bySpend.set(tx.id, []);
          bySpend.get(tx.id).push({ outTxId: t.outTxId, fromAccountId: t.fromAccountId, amount: round2(take) });
        }
      }
      // Nettoyage : lots épuisés retirés pour garder la pile courte.
      while (lots.length && lots[lots.length - 1].remaining <= EPS) lots.pop();
    }
  }

  for (const t of byTransfer.values()) {
    t.remaining = round2(Math.max(0, t.amount - t.spent - t.onward));
  }
  return { byTransfer, bySpend, byIn: indexByIn(byTransfer) };
}

function indexByIn(byTransfer) {
  const byIn = new Map();
  for (const t of byTransfer.values()) byIn.set(t.inTxId, t);
  return byIn;
}

/**
 * Ventilation par catégorie d'un virement transparisé : [{ categoryId, amount }]
 * triée par montant décroissant. La part non dépensée n'apparaît pas (elle
 * reste de la trésorerie, pas une dépense).
 */
export function lookThroughCategorySplit(entry) {
  if (!entry?.allocations?.length) return [];
  const byCat = new Map();
  for (const a of entry.allocations) {
    const key = a.categoryId || 'uncategorized';
    byCat.set(key, round2((byCat.get(key) || 0) + a.amount));
  }
  return [...byCat.entries()]
    .map(([categoryId, amount]) => ({ categoryId, amount }))
    .sort((x, y) => y.amount - x.amount);
}

/**
 * Libellés condensés des principales dépenses financées, pour une ligne
 * d'opération : « La Redoute, Uber +2 ».
 */
export function summarizeAllocations(entry, max = 2) {
  const allocs = [...(entry?.allocations || [])].sort((a, b) => b.amount - a.amount);
  const names = [];
  for (const a of allocs) {
    const name = (a.label || '').trim();
    if (name && !names.includes(name)) names.push(name);
  }
  const shown = names.slice(0, max);
  return { shown, more: Math.max(0, names.length - shown.length) };
}
