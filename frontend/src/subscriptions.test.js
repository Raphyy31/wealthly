import { describe, expect, test } from 'vitest';
import { detectSubscriptions } from './views/Subscriptions.jsx';

const categories = [
  { id: 'subscriptions', parent: null },
  { id: 'utilities', parent: null },
  { id: 'housing', parent: null },
  { id: 'groceries', parent: null },
];
const iso = (monthsAgo, day) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - monthsAgo);
  d.setDate(day);
  return d.toISOString().slice(0, 10);
};
const monthly = (label, amount, categoryId, n = 4, day = 7) =>
  Array.from({ length: n }, (_, i) => ({ id: `${label}-${i}`, label, amount: -amount, categoryId, date: iso(i + 1, day) }));

describe('detectSubscriptions', () => {
  test('un prélèvement récurrent stable hors catégorie Abonnements est détecté (box internet)', () => {
    const subs = detectSubscriptions(monthly('FREE BOX', 39, 'utilities'), categories);
    expect(subs.map(s => s.merchant)).toEqual(['Free Box']);
  });

  test('le loyer et les courses ne sont pas des abonnements', () => {
    const txs = [
      ...monthly('LOYER SCI', 1150, 'housing'),
      ...monthly('CARREFOUR', 142, 'groceries').map((t, i) => ({ ...t, amount: -(120 + i * 25) })),
    ];
    expect(detectSubscriptions(txs, categories)).toEqual([]);
  });

  test('la catégorie Abonnements suffit, même avec deux prélèvements', () => {
    const subs = detectSubscriptions(monthly('NETFLIX', 15.99, 'subscriptions', 2), categories);
    expect(subs).toHaveLength(1);
  });
});

test('le nom du marchand garde « de » et les accents', () => {
  const subs = detectSubscriptions([
    ...monthly('Salle de sport', 34, 'subscriptions', 3),
    ...monthly('EDF ÉNERGIE', 88, 'utilities', 3, 9),
  ], categories);
  expect(subs.map(s => s.merchant).sort()).toEqual(['EDF Énergie', 'Salle De Sport']);
});
