import { describe, expect, test } from 'vitest';
import { buildLookThrough, lookThroughCategorySplit, summarizeAllocations } from './lookThrough.js';
import { detectInternalTransfers } from './utils.js';

const ca = { id: 'ca', name: 'Compte courant', bank: 'Crédit Agricole', role: 'principal' };
const revolut = { id: 'rev', name: 'Revolut', bank: 'Revolut', role: 'depenses' };
const n26 = { id: 'n26', name: 'Compte N26', bank: 'N26', role: 'depenses' };
const livret = { id: 'liv', name: 'Livret A', bank: 'Boursorama', role: 'epargne' };
const accounts = [ca, revolut, n26, livret];

const tx = (id, accountId, date, amount, label, categoryId = null) => ({ id, accountId, date, amount, label, categoryId });

const lookThrough = (transactions) => {
  const detected = detectInternalTransfers(transactions, { accounts });
  return buildLookThrough({ transactions, accounts, pairs: detected.pairs });
};

describe('détection compte-aware des virements', () => {
  test('« Top-up » côté Revolut + libellé carte côté Crédit Agricole sont appariés', () => {
    const detected = detectInternalTransfers([
      tx('out', 'ca', '2026-11-10', -100, 'CB REVOLUT**4821 DUBLIN'),
      tx('in', 'rev', '2026-11-10', 100, 'Top-Up by *4821'),
    ], { accounts });
    expect(detected.pairs).toHaveLength(1);
    expect(detected.pairs[0]).toMatchObject({ outTxId: 'out', inTxId: 'in', toAccountId: 'rev' });
  });

  test('une banque citée dans le libellé suffit (N26, sans mot-clé « virement »)', () => {
    const detected = detectInternalTransfers([
      tx('out', 'ca', '2026-11-03', -250, 'PRLV SEPA N26 GMBH'),
      tx('in', 'n26', '2026-11-04', 250, 'Crédit Agricole M DUPONT'),
    ], { accounts });
    expect(detected.has('out')).toBe(true);
    expect(detected.has('in')).toBe(true);
  });

  test('une vraie dépense de même montant n’est pas absorbée sans indice', () => {
    const detected = detectInternalTransfers([
      tx('card', 'ca', '2026-11-03', -42, 'CARTE RESTAURANT LE ZINC'),
      tx('refund', 'rev', '2026-11-03', 42, 'Remboursement Paul'),
    ], { accounts });
    expect(detected.size).toBe(0);
  });
});

