// ============================================================================
// Yotori Finance — étapes de configuration (source unique)
//
// Une seule liste, calculée ici, affichée à deux endroits : la vue d'ensemble
// des Réglages et le bloc « À faire maintenant » de l'Accueil tant qu'elle
// n'est pas terminée. Chaque étape dit ce qui manque et ouvre directement la
// bonne section : l'utilisateur ne peut pas la rater, ni chercher où régler.
//
// On ne garde que ce qui rend l'analyse JUSTE (banques, rôle des comptes,
// compte commun) ou protège les données (2FA). Pas d'étape « profil
// identifié » toujours vraie.
// ============================================================================

import { ACCOUNT_ROLES, isJointAccount, suggestAccountRole } from './utils.js';

const BROKEN = new Set(['error', 'expired', 'suspended']);

const roleLabel = (role) => (ACCOUNT_ROLES?.[role]?.label || role || '').toLowerCase();

/**
 * Comptes dont le rôle actuel contredit nettement leur usage réel (ex. un
 * Revolut alimenté par virements laissé en « principal »).
 */
export function accountsWithRoleMismatch(accounts = [], transactions = []) {
  const out = [];
  for (const account of accounts) {
    const role = account.role || 'principal';
    if (role !== 'principal' || isJointAccount(account)) continue;
    const accTx = transactions.filter(t => t.accountId === account.id);
    const otherIds = accounts.filter(a => a.id !== account.id).map(a => a.id);
    const suggestion = suggestAccountRole(accTx, otherIds);
    if (suggestion?.role && suggestion.role !== 'principal' && suggestion.confidence !== 'low') {
      out.push({ account, suggestion });
    }
  }
  return out;
}

/**
 * @returns {Array<{ id, label, done, detail, section }>}
 *   section = identifiant de section des Réglages à ouvrir.
 */
export function buildSetupSteps({
  currentUser = null,
  members = [],
  accounts = [],
  bankConnections = [],
  transactions = [],
} = {}) {
  const adults = members.filter(m => (m.role || 'adult') !== 'child');
  const authorized = bankConnections.filter(c => c.status === 'authorized');
  const broken = bankConnections.filter(c => BROKEN.has(c.status));
  const mismatches = accountsWithRoleMismatch(accounts, transactions);
  const hasJoint = accounts.some(isJointAccount);

  const steps = [
    {
      id: 'household',
      label: 'Membres du foyer',
      done: members.length > 0,
      detail: members.length > 0
        ? `${members.length} membre${members.length > 1 ? 's' : ''}`
        : 'Ajoutez les personnes dont vous suivez les comptes.',
      section: 'foyer',
    },
    {
      id: 'banks',
      label: 'Banques connectées',
      done: authorized.length > 0 && broken.length === 0,
      detail: broken.length > 0
        ? `${broken.length} connexion${broken.length > 1 ? 's' : ''} à renouveler`
        : authorized.length > 0
          ? `${authorized.length} banque${authorized.length > 1 ? 's' : ''} synchronisée${authorized.length > 1 ? 's' : ''}`
          : 'Vos opérations arrivent alors seules, sans import manuel.',
      section: 'comptes',
    },
    {
      id: 'roles',
      label: 'Rôle de chaque compte',
      done: accounts.length > 0 && mismatches.length === 0,
      detail: accounts.length === 0
        ? 'Ajoutez un compte pour commencer.'
        : mismatches.length > 0
          ? `${mismatches[0].account.name || mismatches[0].account.bank} ressemble à un compte « ${roleLabel(mismatches[0].suggestion.role)} »${mismatches.length > 1 ? ` (+${mismatches.length - 1})` : ''}`
          : 'Courant, épargne, dépenses : les virements entre eux sont neutralisés.',
      section: 'comptes',
    },
  ];

  if (adults.length >= 2) {
    steps.push({
      id: 'joint',
      label: 'Compte commun',
      done: hasJoint,
      detail: hasJoint
        ? 'Les versements de chacun financent le budget commun.'
        : 'Indiquez le compte partagé pour ne pas compter deux fois les dépenses.',
      section: 'comptes',
    });
  }

  steps.push({
    id: '2fa',
    label: 'Double authentification',
    done: !!currentUser?.totp_enabled,
    detail: currentUser?.totp_enabled ? 'Compte protégé.' : 'Recommandé pour des données financières.',
    section: 'securite',
  });

  return steps;
}

export function setupProgress(steps = []) {
  const done = steps.filter(s => s.done).length;
  return {
    done,
    total: steps.length,
    remaining: steps.filter(s => !s.done),
    percent: steps.length ? Math.round((done / steps.length) * 100) : 100,
  };
}
