import { describe, expect, test } from 'vitest';
import { buildSetupSteps, setupProgress } from './setupChecklist.js';

const adultA = { id: 'a', name: 'Alice', role: 'adult' };
const adultB = { id: 'b', name: 'Bob', role: 'adult' };

// Revolut alimenté par virements, laissé en « principal » : doit être signalé.
const revolut = { id: 'rev', name: 'Revolut', bank: 'Revolut', role: 'principal', memberIds: ['b'] };
const revolutTx = [
  { id: 'i1', accountId: 'rev', date: '2026-09-10', amount: 150, label: 'Top-up from Crédit Agricole' },
  { id: 'i2', accountId: 'rev', date: '2026-10-10', amount: 150, label: 'Top-Up by *4821' },
  { id: 'i3', accountId: 'rev', date: '2026-11-10', amount: 150, label: 'Top-up from Crédit Agricole' },
  { id: 'o1', accountId: 'rev', date: '2026-09-11', amount: -89.9, label: 'La Redoute' },
  { id: 'o2', accountId: 'rev', date: '2026-09-12', amount: -14.5, label: 'Uber' },
  { id: 'o3', accountId: 'rev', date: '2026-10-11', amount: -60, label: 'Fnac' },
  { id: 'o4', accountId: 'rev', date: '2026-10-12', amount: -22, label: 'Deliveroo' },
  { id: 'o5', accountId: 'rev', date: '2026-11-11', amount: -35, label: 'Zara' },
];

const byId = (steps) => Object.fromEntries(steps.map(s => [s.id, s]));

describe('buildSetupSteps', () => {
  test('foyer vide : tout reste à faire, sans étape « compte commun »', () => {
    const steps = byId(buildSetupSteps({}));
    expect(steps.household.done).toBe(false);
    expect(steps.banks.done).toBe(false);
    expect(steps.roles.done).toBe(false);
    expect(steps.joint).toBeUndefined();
  });

  test('un compte de dépenses laissé en « principal » est signalé', () => {
    const steps = byId(buildSetupSteps({ members: [adultB], accounts: [revolut], transactions: revolutTx }));
    expect(steps.roles.done).toBe(false);
    expect(steps.roles.detail).toMatch(/Revolut ressemble à un compte « dépenses secondaires »/);
  });

  test('une connexion expirée empêche l’étape banques d’être validée', () => {
    const steps = byId(buildSetupSteps({
      bankConnections: [{ status: 'authorized' }, { status: 'error' }],
    }));
    expect(steps.banks.done).toBe(false);
    expect(steps.banks.detail).toBe('1 connexion à renouveler');
  });

  test('deux adultes : le compte commun devient une étape', () => {
    const joint = { id: 'j', name: 'Compte joint', role: 'principal', memberIds: ['a', 'b'] };
    const without = byId(buildSetupSteps({ members: [adultA, adultB], accounts: [revolut] }));
    expect(without.joint.done).toBe(false);
    const withJoint = byId(buildSetupSteps({ members: [adultA, adultB], accounts: [joint] }));
    expect(withJoint.joint.done).toBe(true);
  });

  test('configuration complète', () => {
    const steps = buildSetupSteps({
      currentUser: { totp_enabled: true },
      members: [adultA],
      accounts: [{ ...revolut, role: 'depenses' }],
      bankConnections: [{ status: 'authorized' }],
      transactions: revolutTx,
    });
    expect(setupProgress(steps)).toMatchObject({ done: steps.length, percent: 100, remaining: [] });
  });
});