describe('buildLookThrough', () => {
  test('CA → Revolut 100 € puis La Redoute : le virement est transparisé', () => {
    const { byTransfer, bySpend } = lookThrough([
      tx('out', 'ca', '2026-11-10', -100, 'VIR REVOLUT'),
      tx('in', 'rev', '2026-11-10', 100, 'Top-up from Crédit Agricole'),
      tx('redoute', 'rev', '2026-11-11', -89.9, 'La Redoute', 'shopping'),
      tx('uber', 'rev', '2026-11-12', -10.1, 'Uber', 'transport'),
    ]);
    const entry = byTransfer.get('out');
    expect(entry.toAccountId).toBe('rev');
    expect(entry.spent).toBe(100);
    expect(entry.remaining).toBe(0);
    expect(entry.allocations.map(a => [a.txId, a.amount])).toEqual([['redoute', 89.9], ['uber', 10.1]]);
    expect(bySpend.get('redoute')).toEqual([{ outTxId: 'out', fromAccountId: 'ca', amount: 89.9 }]);
    expect(lookThroughCategorySplit(entry)).toEqual([
      { categoryId: 'shopping', amount: 89.9 },
      { categoryId: 'transport', amount: 10.1 },
    ]);
  });

  test('la part non dépensée reste disponible sur le compte', () => {
    const { byTransfer } = lookThrough([
      tx('out', 'ca', '2026-11-10', -150, 'VIR REVOLUT'),
      tx('in', 'rev', '2026-11-10', 150, 'Top-up'),
      tx('redoute', 'rev', '2026-11-11', -60, 'La Redoute', 'shopping'),
    ]);
    expect(byTransfer.get('out')).toMatchObject({ spent: 60, remaining: 90 });
  });

  test('le même jour, la recharge finance l’achat (entrées avant sorties)', () => {
    const { byTransfer } = lookThrough([
      tx('redoute', 'rev', '2026-11-10', -40, 'La Redoute', 'shopping'),
      tx('in', 'rev', '2026-11-10', 40, 'Top-up'),
      tx('out', 'ca', '2026-11-10', -40, 'CB REVOLUT'),
    ]);
    expect(byTransfer.get('out').spent).toBe(40);
  });

  test('LIFO : la recharge la plus récente finance la dépense suivante', () => {
    const { byTransfer } = lookThrough([
      tx('out1', 'ca', '2026-11-01', -50, 'VIR REVOLUT'),
      tx('in1', 'rev', '2026-11-01', 50, 'Top-up'),
      tx('out2', 'ca', '2026-11-05', -30, 'VIR REVOLUT'),
      tx('in2', 'rev', '2026-11-05', 30, 'Top-up'),
      tx('spend', 'rev', '2026-11-06', -30, 'Fnac', 'shopping'),
    ]);
    expect(byTransfer.get('out2').spent).toBe(30);
    expect(byTransfer.get('out1').spent).toBe(0);
  });

  test('une entrée non suivie (remboursement d’un ami) finance aussi, sans être attribuée', () => {
    const { byTransfer } = lookThrough([
      tx('out', 'ca', '2026-11-01', -100, 'VIR REVOLUT'),
      tx('in', 'rev', '2026-11-01', 100, 'Top-up'),
      tx('friend', 'rev', '2026-11-03', 20, 'Paul'),
      tx('spend', 'rev', '2026-11-04', -50, 'Restaurant', 'restaurants'),
    ]);
    // 20 € viennent de Paul (entrée la plus récente), 30 € du virement.
    expect(byTransfer.get('out')).toMatchObject({ spent: 30, remaining: 70 });
  });

  test('au-delà de la fenêtre, l’argent est fondu dans le solde', () => {
    const { byTransfer } = buildLookThrough({
      transactions: [
        tx('out', 'ca', '2026-09-01', -100, 'VIR REVOLUT'),
        tx('in', 'rev', '2026-09-01', 100, 'Top-up'),
        tx('spend', 'rev', '2026-11-20', -40, 'Fnac', 'shopping'),
      ],
      accounts,
      pairs: [{ outTxId: 'out', inTxId: 'in', fromAccountId: 'ca', toAccountId: 'rev', amount: 100, date: '2026-09-01' }],
      maxLotAgeDays: 45,
    });
    expect(byTransfer.get('out').spent).toBe(0);
  });

  test('un virement réémis vers un autre compte est compté à part (onward)', () => {
    const { byTransfer } = buildLookThrough({
      transactions: [
        tx('out', 'ca', '2026-11-01', -100, 'VIR REVOLUT'),
        tx('in', 'rev', '2026-11-01', 100, 'Top-up'),
        tx('out2', 'rev', '2026-11-02', -40, 'To N26'),
        tx('in2', 'n26', '2026-11-02', 40, 'From Revolut'),
      ],
      accounts,
      pairs: [
        { outTxId: 'out', inTxId: 'in', fromAccountId: 'ca', toAccountId: 'rev', amount: 100, date: '2026-11-01' },
        { outTxId: 'out2', inTxId: 'in2', fromAccountId: 'rev', toAccountId: 'n26', amount: 40, date: '2026-11-02' },
      ],
    });
    expect(byTransfer.get('out')).toMatchObject({ onward: 40, spent: 0, remaining: 60 });
  });

  test('pas de transparisation vers un compte joint (plusieurs contributeurs)', () => {
    const joint = { id: 'joint', name: 'Compte joint', bank: 'LCL', role: 'principal', memberIds: ['a', 'b'] };
    const { byTransfer, bySpend } = buildLookThrough({
      transactions: [
        tx('out', 'ca', '2026-11-01', -800, 'Virement compte joint'),
        tx('in', 'joint', '2026-11-01', 800, 'Virement Bob'),
        tx('rent', 'joint', '2026-11-02', -800, 'Loyer', 'housing'),
      ],
      accounts: [...accounts, joint],
      pairs: [{ outTxId: 'out', inTxId: 'in', fromAccountId: 'ca', toAccountId: 'joint', amount: 800, date: '2026-11-01' }],
    });
    expect(byTransfer.size).toBe(0);
    expect(bySpend.size).toBe(0);
  });

  test('pas de transparisation vers un compte d’épargne', () => {
    const { byTransfer } = lookThrough([
      tx('out', 'ca', '2026-11-04', -600, 'Virement vers Livret A'),
      tx('in', 'liv', '2026-11-04', 600, 'Virement épargne mensuelle'),
    ]);
    expect(byTransfer.has('out')).toBe(false);
  });

  test('summarizeAllocations condense les libellés par montant', () => {
    const summary = summarizeAllocations({
      allocations: [
        { label: 'Uber', amount: 10 },
        { label: 'La Redoute', amount: 80 },
        { label: 'Deliveroo', amount: 25 },
      ],
    });
    expect(summary).toEqual({ shown: ['La Redoute', 'Deliveroo'], more: 1 });
  });
});
