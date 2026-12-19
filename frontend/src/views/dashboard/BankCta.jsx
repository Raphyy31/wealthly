// ============================================================================
// Bandeau « banque » de l'Accueil (audit 2026-12).
//
// Avant : rien en haut de l'Accueil ne disait qu'une banque était à
// reconnecter ou qu'aucune n'était branchée ; l'info n'apparaissait que dans
// « À faire maintenant », sous le graphique, ou à deux clics dans le Profil.
//
// - Connexion(s) cassée(s) / expirée(s) → bandeau ocre « à reconnecter »
//   (non masquable : tant que c'est cassé, les chiffres ne sont plus à jour).
// - Aucune banque connectée → invitation à connecter (ou importer un CSV),
//   masquable.
// - Sinon → rien.
// ============================================================================
import React, { useState } from 'react';
import { Landmark, RefreshCw, Upload, X } from 'lucide-react';

const BROKEN = new Set(['error', 'expired', 'suspended']);
const DISMISS_KEY = 'yotori:dash-bank-cta-dismissed';

const readDismissed = () => {
  try { return localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
};

export function BankCta({ bankConnections = [], onConnect, onOpenBanks, onImport }) {
  const [dismissed, setDismissed] = useState(readDismissed);

  const broken = bankConnections.filter(c => BROKEN.has(c.status));
  const authorized = bankConnections.filter(c => c.status === 'authorized');
  const pending = bankConnections.filter(c => c.status === 'pending');

  if (broken.length > 0) {
    const names = [...new Set(broken.map(c => c.bank_name).filter(Boolean))];
    const list = names.length > 2 ? `${names.slice(0, 2).join(', ')} et ${names.length - 2} autre${names.length - 2 > 1 ? 's' : ''}` : names.join(' et ');
    return (
      <section className="bank-cta bank-cta--warn" role="status">
        <span className="bank-cta-ic" aria-hidden="true"><RefreshCw size={18}/></span>
        <div className="bank-cta-body">
          <div className="bank-cta-title">
            {broken.length === 1 ? '1 banque à reconnecter' : `${broken.length} banques à reconnecter`}
          </div>
          <p className="bank-cta-text">
            La synchronisation est en pause{list ? ` pour ${list}` : ''}. Reconnecter prend une minute :
            vos comptes et opérations sont conservés, sans doublon.
          </p>
        </div>
        <div className="bank-cta-actions">
          <button className="ds-btn primary" onClick={onOpenBanks}>Reconnecter</button>
        </div>
      </section>
    );
  }

  if (authorized.length > 0 || pending.length > 0 || dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    try { localStorage.setItem(DISMISS_KEY, '1'); } catch { /* navigation privée */ }
  };

  return (
    <section className="bank-cta">
      <span className="bank-cta-ic" aria-hidden="true"><Landmark size={18}/></span>
      <div className="bank-cta-body">
        <div className="bank-cta-title">Connectez votre banque</div>
        <p className="bank-cta-text">
          Vos soldes et opérations se mettent à jour tout seuls (open banking DSP2).
          Vos identifiants restent chez votre banque.
        </p>
      </div>
      <div className="bank-cta-actions">
        <button className="ds-btn primary" onClick={onConnect}><Landmark size={14}/> Connecter ma banque</button>
        {onImport && <button className="ds-btn ghost" onClick={onImport}><Upload size={14}/> Importer un CSV</button>}
      </div>
      <button className="bank-cta-close" onClick={dismiss} aria-label="Masquer ce message" title="Masquer">
        <X size={14}/>
      </button>
    </section>
  );
}
