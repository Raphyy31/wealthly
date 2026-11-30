import { describe, expect, test } from 'vitest';
import { buildCategoryHistory, buildEnvelopes, previousMonths, rollUpByTopCategory, shiftMonth } from './budgetEnvelopes.js';

const cell = (amount) => ({ amount, txs: [] });

describe('mois', () => {
  test('décalage à travers l’année', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(previousMonths('2026-02', 3)).toEqual(['2025-11', '2025-12', '2026-01']);
  });
});

describe('rollUpByTopCategory', () => {
  test('les sous-catégories remontent vers leur parent', () => {
    const out = rollUpByTopCategory(
      { personal_care_hair: { '2026-11': cell(65) }, personal_care: { '2026-11': cell(20) } },
      [{ id: 'personal_care', parent: null }, { id: 'personal_care_hair', parent: 'personal_care' }],
    );
    expect(out.personal_care['2026-11'].amount).toBe(85);
  });
});

describe('buildEnvelopes', () => {
  const today = new Date(2026, 10, 15); // 15 novembre (30 jours)
  const byCat = {
    groceries: { '2026-08': cell(400), '2026-09': cell(380), '2026-10': cell(430), '2026-11': cell(320) },
    housing: { '2026-08': cell(1150), '2026-09': cell(1150), '2026-10': cell(1150), '2026-11': cell(1150) },
    shopping: { '2026-11': cell(89.9) },
  };

  test('enveloppe auto = moyenne des 3 mois, arrondie aux 5 € supérieurs', () => {
    const { rows } = buildEnvelopes({ byCat, month: '2026-11', currentMonth: '2026-11', today });
    const groceries = rows.find(r => r.catId === 'groceries');
    expect(groceries).toMatchObject({ envelope: 405, source: 'auto', fixed: false });
  });

  test('dépense en avance sur le rythme du mois', () => {
    const { rows } = buildEnvelopes({ byCat, month: '2026-11', currentMonth: '2026-11', today });
    const groceries = rows.find(r => r.catId === 'groceries');
    // Attendu au 15/30 : 202,50 € ; dépensé 320 € → en avance de 117,50 €.
    expect(groceries).toMatchObject({ expectedToDate: 202.5, status: 'ahead', gap: 117.5 });
    expect(groceries.projection).toBe(522.5);
  });

  test('une charge fixe tombée en une fois n’est pas « en avance »', () => {
    const { rows } = buildEnvelopes({ byCat, month: '2026-11', currentMonth: '2026-11', today });
    const housing = rows.find(r => r.catId === 'housing');
    expect(housing).toMatchObject({ fixed: true, status: 'ok', expectedToDate: null, projection: 1150 });
  });

  test('charge fixe : enveloppe au montant exact, pas arrondie', () => {
    const { rows } = buildEnvelopes({
      byCat: { subscriptions: { '2026-08': cell(17.99), '2026-09': cell(17.99), '2026-10': cell(17.99), '2026-11': cell(17.99) } },
      month: '2026-11', currentMonth: '2026-11', today,
    });
    expect(rows[0]).toMatchObject({ envelope: 17.99, fixed: true, status: 'ok' });
  });

  test('les opérations à classer n’ont pas d’enveloppe', () => {
    const { rows } = buildEnvelopes({
      byCat: { uncategorized: { '2026-10': cell(10), '2026-11': cell(22.2) } },
      month: '2026-11', currentMonth: '2026-11', today,
    });
    expect(rows[0]).toMatchObject({ envelope: null, status: 'unassigned' });
  });

  test('catégorie sans historique : nouvelle, sans enveloppe', () => {
    const { rows } = buildEnvelopes({ byCat, month: '2026-11', currentMonth: '2026-11', today });
    expect(rows.find(r => r.catId === 'shopping')).toMatchObject({ status: 'new', envelope: null });
  });

  test('l’enveloppe ajustée par l’utilisateur prime et peut être dépassée', () => {
    const { rows } = buildEnvelopes({ byCat, month: '2026-11', currentMonth: '2026-11', today, userBudgets: { groceries: 300 } });
    expect(rows.find(r => r.catId === 'groceries')).toMatchObject({ envelope: 300, source: 'budget', status: 'over', gap: 20 });
  });

  test('mois passé : pas de rythme ni de projection', () => {
    const { rows, isCurrent } = buildEnvelopes({ byCat, month: '2026-10', currentMonth: '2026-11', today });
    expect(isCurrent).toBe(false);
    expect(rows.find(r => r.catId === 'groceries')).toMatchObject({ expectedToDate: null, projection: null, status: 'over' });
  });
});

describe('buildCategoryHistory', () => {
  test('série 12 mois, moyenne des mois actifs et écart', () => {
    const h = buildCategoryHistory({
      months: { '2026-09': cell(100), '2026-10': cell(300), '2026-11': cell(300) },
      month: '2026-11',
    });
    expect(h.series).toHaveLength(12);
    expect(h.avg).toBe(200);
    expect(h.deltaPct).toBe(50);
    expect(h.max).toMatchObject({ month: '2026-10', amount: 300 });
  });
});
