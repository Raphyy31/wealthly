// ============================================================================
// Settings — shell router + rail nav
//
// Each section lives in ./settings/sections/XxxSection.jsx.
// Modals live in ./settings/modals/XxxModal.jsx.
// This file owns only: SETTINGS_SECTIONS, hash-sync, SettingsView shell.
// ============================================================================
import { useState, useEffect, useRef, useMemo } from 'react';
import { isJointAccount } from '../utils.js';
import { buildSetupSteps, setupProgress } from '../setupChecklist.js';
import { User, Users, Wallet, Shield, Sparkles, Globe, Database, Wand2, ArrowLeftRight, Tag, Store, Settings2, CheckCircle2, Circle, ChevronRight, ChevronLeft, Landmark, BrainCircuit, KeyRound, AlertTriangle, LogOut } from 'lucide-react';
import { gsap } from '../utils/gsapSetup.js';
import { usePageEnter } from '../hooks/usePageEnter.js';
import { useTranslation } from 'react-i18next';
import { MEMBER_PALETTE } from '../constants.js';

import { ProfilSection }        from './settings/sections/ProfilSection.jsx';
import { FoyerSection }         from './settings/sections/FoyerSection.jsx';
import { ComptesSection }       from './settings/sections/ComptesSection.jsx';
import { SecuriteSection }      from './settings/sections/SecuriteSection.jsx';
import { DevisesSection }       from './settings/sections/DevisesSection.jsx';
import { DonneesSection }       from './settings/sections/DonneesSection.jsx';
import { MyCategoriesSection }  from './settings/sections/MyCategoriesSection.jsx';
import { PayeesSection }        from './settings/sections/PayeesSection.jsx';
import { CustomRulesSection }   from './settings/sections/CustomRulesSection.jsx';
import { TransferRulesSection } from './settings/sections/TransferRulesSection.jsx';
import { LearningToggle }       from './settings/sections/LearningToggle.jsx';
import { MonthlyReportToggle }  from './settings/sections/MonthlyReportToggle.jsx';
import { MemberEditor }         from './settings/modals/MemberEditor.jsx';

// ============================================================================
// SETTINGS
// ============================================================================
const SETTINGS_SECTIONS = [
  { id: 'overview',   icon: Settings2, label: 'Vue d’ensemble', group: 'Mon espace' },
  { id: 'profil',     icon: User,      labelKey: 'settings.sections.profile', group: 'Mon espace' },
  { id: 'foyer',      icon: Users,     labelKey: 'settings.sections.household', group: 'Mon espace' },
  { id: 'comptes',    icon: Wallet,    labelKey: 'settings.sections.accounts', group: 'Mes finances' },
  { id: 'regles',     icon: Sparkles,  labelKey: 'settings.sections.rules', group: 'Mes finances' },
  { id: 'securite',   icon: Shield,    labelKey: 'settings.sections.security', group: 'Sécurité & données' },
  { id: 'devises',    icon: Globe,     labelKey: 'settings.sections.currency', group: 'Sécurité & données' },
  { id: 'donnees',    icon: Database,  labelKey: 'settings.sections.data', group: 'Sécurité & données' },
];
const SETTINGS_GROUPS = ['Mon espace', 'Mes finances', 'Sécurité & données'];

