import { describe, expect, test } from 'vitest';
import { findMerchantSiblings, groupByMerchant, merchantKey, merchantRulePattern } from './merchants.js';

const tx = (id, label, extra = {}) => ({ id, label, amount: -10, categoryId: null, ...extra });

describe('merchantKey', () => {
  test('le payee canonique prime sur le libellé', () => {
    expect(merchantKey(tx('a', 'CB UBER TRIP 12/11', { payeeId: 'p1' }))).toBe('payee:p1');
  });

  test('un libellé de carte avec étoiles et numéro donne le marchand', () => {
    expect(merchantKey(tx('a', 'CB REVOLUT**4821 DUBLIN'))).toBe('m:REVOLUT');
  });

  test('deux libellés bancaires du même marchand partagent la clé', () => {
    expect(merchantKey(tx('a', 'PAIEMENT PAR CARTE X1234 UBER TRIP 12/11'))).toBe(merchantKey(tx('b', 'UBER *TRIP HELP.UBER.COM')));
  });
});

describe('findMerchantSiblings', () => {
  const all = [
    tx('t1', 'UBER TRIP 01/11', { categoryId: 'leisure' }),
    tx('t2', 'UBER TRIP 03/11', { categoryId: null }),
    tx('t3', 'UBER TRIP 05/11', { categoryId: 'transport' }),
    tx('t4', 'UBER TRIP 07/11', { categoryId: 'leisure', isManualCategory: true }),
    tx('t5', 'UBER TRIP 09/11'),
    tx('t6', 'FNAC PARIS'),
  ];

  test('reclasse les autres opérations du marchand, sauf les choix manuels et les virements', () => {
    const siblings = findMerchantSiblings(all[0], all, { targetCategoryId: 'transport', transferIds: new Set(['t5']) });
    expect(siblings.map(s => s.id)).toEqual(['t2']);
  });
});

describe('groupByMerchant', () => {
  test('groupe, propose la catégorie majoritaire et trie par poids', () => {
    const groups = groupByMerchant([
      tx('a', 'UBER TRIP 01/11', { categoryId: 'transport', catSource: 'builtin_rule', amount: -12 }),
      tx('b', 'UBER TRIP 02/11', { categoryId: 'transport', catSource: 'builtin_rule', amount: -8 }),
      tx('c', 'UBER TRIP 03/11', { categoryId: 'uncategorized', amount: -5 }),
      tx('d', 'FNAC PARIS', { amount: -60 }),
    ]);
    expect(groups[0]).toMatchObject({ count: 3, total: 25, categoryId: 'transport', catSource: 'builtin_rule' });
    expect(groups[1]).toMatchObject({ count: 1, categoryId: null });
  });
});

test('merchantRulePattern échappe les caractères spéciaux', () => {
  expect(merchantRulePattern('AMAZON.FR')).toBe('AMAZON\\.FR');
  expect(merchantRulePattern('a')).toBeNull();
});
