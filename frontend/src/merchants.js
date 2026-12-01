// ============================================================================
// Yotori Finance — regroupement des opérations par marchand
//
// Base de la catégorisation « une décision par marchand » : corriger UNE
// opération Uber doit pouvoir classer toutes les autres (passées et futures),
// et le tri se fait marchand par marchand plutôt que ligne par ligne.
// Module pur (testé), sans React ni API.
// ============================================================================

import { extractMerchantFromLabel } from './utils.js';

// Pourquoi une catégorie a été proposée (cat_source du moteur backend).
export const CAT_SOURCE_REASON = Object.freeze({
  user_rule: 'votre règle',
  payee_default: 'marchand connu',
  learned_rule: 'appris de vos choix',
  builtin_rule: 'règle intégrée',
  llm: 'proposé par l’IA',
});

const normalizeKey = (s) => String(s || '')
  .normalize('NFD')
  .replace(/[̀-ͯ]/g, '')
  .toUpperCase()
  .replace(/[^A-Z0-9]+/g, ' ')
  .trim();

/** Mot-clé marchand lisible (« UBER », « La Redoute »), ou null. */
// Libellés de carte : « CB REVOLUT**4821 DUBLIN », « UBER *TRIP » — les
// étoiles et numéros de carte collés au marchand empêchaient l'extraction.
const cleanCardLabel = (label) => String(label || '')
  .replace(/\*+\s*\d*/g, ' ')
  .replace(/^(CB|CARTE|PAIEMENT CB|ACHAT CB)\s+/i, '')
  .replace(/\s{2,}/g, ' ')
  .trim();

export function merchantName(tx) {
  if (!tx) return null;
  if (tx.payeeName) return String(tx.payeeName).trim() || null;
  const extracted = extractMerchantFromLabel(cleanCardLabel(tx.label));
  return extracted && extracted.length >= 2 ? extracted : null;
}

/**
 * Nom à AFFICHER : le payee, sinon le libellé tel quel s'il est déjà propre
 * (« BP Station », « Total Energies »), sinon le mot-clé extrait d'un
 * libellé bancaire bruité (« UBER *TRIP HELP.UBER.COM » → « UBER »).
 */
export function merchantDisplayName(tx) {
  if (!tx) return null;
  if (tx.payeeName) return String(tx.payeeName).trim() || null;
  const label = String(tx.label || '').trim();
  const words = label.split(/\s+/).filter(Boolean);
  if (label && words.length <= 3 && !/[\d*/#]/.test(label)) return label;
  return merchantName(tx) || label || null;
}

/** Clé de regroupement : le payee canonique s'il existe, sinon le mot-clé. */
export function merchantKey(tx) {
  if (!tx) return null;
  if (tx.payeeId) return `payee:${tx.payeeId}`;
  const name = merchantName(tx);
  return name ? `m:${normalizeKey(name)}` : null;
}

/**
 * Opérations du même marchand qu'une correction peut reclasser : même clé,
 * pas déjà dans la catégorie cible, jamais une opération classée à la main
 * (le travail de l'utilisateur est respecté) ni un virement interne.
 */
export function findMerchantSiblings(tx, transactions = [], { targetCategoryId, transferIds = new Set() } = {}) {
  const key = merchantKey(tx);
  if (!key) return [];
  return transactions.filter(other =>
    other.id !== tx.id
    && !other.isManualCategory
    && !transferIds.has(other.id)
    && other.categoryId !== targetCategoryId
    && merchantKey(other) === key,
  );
}

const mode = (values) => {
  const counts = new Map();
  for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null;
  let bestCount = 0;
  for (const [v, c] of counts) if (c > bestCount) { best = v; bestCount = c; }
  return best;
};

/**
 * Groupes d'opérations par marchand, les plus lourds d'abord (nombre puis
 * montant). Les opérations sans marchand identifiable forment chacune leur
 * propre groupe (clé = id) pour rester triables.
 * @returns {Array<{ key, name, ids, count, total, categoryId, catSource }>}
 */
export function groupByMerchant(transactions = []) {
  const groups = new Map();
  for (const tx of transactions) {
    const key = merchantKey(tx) || `tx:${tx.id}`;
    if (!groups.has(key)) groups.set(key, { key, name: merchantDisplayName(tx) || 'Opération', txs: [] });
    groups.get(key).txs.push(tx);
  }
  return [...groups.values()]
    .map(g => {
      const categoryId = mode(g.txs.map(t => (t.categoryId && t.categoryId !== 'uncategorized') ? t.categoryId : null));
      const catSource = mode(g.txs.filter(t => t.categoryId === categoryId).map(t => t.catSource));
      return {
        key: g.key,
        name: g.name,
        ids: g.txs.map(t => t.id),
        count: g.txs.length,
        total: Math.round(g.txs.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0) * 100) / 100,
        categoryId,
        catSource: catSource || null,
      };
    })
    .sort((a, b) => (b.count - a.count) || (b.total - a.total));
}

/** Motif de règle (regex échappée) pour classer les prochaines opérations. */
export function merchantRulePattern(name) {
  const keyword = String(name || '').trim();
  if (keyword.length < 2) return null;
  return keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