function readHashSection() {
  if (typeof window === 'undefined') return null;
  const m = window.location.hash.match(/^#settings\/([a-z]+)/);
  if (m && SETTINGS_SECTIONS.some(s => s.id === m[1])) return m[1];
  return null;
}

export function SettingsView({ members, accounts, accountBalances, saveMember, deleteMember, deleteAccount, updateAccount, mergeAccounts, transactions = [], transferIds, updateTags, setTransferOverride, exportData, importData, resetAllData, categories = [], reloadCategories, onCategoryCreated, onCategoryUpdated, onCategoryDeleted, showToast, fmt, baseCurrency = 'EUR', setBaseCurrency, rates, ratesDate, currentUser, onImport, recategorizeUncategorized, recategorizeTransfers, bankConnections = [], initialFocus, onConsumeInitialFocus, onLogout, onOpenAdmin }) {
  const { t } = useTranslation();
  const [editingMember, setEditingMember] = useState(null);
  const [activeSection, setActiveSection] = useState(() => readHashSection() || 'overview');
  const [accountsInitialTab, setAccountsInitialTab] = useState(null);
  const COLORS = MEMBER_PALETTE;

  useEffect(() => {
    if (!initialFocus) return;
    if (initialFocus === 'banks') {
      setActiveSection('comptes');
      setAccountsInitialTab('connexions');
    } else if (SETTINGS_SECTIONS.some(s => s.id === initialFocus) || initialFocus === 'overview') {
      // Ouverture ciblée depuis l'Accueil (étape de configuration).
      setActiveSection(initialFocus);
    }
    onConsumeInitialFocus?.();
  }, [initialFocus, onConsumeInitialFocus]);

  // Two-way sync with URL hash (#settings/securite etc.) — gives copy-pasteable deep links
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHash = () => {
      const s = readHashSection();
      if (s && s !== activeSection) setActiveSection(s);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [activeSection]);

  const goTo = (id) => {
    setActiveSection(id);
    if (typeof window !== 'undefined') {
      try { window.history.replaceState(null, '', `#settings/${id}`); } catch { /* ignore */ }
    }
  };

  const rootRef = usePageEnter(); // motion d'entrée standard (charte Forêt)

  return (
    <div className="settings-view" ref={rootRef}>
      {activeSection === 'overview' ? (
        <div className="subview-header" data-reveal>
          <div>
            <h1>Votre <em>profil.</em></h1>
            <p>Tous vos réglages, au même endroit.</p>
          </div>
        </div>
      ) : (
        <div className="profile-subhead" data-reveal>
          <button type="button" className="profile-back" onClick={() => goTo('overview')}>
            <ChevronLeft size={15}/> Profil
          </button>
        </div>
      )}

      <div className="settings-layout settings-layout--single" data-reveal>
        <div className="settings-content">
          {activeSection === 'overview' && (
            <ProfileHome
              currentUser={currentUser}
              members={members}
              accounts={accounts}
              bankConnections={bankConnections}
              categories={categories}
              transactions={transactions}
              baseCurrency={baseCurrency}
              goTo={goTo}
              onLogout={onLogout}
              onOpenAdmin={onOpenAdmin}
            />
          )}
          {activeSection === 'profil' && (
            <>
              <ProfilSection
                currentUser={currentUser}
                baseCurrency={baseCurrency}
                setBaseCurrency={setBaseCurrency}
              />
              <MonthlyReportToggle showToast={showToast} />
            </>
          )}

          {activeSection === 'foyer' && (
            <FoyerSection
              members={members}
              setEditingMember={setEditingMember}
              deleteMember={deleteMember}
              COLORS={COLORS}
            />
          )}

          {activeSection === 'comptes' && (
            <ComptesSection
              accounts={accounts}
              accountBalances={accountBalances}
              members={members}
              transactions={transactions}
              updateAccount={updateAccount}
              deleteAccount={deleteAccount}
              mergeAccounts={mergeAccounts}
              fmt={fmt}
              onImport={onImport}
              initialTab={accountsInitialTab}
              onConsumeInitialTab={() => setAccountsInitialTab(null)}
            />
          )}

          {activeSection === 'securite' && (
            <SecuriteSection currentUser={currentUser} bankConnections={bankConnections} />
          )}

          {activeSection === 'regles' && (
            <RegLesPanel
              t={t}
              categories={categories}
              accounts={accounts}
              transactions={transactions}
              transferIds={transferIds}
              updateTags={updateTags}
              setTransferOverride={setTransferOverride}
              reloadCategories={reloadCategories}
              onCategoryCreated={onCategoryCreated}
              onCategoryUpdated={onCategoryUpdated}
              onCategoryDeleted={onCategoryDeleted}
              showToast={showToast}
              recategorizeUncategorized={recategorizeUncategorized}
              recategorizeTransfers={recategorizeTransfers}
            />
          )}


          {activeSection === 'devises' && (
            <DevisesSection
              baseCurrency={baseCurrency}
              setBaseCurrency={setBaseCurrency}
              ratesDate={ratesDate}
            />
          )}

          {activeSection === 'donnees' && (
            <DonneesSection
              exportData={exportData}
              importData={importData}
              resetAllData={resetAllData}
            />
          )}
        </div>
      </div>

      {editingMember && <MemberEditor member={editingMember} onSave={(m) => { saveMember(m); setEditingMember(null); }} onCancel={() => setEditingMember(null)}/>}
    </div>
  );
}

// ─── Profil : tous les réglages dans une seule liste (modèle Revolut) ────
// Une ligne = une section, avec son état en clair ; la checklist de
// configuration reste en tête tant qu'elle n'est pas terminée.
function ProfileHome({ currentUser, members = [], accounts = [], bankConnections = [], categories = [], transactions = [], baseCurrency = 'EUR', goTo, onLogout, onOpenAdmin }) {
  const jointCount = accounts.filter(isJointAccount).length;
  const connectedCount = bankConnections.filter(c => c.status === 'authorized').length;
  const bankIssues = bankConnections.filter(c => ['error', 'expired', 'suspended'].includes(c.status)).length;
  const uncategorized = transactions.filter(tx => !tx.categoryId).length;
  // Même liste que « À faire maintenant » sur l'Accueil (setupChecklist.js).
  const checks = useMemo(
    () => buildSetupSteps({ currentUser, members, accounts, bankConnections, transactions }),
    [currentUser, members, accounts, bankConnections, transactions],
  );
  const { done: doneCount, percent: score } = setupProgress(checks);
  const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
  const groups = [
    {
      title: 'Mon foyer',
      rows: [
        {
          section: 'foyer', Icon: Users, label: 'Foyer et membres',
          detail: `${plural(members.length, 'membre')}${jointCount ? ` · ${plural(jointCount, 'compte commun', 'comptes communs')}` : ''}`,
        },
        {
          section: 'comptes', Icon: Landmark, label: 'Banques et comptes',
          detail: `${plural(accounts.length, 'compte')} · ${bankIssues
            ? `${plural(bankIssues, 'connexion')} à renouveler`
            : plural(connectedCount, 'banque connectée', 'banques connectées')}`,
          alert: bankIssues > 0,
        },
      ],
    },
    {
      title: 'Mes finances',
      rows: [
        {
          section: 'regles', Icon: BrainCircuit, label: 'Catégories et règles',
          detail: uncategorized ? `${plural(uncategorized, 'opération')} à classer` : `${categories.length} catégories · classement automatique`,
          alert: uncategorized > 0,
        },
      ],
    },
    {
      title: 'Préférences',
      rows: [
        { section: 'profil', Icon: User, label: 'Identité et rapport mensuel', detail: currentUser?.email || '' },
        { section: 'devises', Icon: Globe, label: 'Devises et langue', detail: `Devise d’affichage : ${baseCurrency}` },
      ],
    },
    {
      title: 'Sécurité et données',
      rows: [
        {
          section: 'securite', Icon: Shield, label: 'Sécurité',
          detail: currentUser?.totp_enabled ? 'Double authentification activée' : 'Double authentification à activer',
          alert: !currentUser?.totp_enabled,
        },
        { section: 'donnees', Icon: Database, label: 'Données', detail: 'Export, import, remise à zéro' },
      ],
    },
  ];

  return (
    <section className="profile-home">
      {currentUser && (
        <div className="profile-identity">
          <span className="profile-avatar">{(currentUser.full_name || currentUser.email || '?')[0].toUpperCase()}</span>
          <span className="profile-identity-copy">
            <strong>{currentUser.full_name || currentUser.email?.split('@')[0]}</strong>
            <small>{currentUser.email}</small>
          </span>
        </div>
      )}

      {score < 100 && (
        <div className="settings-health-card">
          <div className="settings-health-score" style={{ '--score': `${score}%` }}><strong>{score}%</strong><span>configuré</span></div>
          <div className="settings-health-body">
            <div className="settings-health-title"><span>Terminez votre configuration</span><small>{doneCount}/{checks.length} étapes</small></div>
            <div className="settings-checklist">
              {checks.map(item => (
                <button key={item.id} type="button" className={item.done ? 'is-done' : ''} onClick={() => goTo(item.section)} title={item.detail}>
                  {item.done ? <CheckCircle2 size={15}/> : <Circle size={15}/>}<span>{item.label}</span>{!item.done && <ChevronRight size={13}/>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {groups.map(group => (
        <div className="profile-group" key={group.title}>
          <h3>{group.title}</h3>
          <ul>
            {group.rows.map(({ section, Icon, label, detail, alert }) => (
              <li key={section}>
                <button type="button" className="profile-row" onClick={() => goTo(section)}>
                  <span className="profile-row-icon"><Icon size={17}/></span>
                  <span className="profile-row-copy"><strong>{label}</strong><small className={alert ? 'is-alert' : ''}>{detail}</small></span>
                  <ChevronRight size={15} className="profile-row-chev"/>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}

      <div className="profile-group">
        <ul>
          {currentUser?.is_admin && onOpenAdmin && (
            <li>
              <button type="button" className="profile-row" onClick={onOpenAdmin}>
                <span className="profile-row-icon"><KeyRound size={17}/></span>
                <span className="profile-row-copy"><strong>Administration</strong><small>Utilisateurs et foyers</small></span>
                <ChevronRight size={15} className="profile-row-chev"/>
              </button>
            </li>
          )}
          {onLogout && (
            <li>
              <button type="button" className="profile-row profile-row--danger" onClick={onLogout}>
                <span className="profile-row-icon"><LogOut size={17}/></span>
                <span className="profile-row-copy"><strong>Se déconnecter</strong></span>
              </button>
            </li>
          )}
        </ul>
      </div>
    </section>
  );
}

// ─── RegLesPanel : tab navigation horizontale pour Catégories & règles ───
// Au lieu d'un long scroll, l'utilisateur clique sur la tab du module qu'il
// veut voir. Crossfade GSAP entre tabs. Compteurs en chip sur chaque tab.
function RegLesPanel({
  t, categories, accounts, transactions, transferIds, updateTags, setTransferOverride,
  reloadCategories, onCategoryCreated, onCategoryUpdated, onCategoryDeleted, showToast,
  recategorizeUncategorized, recategorizeTransfers,
}) {
  const [activeTab, setActiveTab] = useState('payees');
  const [showAdvancedRules, setShowAdvancedRules] = useState(false);
  const contentRef = useRef(null);
  const tabsRef = useRef(null);
  const indicatorRef = useRef(null);

  // Anime le crossfade au changement de tab
  useEffect(() => {
    if (!contentRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(contentRef.current,
      { opacity: 0, y: 6 },
      { opacity: 1, y: 0, duration: 0.32, ease: 'power3.out' }
    );
  }, [activeTab]);

  // GSAP magic-line — l'indicateur cobalt slide entre les boutons de tab
  // (sprint GSAP avance 2026-05-20). Mesure le rect du bouton actif et
  // anime left/width avec spring physics pour un feel naturel.
  useEffect(() => {
    if (!tabsRef.current || !indicatorRef.current) return;
    const activeBtn = tabsRef.current.querySelector('.reg-tab.is-active');
    if (!activeBtn) return;
    const containerRect = tabsRef.current.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    const left = btnRect.left - containerRect.left + tabsRef.current.scrollLeft;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    gsap.to(indicatorRef.current, {
      x: left,
      width: btnRect.width,
      duration: reduce ? 0 : 0.42,
      ease: 'expo.out',
    });
  }, [activeTab]);

  const tabs = [
    {
      id: 'payees',
      icon: Store,
      label: 'Marchands',
      desc: 'La méthode recommandée. Assigne une catégorie à un marchand : toutes ses variantes futures (Picard, PICARD #234, PIC.PARIS) en héritent automatiquement.',
      example: 'Picard → Courses',
    },
    {
      id: 'categories',
      icon: Tag,
      label: 'Catégories',
      desc: 'Vos grandes familles de budget. Ouvrez une catégorie pour organiser ses détails sans alourdir la liste principale.',
      example: '',
    },
    {
      id: 'rules-vir',
      icon: ArrowLeftRight,
      label: 'Virements internes',
      desc: 'Évite que vos mouvements entre comptes soient comptés comme des dépenses.',
      example: 'LIVRET A → virement vers votre Livret',
    },
  ];

  const activeTabConfig = tabs.find(t => t.id === activeTab) || tabs[0];

  return (
    <section className="settings-panel settings-regles">
      <header>
        <h2>{t('settings.rules.title')} <em>{t('settings.rules.titleAccent')}</em></h2>
        <p className="settings-panel-intro">{t('settings.rules.intro')}</p>
      </header>

      {/* Tabs horizontales — icone + label, design ATM avec actif coloré
          + indicateur cobalt magic-line qui slide entre tabs via GSAP */}
      <div className="reg-tabs" role="tablist" aria-label="Sections règles & catégories" ref={tabsRef}>
        <span className="reg-tab-indicator" ref={indicatorRef} aria-hidden="true"/>
        {tabs.map(tab => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              className={`reg-tab ${activeTab === tab.id ? 'is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              role="tab"
              aria-selected={activeTab === tab.id}
            >
              <Icon size={16} className="reg-tab-icon"/>
              <span className="reg-tab-label">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Description de la section active — pédagogique, exemple inline */}
      <div className="reg-section-desc">
        <p>{activeTabConfig.desc}</p>
        {activeTabConfig.example && (
          <p className="reg-section-example">Exemple : <code>{activeTabConfig.example}</code></p>
        )}
      </div>

      <div ref={contentRef} className="reg-content" role="tabpanel">
        {activeTab === 'payees' && (
          <>
            <PayeesSection categories={categories} showToast={showToast} />

            {/* Mots-clés bruts — repli "Avancé". Pour les libellés qu'aucun
                marchand ne couvre (ex. "VIR LBP 0345"). */}
            <section className="card" style={{ marginTop: 16 }}>
              <button
                type="button"
                onClick={() => setShowAdvancedRules(v => !v)}
                className="reg-advanced-toggle"
                aria-expanded={showAdvancedRules}
              >
                <Wand2 size={15}/>
                <span>Règles par mot-clé (avancé)</span>
                <span className="reg-advanced-caret" data-open={showAdvancedRules}>›</span>
              </button>
              {showAdvancedRules && (
                <div style={{ borderTop: '1px solid var(--border)', padding: '14px 18px 18px' }}>
                  <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '0 0 12px', lineHeight: 1.5 }}>
                    Si la transaction contient un mot-clé brut, elle reçoit la catégorie choisie. À utiliser
                    quand le marchand n'est pas détectable. Exemple : <code>VIR LBP 0345 → Virement</code>.
                  </p>
                  <CustomRulesSection categories={categories} />
                </div>
              )}
            </section>
          </>
        )}

        {activeTab === 'categories' && (
          <>
            <LearningToggle showToast={showToast} />
            <MyCategoriesSection
              categories={categories}
              transactions={transactions}
              reloadCategories={reloadCategories}
              onCategoryCreated={onCategoryCreated}
              onCategoryUpdated={onCategoryUpdated}
              onCategoryDeleted={onCategoryDeleted}
              showToast={showToast}
            />
          </>
        )}

        {activeTab === 'rules-vir' && (
          <TransferRulesSection
            accounts={accounts}
            transactions={transactions}
            transferIds={transferIds}
            updateTags={updateTags}
            setTransferOverride={setTransferOverride}
            showToast={showToast}
          />
        )}
      </div>

      {/* Outils — footer toujours visible (le plus utilisé : « re-catégoriser »
          ne devrait pas être enterré dans un onglet à part). */}
      {(recategorizeUncategorized || recategorizeTransfers) && (
        <div className="card settings-tools" style={{ marginTop: 20 }}>
          <div className="card-header">
            <h3><Settings2 size={16}/> Outils</h3>
            <span className="card-meta">Ré-applique les règles à l'historique.</span>
          </div>
          <div className="settings-tools-list">
            {recategorizeUncategorized && (
              <div className="settings-tool-row">
                <div className="settings-tool-text">
                  <strong>Re-catégoriser les non catégorisées</strong>
                  <span>Applique vos règles aux transactions en « Non catégorisé ».</span>
                </div>
                <button className="ds-btn ds-btn--primary" type="button" onClick={recategorizeUncategorized}>Lancer</button>
              </div>
            )}
            {recategorizeTransfers && (
              <div className="settings-tool-row">
                <div className="settings-tool-text">
                  <strong>Rejouer la détection des virements</strong>
                  <span>AMEX, échelonnés, top-ups Revolut/Lydia/Wise. Tes overrides sont préservés.</span>
                </div>
                <button className="ds-btn" type="button" onClick={recategorizeTransfers}>Lancer</button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
