import React, { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from 'react';
import { Upload, Plus, TrendingUp, TrendingDown, Wallet, Home, Coins, CreditCard, Users, Settings, Download, Trash2, Edit3, Check, X, ChevronRight, ChevronLeft, ChevronDown, AlertCircle, AlertTriangle, Repeat, Calendar, ArrowUpDown, Eye, EyeOff, Sparkles, PiggyBank, Bitcoin, Banknote, Landmark, BarChart3, Target, Heart, Sun, Moon, Zap, Activity, ArrowUp, ArrowDown, Minus, PartyPopper, Lightbulb, Bell, ChevronUp, Play, Lock, Unlock, LogOut, Cloud, RefreshCw, FileText, FileUp, Calculator, Link2, Unlink, Menu, Search, Loader2, LineChart as LineChartIcon } from 'lucide-react';
import * as api from './api.js';
import { useTranslation } from 'react-i18next';
import { LangButton } from './components/LangButton.jsx';
import { CurrencyButton } from './components/CurrencyButton.jsx';
import { HideAmountsContext } from './contexts/HideAmounts.jsx';
import { CurrencyContext } from './contexts/Currency.jsx';
import { getDemoData } from './demoData.js';
import {
  APP_NAME, STORAGE_KEYS, DEFAULT_CATEGORIES, DEFAULT_RULES, BANK_PROFILES,
  ASSET_TYPES, ASSET_CLASS_MAP, LIABILITY_TYPES,
} from './constants.js';
import { storage } from './storage.js';
import {
  formatCurrency, formatDate, monthKey, dayOfMonth, generateId, hashTransaction,
  parseCSV, detectBankProfile, autoDetectMapping, applyMapping,
  categorize, detectRecurring, extractMerchantFromLabel,
  accountIncludeInNetWorth,
  detectInternalTransfers, convertCurrency, ACCOUNT_ROLES, bankColor,
  fmtAmount, matchTransferRule, buildTransferDestTag, formatBankName,
  shiftMonthForDate, isJointAccount,
} from './utils.js';
import { classifyCashflowTransaction, FLOW_KINDS } from './financeEngine.js';
import { buildLookThrough, lookThroughCategorySplit } from './lookThrough.js';
import { buildSetupSteps } from './setupChecklist.js';
import { findMerchantSiblings, merchantName, merchantRulePattern } from './merchants.js';
import { useRates } from './hooks/useRates.js';
import { useBaseCurrency } from './hooks/useBaseCurrency.js';
import { useQuotes } from './hooks/useQuotes.js';
import { Combobox } from './components/Combobox.jsx';
import { Mandatory2FAOverlay } from './components/Mandatory2FAOverlay.jsx';
import { BankReconnectModal, connectionsNeedingReconnect } from './components/BankReconnectModal.jsx';
import { Skeleton } from './components/Skeleton.jsx';
import { Styles } from './Styles.jsx';
import { Toast } from './components/Toast.jsx';
import { DemoTour } from './components/DemoTour.jsx';
import { BankMark } from './components/ui/BankMark.jsx';
import { ResponsiveModal } from './components/ui/ResponsiveModal.jsx';
import { useIncomeShift } from './hooks/useIncomeShift.js';
import { effectiveMonth } from './utils.js';
import { buildInsightsSnapshot } from './utils.js';
import { AIInsights } from './components/AIInsights.jsx';
import { AnimatedNumber } from './components/AnimatedNumber.jsx';
import { SyncProgressBar } from './components/SyncProgressBar.jsx';
import { PostSyncReviewModal } from './components/PostSyncReviewModal.jsx';
import { Onboarding } from './views/Onboarding.jsx';
import { dcaApi } from './api.js';
import { AccountDrawer } from './components/AccountDrawer.jsx';
import { useTheme, ThemeToggle } from './components/ui/ThemeToggle.jsx';
import Logo from './components/Logo.jsx';
import { AddWealthModal } from './components/AddWealthModal.jsx';
import { BankConnectModal } from './components/BankConnectModal.jsx';
import { MemberEditor } from './views/settings/modals/MemberEditor.jsx';
import { CreateRuleModal } from './components/CreateRuleModal.jsx';
import { AiPromptModal } from './components/AiPromptModal.jsx';
import { detectDuplicates } from './utils/duplicateDetector.js';
import { DuplicateMergeModal } from './components/DuplicateMergeModal.jsx';
import { gsap } from './utils/gsapSetup.js';
import { useWealthItems } from './hooks/useWealthItems.js';

const TaxSimulator = lazy(() => import('./TaxSimulator.jsx'));
const Dashboard = lazy(() => import('./views/Dashboard.jsx').then(m => ({ default: m.Dashboard })));
const Transactions = lazy(() => import('./views/Transactions.jsx').then(m => ({ default: m.Transactions })));
const Monthly = lazy(() => import('./views/Monthly.jsx').then(m => ({ default: m.Monthly })));
const Cashflow = lazy(() => import('./views/Cashflow.jsx').then(m => ({ default: m.Cashflow })));
const Wealth = lazy(() => import('./views/Wealth.jsx').then(m => ({ default: m.Wealth })));
const SettingsView = lazy(() => import('./views/Settings.jsx').then(m => ({ default: m.SettingsView })));
const Admin = lazy(() => import('./views/Admin.jsx').then(m => ({ default: m.Admin })));
const ImportFlow = lazy(() => import('./views/ImportFlow.jsx').then(m => ({ default: m.ImportFlow })));
const DCAView = lazy(() => import('./views/DCA.jsx').then(m => ({ default: m.DCAView })));
const SubscriptionsView = lazy(() => import('./views/Subscriptions.jsx').then(m => ({ default: m.SubscriptionsView })));
const Projection = lazy(() => import('./views/Projection.jsx').then(m => ({ default: m.Projection })));
const ImmoSimulator = lazy(() => import('./views/ImmoSimulator.jsx').then(m => ({ default: m.ImmoSimulator })));

// bankColor is now in utils.js (shared with Settings → Comptes avatars).

// ============================================================================
// MAIN APP
// ============================================================================
export default function YotoriApp({ demoMode = false, onExitDemo, onLogout }) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  // Tri-state : null = inconnu (attend backend), true = membres existent,
  // false = household vide (afficher Onboarding). On ne trust localStorage
  // QUE si la valeur est explicitement '1' (deja onboarde sur ce device).
  // Sur nouveau device localStorage vide -> null -> on attend l'API avant
  // d'afficher l'Onboarding (sinon flash qui ferait recreer un user).
  const [onboarded, setOnboarded] = useState(() => {
    try {
      const v = localStorage.getItem(STORAGE_KEYS.ONBOARDED);
      if (v === '1') return true;
      // '0' ou null -> on attend la verification backend
      return null;
    } catch { return null; }
  });
  // URL hash routing: #/<view>?m=<memberId>. Lets refresh / back-forward /
  // bookmark / share links restore the exact view + active member.
  //
  // Edge case 2026-05-19 : Settings utilise son propre format `#settings/<section>`
  // (sans `/` après `#`). Sans normalisation, parseHash retournait "settings/securite"
  // qui ne matchait aucune vue → fallback Dashboard sur refresh. On strip tout ce
  // qui suit le premier `/` pour récupérer juste "settings".
  const parseHash = () => {
    if (typeof window === 'undefined') return { view: 'dashboard', memberId: 'all' };
    const raw = (window.location.hash || '').replace(/^#\/?/, '');
    const [path, query] = raw.split('?');
    const params = new URLSearchParams(query || '');
    // Normalise les sous-chemins (ex: "settings/securite" → "settings")
    let view = (path || 'dashboard').split('/')[0] || 'dashboard';
    // Coffre-fort retiré : d'anciens liens/bookmarks #/vault retombent sur le dashboard.
    if (view === 'vault') view = 'dashboard';
    return { view, memberId: params.get('m') || 'all' };
  };
  const initialHash = parseHash();
  const [view, setView] = useState(initialHash.view);
  // Page transitions GSAP : a chaque changement de view, le contenu fade-in
  // depuis y+12 / opacity 0. Respect prefers-reduced-motion (skip si actif).
  const contentRef = useRef(null);
  useEffect(() => {
    if (!contentRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(contentRef.current,
      { opacity: 0, y: 14 },
      { opacity: 1, y: 0, duration: 0.42, ease: 'power3.out' }
    );
  }, [view]);
  // Sidebar nav magic line : un trait cobalt unique glisse vers l'item actif
  // au lieu d'apparaitre brusquement. Mesure top/height du bouton .on et
  // anime l'indicator. Premier rendu = snap (sans anim), changements = slide.
  const navRef = useRef(null);
  const navIndicatorRef = useRef(null);
  const navIndicatorMountedRef = useRef(false);
  useEffect(() => {
    const nav = navRef.current;
    const indicator = navIndicatorRef.current;
    if (!nav || !indicator) return;
    const activeBtn = nav.querySelector('button.on');
    if (!activeBtn) {
      gsap.to(indicator, { opacity: 0, duration: 0.18, ease: 'power2.out' });
      return;
    }
    const top = activeBtn.offsetTop + (activeBtn.offsetHeight - 18) / 2;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!navIndicatorMountedRef.current || reduced) {
      gsap.set(indicator, { y: top, opacity: 1 });
      navIndicatorMountedRef.current = true;
    } else {
      gsap.to(indicator, {
        y: top,
        opacity: 1,
        duration: 0.42,
        ease: 'expo.out',
      });
    }
  }, [view, loading]);
  // Account drawer + cross-view transaction filter (set when "voir toutes" is
  // clicked from the drawer, consumed by <Transactions> on mount).
  const [drawerAccount, setDrawerAccount] = useState(null);
  // Member editor accessible depuis la sidebar (+) ou Settings > Foyer.
  // {} = nouveau membre, objet = edition d'un membre existant, null = ferme.
  const [editingMember, setEditingMember] = useState(null);
  // Mutation activity tracker — pilote la top progress bar pour que l'user
  // sache que "ca tourne" et n'enchaine pas les double-clics.
  const [mutationsInFlight, setMutationsInFlight] = useState(0);
  useEffect(() => {
    const unsub = api.subscribeMutations(count => setMutationsInFlight(count));
    return unsub;
  }, []);
  // Initial sync indicator — true tant que le 1er reloadAll() n'a pas fini.
  // Sans ca, en navigation privee ou apres Ctrl+Shift+R, l'user voit un app
  // vide pendant 15-30s (Railway cold start) et croit que ses donnees sont
  // perdues. Banner explicite + spinner pour communiquer 'sync en cours'.
  const [initialSyncing, setInitialSyncing] = useState(true);
  const initialSyncDoneRef = useRef(false);
  // Backend health — banner "le serveur ne repond pas" + retry auto quand
  // Railway tombe (incident infra, cold start raté, crash). On garde les
  // donnees affichees en read-only pendant ce temps au lieu d'ecran vide.
  const [backendStatus, setBackendStatus] = useState({ status: 'online', offlineSince: null, retryAttempt: 0 });
  useEffect(() => {
    const unsub = api.subscribeBackendStatus(s => setBackendStatus(s));
    return unsub;
  }, []);
  const [navOpen, setNavOpen] = useState(false);
  const mobileMenuButtonRef = useRef(null);
  const mobileMenuCloseRef = useRef(null);
  useEffect(() => {
    if (!navOpen) return undefined;

    const previousOverflow = document.body.style.overflow;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setNavOpen(false);
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    // Move keyboard and screen-reader users into the newly opened drawer.
    requestAnimationFrame(() => mobileMenuCloseRef.current?.focus());

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      mobileMenuButtonRef.current?.focus();
    };
  }, [navOpen]);
  const [txInitialAccountFilter, setTxInitialAccountFilter] = useState(null);
  const [theme] = useTheme();
  const [members, setMembers] = useState([]);
  const [activeMemberId, setActiveMemberId] = useState(initialHash.memberId);
  const [accounts, setAccounts] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [assets, setAssets] = useState([]);
  const [liabilities, setLiabilities] = useState([]);
  const [categories, setCategories] = useState(DEFAULT_CATEGORIES);
  const [customRules, setCustomRules] = useState([]);
  const [columnMappings, setColumnMappings] = useState({});
  const [budgets, setBudgets] = useState({});
  const [recurringOverrides, setRecurringOverrides] = useState({});
  const [goals, setGoals] = useState([]);
  const [achievements, setAchievements] = useState([]);
  const [fixedCharges, setFixedCharges] = useState([]);
  const [dcaPlans, setDcaPlans] = useState([]);
  const [plannedEvents, setPlannedEvents] = useState([]);
  // Mois type est scoped par (foyer, membre). Map { scopeKey: refMonth }.
  // scopeKey = activeMemberId si adulte, sinon 'household' (Famille / compte joint).
  const [refMonthsByScope, setRefMonthsByScope] = useState({});
  const [currentUser, setCurrentUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('w2:current_user') || 'null'); } catch { return null; }
  });
  // 2FA reportée par l'utilisateur ("Configurer plus tard") — on mémorise le
  // choix pour ne pas re-bloquer l'accès à chaque visite. Réactivable depuis
  // Réglages → Sécurité.
  const [twoFASkipped, setTwoFASkipped] = useState(() => {
    try { return localStorage.getItem('yotori:2fa_skipped') === '1'; } catch { return false; }
  });
  const skip2FA = () => {
    try { localStorage.setItem('yotori:2fa_skipped', '1'); } catch {}
    setTwoFASkipped(true);
  };
  const [hideAmounts, setHideAmounts] = useState(false);
  useEffect(() => {
    if (hideAmounts) document.documentElement.setAttribute('data-hide-amounts', '1');
    else document.documentElement.removeAttribute('data-hide-amounts');
  }, [hideAmounts]);

  // Mode presentation retire 2026-05-22 (raccourci Cmd+Shift+P + entree menu)
  // — non utilise avec la nouvelle landing v4 cinematic.

  // Auto-launch DemoTour quand l'user vient de Landing via le bouton
  // "Voir la presentation" -> App.jsx pose le flag, on le pioche ici
  // au mount, on le supprime, puis on declenche le tour apres un court
  // delai pour laisser l'app finir son premier render.
  useEffect(() => {
    try {
      if (localStorage.getItem('yotori:auto_demo_tour') === '1') {
        localStorage.removeItem('yotori:auto_demo_tour');
        const tid = setTimeout(() => setDemoTourActive(true), 600);
        return () => clearTimeout(tid);
      }
    } catch {}
  }, []);
  const [toasts, setToasts] = useState([]);
  // Reglage decalage salaire fin de mois — partage avec Monthly.jsx via
  // localStorage. Utilise ici pour que monthlyEvolution / thisMonthStats /
  // Dashboard reflechissent le shift (sinon Dashboard affiche "0 entrees
  // ce mois" alors que Monthly affiche le salaire shifte).
  const { settings: incomeShiftSettings } = useIncomeShift();

  // Sync orchestration — remplace le syncBusy string par un objet structure
  // qui pilote SyncProgressBar (top bar + pill stages). Shape :
  //   null                                = idle
  //   { stage, label, current, total, progress } = en cours
  //   stage = 'connecting' | 'balance' | 'transactions' | 'success' | 'error'
  // Helper utilitaires juste apres.
  const [syncStatus, setSyncStatus] = useState(null);
  const setSyncStage = useCallback((stage, label, opts = {}) => {
    setSyncStatus({
      stage,
      label,
      current: opts.current || 1,
      total: opts.total || 1,
      progress: typeof opts.progress === 'number' ? opts.progress : null,
    });
  }, []);
  // Garde une compat avec les callsites existants qui passent juste un string.
  // Resout en stage 'connecting' (= spinner) pour ne casser ni les anciens
  // appels ni l'API setSyncBusy ailleurs dans le code.
  const setSyncBusy = useCallback((labelOrNull) => {
    if (labelOrNull === null || labelOrNull === undefined) {
      setSyncStatus(null);
    } else {
      setSyncStage('connecting', labelOrNull);
    }
  }, [setSyncStage]);
  // Category Learning : quand le backend crée une règle apprise après 2
  // recatégorisations manuelles du même payee, on propose à l'user d'appliquer
  // la règle aux tx historiques du marchand. null = idle, sinon les infos
  // pour rendre la bannière + appeler /apply-retroactively.
  const [learningOffer, setLearningOffer] = useState(null);
  // Bandeau « appliquer à tout le marchand » après une correction de catégorie.
  const [merchantOffer, setMerchantOffer] = useState(null);
  useEffect(() => {
    if (!merchantOffer) return undefined;
    const timer = setTimeout(() => setMerchantOffer(null), 15000);
    return () => clearTimeout(timer);
  }, [merchantOffer]);
  // IDs des nouvelles tx ramenées par la dernière sync GoCardless. Alimente
  // la PostSyncReviewModal qui propose à l'user de valider les catégories
  // attribuées automatiquement. null = pas de modale, [] = aucune nouvelle tx
  // (donc on n'ouvre pas).
  const [postSyncReviewIds, setPostSyncReviewIds] = useState(null);
  const [txInitialReviewMode, setTxInitialReviewMode] = useState(null);
  const [settingsFocus, setSettingsFocus] = useState(null);
  const [sidebarMenuOpen, setSidebarMenuOpen] = useState(false);
  // Sections nav repliables (accordéon) — état persisté. Une section repliée
  // n'affiche plus ses items en mode déployé → sidebar moins entassée.
  const [navCollapsed, setNavCollapsed] = useState(() => {
    const defaults = { explore: true, accounts: true };
    try { return { ...defaults, ...(JSON.parse(localStorage.getItem('yotori:nav_collapsed') || '{}') || {}) }; }
    catch { return defaults; }
  });
  const toggleNavGroup = useCallback((key) => {
    setNavCollapsed((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try { localStorage.setItem('yotori:nav_collapsed', JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);
  useEffect(() => {
    if (!['subscriptions', 'projection', 'dca', 'immo', 'tax'].includes(view)) return;
    setNavCollapsed((prev) => {
      if (!prev.explore) return prev;
      const next = { ...prev, explore: false };
      try { localStorage.setItem('yotori:nav_collapsed', JSON.stringify(next)); } catch {}
      return next;
    });
  }, [view]);
  // C4 — workspace switcher (member dropdown, kept for fallback / future)
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  // Mode Presentation auto-tour (pitch investisseurs 2026-05). Trigger via
  // user menu OU keyboard shortcut Cmd+Shift+P (Ctrl+Shift+P sur Windows).
  const [demoTourActive, setDemoTourActive] = useState(false);

  // Multi-currency: user's display currency + live FX rates (Frankfurter, 1h cache).
  // EUR base is implicit (rates table is { USD: 1.08, GBP: 0.85, CHF: 0.97 }).
  const [baseCurrency, setBaseCurrency] = useBaseCurrency();
  const { rates, date: ratesDate } = useRates();

  // Live investment quotes — derive the unique ticker list from assets and
  // hand it to useQuotes. Yahoo Finance via /quotes endpoint (5-min cache).
  const tickerList = useMemo(
    () => assets.map(a => a.ticker).filter(Boolean),
    [assets]
  );
  const { quotes: liveQuotes } = useQuotes(tickerList);

  // Banking sync state
  const [bankConnections, setBankConnections] = useState([]);
  const [bankingPendingState, setBankingPendingState] = useState(null); // state param from callback URL

  const [showAddAccount, setShowAddAccount] = useState(false);
  // Etape initiale du modal compte bancaire (sidebar + button vs Dashboard
  // CTA). null = ferme, 'choice' = ouvre sur le choix banque / manuel,
  // 'bank-list' = skip directement a la liste des banques.
  const [addBankAccountStep, setAddBankAccountStep] = useState(null);
  const [showBankConnect, setShowBankConnect] = useState(false);
  // Reconnexion proactive : connexions bancaires dont le consentement DSP2
  // expire bientôt (ou est déjà expiré). Le modal s'affiche une fois par jour
  // au démarrage pour éviter que l'user découvre des soldes figés.
  const [reconnectPrompt, setReconnectPrompt] = useState(null);
  // Quand le wizard "+ Ajouter" termine en mode manuel, on stocke ici
  // { category, subtype } pour que la vue Patrimoine ouvre l'éditeur
  // canonique correspondant (LiabilityEditor / RealEstateEditor / SimpleAssetEditor).
  const [seededNewItem, setSeededNewItem] = useState(null);

  const [importFile, setImportFile] = useState(null);
  const [importStep, setImportStep] = useState('upload');
  const [parsedData, setParsedData] = useState(null);
  const [detectedBank, setDetectedBank] = useState(null);
  const [currentMapping, setCurrentMapping] = useState({});
  const [importAccount, setImportAccount] = useState({ name: '', bank: '', memberIds: [], type: 'checking', initialBalance: 0 });
  const [importPreview, setImportPreview] = useState([]);
  const [aiCategorizing, setAiCategorizing] = useState(false);
  const [importing, setImporting] = useState(false);

  // ============================================================================
  // API ↔ Frontend mapping helpers (snake_case ↔ camelCase)
  // ============================================================================
  // Convert an Account from API shape to frontend shape (memberIds, initialBalance...)
  const accountFromApi = (a) => ({
    id: a.id,
    name: a.name,
    bank: a.bank,
    type: a.type,
    role: a.role || 'principal',
    isJoint: !!a.is_joint,
    iban: a.iban || null,
    initialBalance: a.initial_balance,
    currency: a.currency || 'EUR',
    memberIds: a.member_ids || [],
    currentBalance: a.current_balance,
    // Solde officiel banque rafraichi a chaque sync GoCardless. null = compte
    // manuel/CSV (alors le frontend fallback sur initial + somme tx).
    last_known_balance: a.last_known_balance,
    last_balance_at: a.last_balance_at || null,
    // Alias camelCase pour les vues (Dashboard) qui affichent "synced il y a X".
    // Reflete la derniere fois ou le solde officiel a ete rafraichi.
    lastSyncedAt: a.last_balance_at || null,
    source: a.source || 'manual',
    externalId: a.external_id || null,
  });
  const accountToApi = (a) => ({
    name: a.name,
    bank: a.bank,
    type: a.type,
    role: a.role || 'principal',
    is_joint: !!a.isJoint,
    iban: a.iban || null,
    initial_balance: parseFloat(a.initialBalance) || 0,
    currency: a.currency || 'EUR',
    member_ids: a.memberIds || [],
  });
  // Transactions
  const txFromApi = (t) => ({
    id: t.id,
    accountId: t.account_id,
    date: t.date,
    label: t.label || '',
    amount: t.amount,
    categoryId: t.category_slug, // we treat slugs as ids on the frontend
    isManualCategory: t.is_manual_category,
    isRecurringOverride: t.is_recurring_override,
    isTransferOverride: t.is_transfer_override ?? null,
    notes: t.notes || '',
    tags: t.tags || [],
    payeeId: t.payee_id || null,
    payeeName: t.payee_name || null,
    catSource: t.cat_source || null, // user_rule | payee_default | learned_rule | builtin_rule | llm | unknown
    reviewStatus: t.review_status || null, // null | 'pending' | 'reviewed' — alimente la modale post-sync
  });
  const txToApi = (t) => ({
    account_id: t.accountId,
    date: t.date,
    label: t.label || '',
    amount: parseFloat(t.amount),
    category_slug: t.categoryId || null,
    is_manual_category: t.isManualCategory || false,
    is_recurring_override: t.isRecurringOverride ?? null,
    is_transfer_override: t.isTransferOverride ?? null,
    notes: t.notes || '',
    tags: t.tags || [],
  });
  // Assets
  const assetFromApi = (a) => ({
    id: a.id,
    type: a.type,
    name: a.name,
    currentValue: a.current_value,
    currency: a.currency || 'EUR',
    ticker: a.ticker || '',
    isin: a.isin || '',
    quantity: a.quantity ?? null,
    notes: a.notes || '',
    memberIds: a.member_ids || [],
    updatedAt: a.updated_at,
    subtype: a.subtype || null,
    purchasePrice: a.purchase_price ?? null,
    surfaceM2: a.surface_m2 ?? null,
    notaryFees: a.notary_fees ?? null,
    agencyFees: a.agency_fees ?? null,
    worksFees: a.works_fees ?? null,
    furnitureFees: a.furniture_fees ?? null,
    purchaseDate: a.purchase_date || null,
    constructionYear: a.construction_year ?? null,
    ownershipPct: a.ownership_pct ?? 100,
    address: a.address || '',
    parentAssetId: a.parent_asset_id || null,
  });
  const assetToApi = (a) => {
    const numOrNull = (v) => (v === '' || v == null) ? null : parseFloat(v);
    const intOrNull = (v) => (v === '' || v == null) ? null : parseInt(v, 10);
    return {
      type: a.type,
      name: a.name,
      current_value: parseFloat(a.currentValue) || 0,
      currency: a.currency || 'EUR',
      ticker: (a.ticker || '').trim().toUpperCase() || null,
      quantity: numOrNull(a.quantity),
      notes: a.notes || '',
      member_ids: a.memberIds || [],
      subtype: a.subtype || null,
      purchase_price: numOrNull(a.purchasePrice),
      surface_m2: numOrNull(a.surfaceM2),
      notary_fees: numOrNull(a.notaryFees),
      agency_fees: numOrNull(a.agencyFees),
      works_fees: numOrNull(a.worksFees),
      furniture_fees: numOrNull(a.furnitureFees),
      purchase_date: a.purchaseDate || null,
      construction_year: intOrNull(a.constructionYear),
      ownership_pct: numOrNull(a.ownershipPct) ?? 100,
      address: a.address || null,
      parent_asset_id: a.parentAssetId || null,
    };
  };
  // Liabilities
  const liaFromApi = (l) => ({
    id: l.id,
    type: l.type,
    name: l.name,
    initialCapital: l.initial_capital,
    remainingCapital: l.remaining_capital,
    monthlyPayment: l.monthly_payment,
    interestRate: l.interest_rate,
    endDate: l.end_date,
    currency: l.currency || 'EUR',
    notes: l.notes || '',
    memberIds: l.member_ids || [],
    downPayment: l.down_payment ?? null,
    insuranceRate: l.insurance_rate ?? null,
    applicationFees: l.application_fees ?? null,
    ownershipPct: l.ownership_pct ?? 100,
    durationMonths: l.duration_months ?? null,
    startDate: l.start_date || null,
    linkedAssetId: l.linked_asset_id || null,
  });
  const liaToApi = (l) => ({
    type: l.type,
    name: l.name,
    initial_capital: parseFloat(l.initialCapital) || 0,
    remaining_capital: parseFloat(l.remainingCapital) || 0,
    monthly_payment: parseFloat(l.monthlyPayment) || 0,
    interest_rate: parseFloat(l.interestRate) || 0,
    end_date: l.endDate || null,
    currency: l.currency || 'EUR',
    notes: l.notes || '',
    member_ids: l.memberIds || [],
    down_payment: l.downPayment !== '' && l.downPayment != null ? parseFloat(l.downPayment) : null,
    insurance_rate: l.insuranceRate !== '' && l.insuranceRate != null ? parseFloat(l.insuranceRate) : null,
    application_fees: l.applicationFees !== '' && l.applicationFees != null ? parseFloat(l.applicationFees) : null,
    ownership_pct: l.ownershipPct !== '' && l.ownershipPct != null ? parseFloat(l.ownershipPct) : 100,
    duration_months: l.durationMonths !== '' && l.durationMonths != null ? parseInt(l.durationMonths, 10) : null,
    start_date: l.startDate || null,
    linked_asset_id: l.linkedAssetId || null,
  });
  // Goals
  const goalFromApi = (g) => ({
    id: g.id,
    name: g.name,
    emoji: g.emoji || '🎯',
    target: g.target_amount,
    current: g.current_amount,
    deadline: g.deadline,
  });
  const goalToApi = (g) => ({
    name: g.name,
    emoji: g.emoji || '🎯',
    target_amount: parseFloat(g.target) || 0,
    current_amount: parseFloat(g.current) || 0,
    deadline: g.deadline || null,
  });
  // Categories from API have a different shape — flatten
  const categoryFromApi = (c) => ({
    id: c.slug, // we use slug as id throughout the frontend
    name: c.name,
    color: c.color,
    icon: c.icon,
    type: c.type,
    kind: c.kind,
    parent: c.parent_slug || null,
  });

  // Sync view + activeMember → URL hash, so refresh / back / forward / share work.
  // Edge case 2026-05-22 : skip la 1re écriture si l'URL boot SANS hash. Sinon
  // dès qu'on monte YotoriApp on pollue l'URL avec #/dashboard — visible
  // depuis la landing (user voit "/#/dashboard" et trouve ça pas pro).
  const hasInitialHashRef = useRef(typeof window !== 'undefined' && !!window.location.hash);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    // Edge case 2026-05-19 : Settings gère son propre format de hash
    // (#settings/<section>) pour permettre le deep-link vers la section
    // sélectionnée. On ne réécrit PAS le hash dans ce cas, sinon le refresh
    // perd la section et retombe sur 'profil' par défaut.
    if (view === 'settings' && window.location.hash.startsWith('#settings/')) {
      return;
    }
    // Skip si on n'avait pas de hash au boot ET qu'on est sur la vue défaut.
    // Évite #/dashboard polluant à l'arrivée. Le hash apparaîtra dès la 1re
    // navigation utilisateur (clic sidebar / back-forward).
    if (!hasInitialHashRef.current && view === 'dashboard' && (!activeMemberId || activeMemberId === 'all')) {
      return;
    }
    const params = activeMemberId && activeMemberId !== 'all' ? `?m=${activeMemberId}` : '';
    const next = `#/${view}${params}`;
    if (window.location.hash !== next) {
      window.history.replaceState(null, '', next);
      hasInitialHashRef.current = true; // dès qu'on écrit une fois, on continue à sync.
    }
  }, [view, activeMemberId]);

  // Reflect browser back/forward (hashchange) into React state.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHash = () => {
      const h = parseHash();
      setView(h.view);
      setActiveMemberId(h.memberId);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Drop a stale member id from the URL if the user is gone from the household
  // (avoids a "no data" silent state after a refresh on a deleted member).
  useEffect(() => {
    if (activeMemberId === 'all') return;
    if (members.length === 0) return; // not loaded yet
    if (!members.find(m => m.id === activeMemberId)) setActiveMemberId('all');
  }, [members, activeMemberId]);

  // Reload everything from the server (or from demoData.js in demo mode).
  const reloadAll = useCallback(async () => {
    if (demoMode) {
      const d = getDemoData();
      setMembers(d.members);
      setAccounts(d.accounts);
      setTransactions(d.transactions);
      setAssets(d.assets);
      setLiabilities(d.liabilities);
      setCategories(DEFAULT_CATEGORIES);
      setBudgets(d.budgets);
      setGoals(d.goals);
      setAchievements(d.achievements || []);
      setFixedCharges(d.fixedCharges || []);
      setWealthHistory(d.wealthHistory || []);
      setCustomRules(d.customRules);
      setBankConnections(d.bankConnections || []);
      // Cache pour BankConnectionsSection / SyncButton qui rappellent
      // api.banking.listConnections() avec leur propre state local.
      try { localStorage.setItem('yotori:demo_bank_connections_cache', JSON.stringify(d.bankConnections || [])); } catch {}
      if (d.currentUser) {
        setCurrentUser(d.currentUser);
        try { localStorage.setItem('w2:current_user', JSON.stringify(d.currentUser)); } catch {}
      }
      // Mois type seede depuis demoData (sinon Sankey Monthly vide).
      setRefMonthsByScope({ household: d.refMonth || { version: 1, updated_at: null, lines: [] } });
      dcaApi.list().then(setDcaPlans).catch(() => {});
      api.plannedEvents.list().then(setPlannedEvents).catch(() => {});
      return;
    }
    // Résilient : Promise.allSettled + application TRANCHE PAR TRANCHE. Un
    // endpoint qui échoue (ex. cold-start Railway 500) n'efface plus tout le
    // state — on garde l'existant pour cette tranche et on signale sans bloquer.
    try {
      const calls = {
        me: api.auth.me(),
        members: api.members.list(),
        accounts: api.accounts.list(),
        transactions: api.transactions.list(),
        assets: api.assets.list(),
        liabilities: api.liabilities.list(),
        categories: api.categories.list(),
        budgets: api.budgets.list(),
        goals: api.goals.list(),
        achievements: api.achievements.list(),
        rules: api.rules.list(),
        connections: api.banking.listConnections(),
        dca: dcaApi.list(),
        refMonth: api.refMonth.get(),
        plannedEvents: api.plannedEvents.list(),
        fixedCharges: api.fixedCharges.list(),
      };
      const keys = Object.keys(calls);
      const settled = await Promise.allSettled(Object.values(calls));
      const out = {};
      const failedKeys = [];
      keys.forEach((k, i) => {
        if (settled[i].status === 'fulfilled') out[k] = settled[i].value;
        else failedKeys.push(k);
      });
      const has = (k) => Object.prototype.hasOwnProperty.call(out, k);

      if (has('me') && out.me) {
        setCurrentUser(out.me);
        try { localStorage.setItem('w2:current_user', JSON.stringify(out.me)); } catch {}
      }
      if (has('members')) setMembers(out.members || []);
      // Onboardé = au moins un membre OU la moindre donnée déjà présente
      // (comptes/actifs/transactions/passifs). On ne montre JAMAIS l'onboarding
      // à un compte qui contient des données — même si le fetch `members` est
      // transitoirement vide. Cas vécu (panne Supabase 2026-06-26) : members
      // revenait vide → onboarding affiché à tort sur un compte rempli, et
      // ONBOARDED='0' se persistait. On ne persiste désormais QUE l'état
      // "onboardé" ('1'), jamais '0' sticky.
      const __anyData =
        (has('members') && (out.members || []).length > 0) ||
        (has('accounts') && (out.accounts || []).length > 0) ||
        (has('assets') && (out.assets || []).length > 0) ||
        (has('transactions') && (out.transactions || []).length > 0) ||
        (has('liabilities') && (out.liabilities || []).length > 0);
      if (__anyData) {
        setOnboarded(true);
        try { localStorage.setItem(STORAGE_KEYS.ONBOARDED, '1'); } catch {}
      } else if (has('members')) {
        // members chargé avec succès ET zéro donnée nulle part → vrai nouveau compte.
        setOnboarded(false);
      }
      if (has('accounts')) setAccounts((out.accounts || []).map(accountFromApi));
      if (has('transactions')) setTransactions((out.transactions || []).map(txFromApi));
      if (has('assets')) setAssets((out.assets || []).map(assetFromApi));
      if (has('liabilities')) setLiabilities((out.liabilities || []).map(liaFromApi));
      if (has('categories')) {
        const cats = (out.categories || []).map(categoryFromApi);
        setCategories(cats.length > 0 ? cats : DEFAULT_CATEGORIES);
      }
      if (has('budgets')) {
        const budDict = {};
        (out.budgets || []).forEach(b => { budDict[b.category_slug] = b.amount; });
        setBudgets(budDict);
      }
      if (has('goals')) setGoals((out.goals || []).map(goalFromApi));
      if (has('achievements')) setAchievements((out.achievements || []).map(a => a.achievement_slug));
      if (has('rules')) setCustomRules((out.rules || []).map(r => ({ pattern: r.pattern, categoryId: r.category_slug, source: r.source, _id: r.id })));
      if (has('connections')) setBankConnections(out.connections || []);
      if (has('dca')) setDcaPlans(out.dca || []);
      if (has('plannedEvents')) setPlannedEvents(out.plannedEvents || []);
      if (has('fixedCharges')) setFixedCharges(out.fixedCharges || []);
      if (has('refMonth')) setRefMonthsByScope({ household: out.refMonth || { version: 1, updated_at: null, lines: [] } });

      // Tranches "core" en échec → cold-start Railway (backend qui sort de
      // veille : les 1ers des 16 appels // partent sur un serveur froid et
      // timeout/500). Symptôme signalé par l'user : "données qui
      // disparaissent puis reviennent au refresh". Plutôt que laisser l'écran
      // vide + un warning, on RETENTE UNE fois ces tranches après un court
      // délai (le backend est chaud au 2e essai) → l'app se répare seule.
      const coreFailed = failedKeys.filter(k => ['members', 'accounts', 'transactions', 'assets', 'liabilities', 'categories'].includes(k));
      if (coreFailed.length > 0) {
        const CALL = {
          me: () => api.auth.me(),
          members: () => api.members.list(),
          accounts: () => api.accounts.list(),
          transactions: () => api.transactions.list(),
          assets: () => api.assets.list(),
          liabilities: () => api.liabilities.list(),
          categories: () => api.categories.list(),
        };
        const APPLY = {
          me: (v) => { if (v) { setCurrentUser(v); try { localStorage.setItem('w2:current_user', JSON.stringify(v)); } catch {} } },
          members: (v) => setMembers(v || []),
          accounts: (v) => setAccounts((v || []).map(accountFromApi)),
          transactions: (v) => setTransactions((v || []).map(txFromApi)),
          assets: (v) => setAssets((v || []).map(assetFromApi)),
          liabilities: (v) => setLiabilities((v || []).map(liaFromApi)),
          categories: (v) => { const c = (v || []).map(categoryFromApi); setCategories(c.length > 0 ? c : DEFAULT_CATEGORIES); },
        };
        const retryKeys = coreFailed.filter(k => CALL[k]);
        await new Promise((r) => setTimeout(r, 1400));
        const retried = await Promise.allSettled(retryKeys.map((k) => CALL[k]()));
        let stillFailed = 0;
        retried.forEach((res, i) => {
          if (res.status === 'fulfilled') APPLY[retryKeys[i]](res.value);
          else stillFailed++;
        });
        if (stillFailed > 0) {
          showToast("Certaines données n'ont pas pu être rechargées — réessaie ou synchronise.", 'warning');
        }
      }
    } catch (err) {
      showToast(t('toasts.loadError', { message: err.message }), 'error');
    }
  }, [demoMode]);

  // Callback déclenché par SyncButton après une sync GoCardless. Recharge
  // toutes les données pour propager les nouvelles tx dans le state, puis
  // ouvre la PostSyncReviewModal si au moins une tx a été importée.
  const handleAfterSync = useCallback(async (res) => {
    try {
      await reloadAll();
    } catch {/* tolérable — reload pas critique pour la modale */}
    const ids = (res && Array.isArray(res.new_tx_ids)) ? res.new_tx_ids : [];
    if (ids.length > 0) {
      setPostSyncReviewIds(ids);
    }
  }, [reloadAll]);

  // Load
  useEffect(() => {
    (async () => {
      // Load local UI prefs first (instant)
      const [ov, am] = await Promise.all([
        storage.get(STORAGE_KEYS.RECURRING_OVERRIDES, {}),
        storage.get(STORAGE_KEYS.ACTIVE_MEMBER, 'all'),
      ]);
      setRecurringOverrides(ov);
      // URL hash is the source of truth for activeMemberId (see parseHash).
      // Only fall back to storage when the hash didn't specify one, so a
      // bookmarked / refreshed per-member URL keeps winning over the prior
      // session preference. Demo mode also falls back to 'all' if no hash.
      if (initialHash.memberId === 'all') {
        setActiveMemberId(demoMode ? 'all' : am);
      }
      setColumnMappings(await storage.get(STORAGE_KEYS.MAPPINGS, {}));

      if (demoMode) {
        // Demo data is local — load synchronously then show.
        await reloadAll();
        setOnboarded(true);
        setLoading(false);
        setInitialSyncing(false);
        initialSyncDoneRef.current = true;
      } else {
        // Restore cache immediately (milliseconds — no network).
        let hasCache = false;
        try {
          const raw = localStorage.getItem(STORAGE_KEYS.DATA_CACHE);
          if (raw) {
            const c = JSON.parse(raw);
            if (c.members) setMembers(c.members);
            if (c.accounts) setAccounts(c.accounts);
            if (c.transactions) setTransactions(c.transactions);
            if (c.assets) setAssets(c.assets);
            if (c.liabilities) setLiabilities(c.liabilities);
            if (c.categories) setCategories(c.categories);
            if (c.budgets) setBudgets(c.budgets);
            if (c.goals) setGoals(c.goals);
            if (c.fixedCharges) setFixedCharges(c.fixedCharges);
            if (c.customRules) setCustomRules(c.customRules);
            hasCache = true;
          }
        } catch {}

        // Deux régimes selon la présence de cache :
        //  - CACHE présent (retour dans l'app) : on peint TOUT DE SUITE avec
        //    les données en cache, refresh silencieux en arrière-plan.
        //  - PAS de cache (nouveau login / navigation privée / hard-refresh) :
        //    on ATTEND le 1er reloadAll sur l'écran de préparation, puis on
        //    révèle l'app une fois tout chargé → l'user navigue "détente"
        //    ensuite, sans données qui popent. Depuis les optims DB (index +
        //    N+1) ce 1er chargement est court. FILET : au-delà de 12 s (backend
        //    très froid) on entre quand même — le banner initialSyncing prend
        //    le relais et le retry cold-start de reloadAll finit de peupler.
        if (hasCache) setLoading(false);
        let entered = hasCache;
        const enterApp = () => { entered = true; setLoading(false); };
        const coldGuard = hasCache ? null : setTimeout(() => { if (!entered) enterApp(); }, 12000);

        reloadAll().catch(() => {}).finally(() => {
          if (coldGuard) clearTimeout(coldGuard);
          if (!entered) enterApp();
          setInitialSyncing(false);
          initialSyncDoneRef.current = true;
        });
      }
      // NB : plus de setLoading(false) inconditionnel ici — un nouveau login
      // (sans cache) reste sur l'écran de préparation jusqu'à ce que reloadAll
      // finisse (ou le filet 12 s). La branche démo gère son propre setLoading.

      // Handle GoCardless callback: URL contains ?ref={requisition_reference}
      // after the bank consent. Legacy ?state=&code= still accepted in case
      // someone has an old half-completed redirect bookmarked.
      // Enable Banking renvoie ?code=…&state=… (ou ?error=…&state=… si
      // l'utilisateur annule chez sa banque) ; GoCardless renvoyait ?ref=….
      // Les deux formats sont acceptés, le backend décide.
      const urlParams = new URLSearchParams(window.location.search);
      const refParam = urlParams.get('ref') || urlParams.get('state');
      if (refParam) {
        setBankingPendingState({
          state: refParam,
          code: urlParams.get('code') || null,
          error: urlParams.get('error') || null,
          errorDescription: urlParams.get('error_description') || null,
        });
        // Clean up URL without reload
        window.history.replaceState({}, '', window.location.pathname);
      }
    })();
  }, [reloadAll]);

  // persist is used only for client-side UI prefs (theme, active member, recurring overrides, mappings)
  const persist = useCallback(async (key, value) => { await storage.set(key, value); }, []);

  // Reconnexion proactive — au démarrage, on regarde si un consentement bancaire
  // DSP2 expire bientôt (ou a expiré) et, si oui, on propose la reconnexion en
  // un clic. Une seule fois par jour (dismiss mémorisé) pour ne pas harceler.
  // Ignoré en mode démo : le bouton reconnecter y est inopérant.
  useEffect(() => {
    if (demoMode || loading || onboarded !== true) return;
    let cancelled = false;
    (async () => {
      try {
        const today = new Date().toISOString().slice(0, 10);
        if (localStorage.getItem('yotori:reconnect_dismissed') === today) return;
        const conns = await api.banking.listConnections();
        const needing = connectionsNeedingReconnect(conns);
        if (!cancelled && needing.length > 0) setReconnectPrompt(needing);
      } catch { /* pas de connexion bancaire / offline → on ignore */ }
    })();
    return () => { cancelled = true; };
  }, [demoMode, loading, onboarded]);

  const dismissReconnectPrompt = useCallback(() => {
    try { localStorage.setItem('yotori:reconnect_dismissed', new Date().toISOString().slice(0, 10)); } catch {}
    setReconnectPrompt(null);
  }, []);

  useEffect(() => { if (!loading) persist(STORAGE_KEYS.ACTIVE_MEMBER, activeMemberId); }, [activeMemberId, loading, persist]);

  // Toast helper
  // File de toasts : chaque toast a son id + son propre timer, donc des
  // messages rapprochés (sync, catégorisation IA en lot…) ne se mangent plus.
  const showToast = (message, type = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type }].slice(-4)); // cap à 4 visibles
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 4000);
  };


  // ===== Visibility filtering =====
  //   - Onglet Famille (activeMemberId='all') → uniquement les comptes joints
  //     (marqués `is_joint`). Si aucun compte n'est encore marqué joint, on
  //     retombe sur "tous les comptes" pour ne pas casser l'expérience
  //     avant qu'un compte n'ait été tagué.
  //   - Onglet adulte → comptes où l'adulte est listé ET qui ne sont PAS
  //     joints (= ses comptes perso). Les comptes joints restent en Famille.
  const visibleAccountIds = useMemo(() => {
    if (activeMemberId === 'all') {
      const joints = accounts.filter(isJointAccount);
      const pool = joints.length > 0 ? joints : accounts;
      return new Set(pool.map(a => a.id));
    }
    return new Set(
      accounts
        .filter(a => !isJointAccount(a) && (a.memberIds || []).includes(activeMemberId))
        .map(a => a.id)
    );
  }, [accounts, activeMemberId]);

  const visibleAccounts = useMemo(() => accounts.filter(a => visibleAccountIds.has(a.id)), [accounts, visibleAccountIds]);
  const visibleTransactions = useMemo(() => transactions.filter(t => visibleAccountIds.has(t.accountId)), [transactions, visibleAccountIds]);
  // Live-pricing pass: when an asset has a ticker + quantity AND we have a
  // quote for it, override its currentValue with quantity × livePrice.
  // We also surface livePrice / changePct / liveCurrency on the asset object
  // so views can render the "Live" badge and daily change badge.
  const livePricedAssets = useMemo(() => assets.map(a => {
    const t = (a.ticker || '').trim().toUpperCase();
    const qty = parseFloat(a.quantity);
    if (!t || !qty || !liveQuotes || !liveQuotes[t]) return a;
    const q = liveQuotes[t];
    return {
      ...a,
      currentValue: q.price * qty,
      currency: q.currency || a.currency || 'EUR',
      _livePrice: q.price,
      _liveChangePct: q.changePct,
      _liveAt: q.fetchedAt,
    };
  }), [assets, liveQuotes]);

  // `visibleAssetsAll` garde les positions filles (parentAssetId set) — utile
  // au PDF qui détaille les lignes d'un PEA/CTO. `visibleAssets` (la liste
  // utilisée PARTOUT ailleurs) EXCLUT les filles : leur valeur est déjà portée
  // par le compte parent, donc les recompter gonflait TOUS les totaux dérivés
  // dans les vues (bug PEA : +32 k€ sur Wealth/Dashboard/Bilan).
  const visibleAssetsAll = useMemo(() => activeMemberId === 'all' ? livePricedAssets : livePricedAssets.filter(a => (a.memberIds || []).includes(activeMemberId)), [livePricedAssets, activeMemberId]);
  const visibleAssets = useMemo(() => visibleAssetsAll.filter(a => !a.parentAssetId), [visibleAssetsAll]);
  const visibleLiabilities = useMemo(() => activeMemberId === 'all' ? liabilities : liabilities.filter(l => (l.memberIds || []).includes(activeMemberId)), [liabilities, activeMemberId]);

  const memberShare = useCallback((item) => {
    if (!item.memberIds || item.memberIds.length === 0) return 1;
    if (activeMemberId === 'all') return 1;
    if (!item.memberIds.includes(activeMemberId)) return 0;
    return 1 / item.memberIds.length;
  }, [activeMemberId]);

  // liabilityShare — version SPECIFIQUE aux emprunts (user feedback 2026-05-21).
  // Difference avec memberShare : on ne divise PAS un emprunt entre co-emprunteurs
  // car une dette est une obligation conjointe et solidaire (chaque emprunteur
  // doit le total). Cas concrets :
  //   - Pret etudiant memberIds=[toi]            -> 1 (full, OK)
  //   - Credit auto memberIds=[toi, conjoint]    -> 1 (full, AVANT 0.5)
  //   - Credit auto du conjoint memberIds=[conj] -> 0 (filtre out, OK)
  //   - Vue 'Famille' (activeMemberId === 'all') -> 1 (tout affiche)
  // Bref : binary 1/0 selon que l'user est concerne ou non, jamais de fraction.
  const liabilityShare = useCallback((item) => {
    if (!item.memberIds || item.memberIds.length === 0) return 1;
    if (activeMemberId === 'all') return 1;
    if (!item.memberIds.includes(activeMemberId)) return 0;
    return 1;
  }, [activeMemberId]);

  // ===== Computed values =====
  const accountBalances = useMemo(() => {
    const balances = {};
    if (demoMode) {
      accounts.forEach(a => { balances[a.id] = a.currentBalance ?? (a.initialBalance || 0); });
      return balances;
    }
    // Fix 2026-05-19 (retour user "solde Revolut faux") : pour les comptes
    // synchronises via GoCardless, on utilise EN PRIORITE le `currentBalance`
    // renvoye par le backend (qui vaut last_known_balance officiel banque
    // depuis le commit 3cedc26). Avant, on recalculait initial + Î£tx, ce qui
    // donnait un solde lisse sur la periode au lieu du solde courant — typique
    // sur Revolut ou les transactions pending ne remontent pas via DSP2.
    //
    // Pour les comptes manuels / CSV (last_known_balance == null), on retombe
    // sur le calcul classique car ces comptes n'ont pas de balance officiel.
    accounts.forEach(a => {
      const hasOfficial = a.last_known_balance !== null && a.last_known_balance !== undefined;
      if (hasOfficial) {
        balances[a.id] = a.currentBalance ?? a.last_known_balance ?? 0;
      } else {
        balances[a.id] = a.initialBalance || 0;
      }
    });
    // Pour les comptes SANS solde officiel, on ajoute les tx. Pour les comptes
    // AVEC solde officiel, le solde est deja correct — ne pas re-ajouter les
    // tx (sinon double comptage).
    const hasOfficial = new Set(
      accounts.filter(a => a.last_known_balance !== null && a.last_known_balance !== undefined).map(a => a.id)
    );
    transactions.forEach(t => {
      if (hasOfficial.has(t.accountId)) return;
      balances[t.accountId] = (balances[t.accountId] || 0) + t.amount;
    });
    return balances;
  }, [accounts, transactions, demoMode]);

  // ---- Duplicate detection (Account vs Asset legacy duplicates) ----
  const [duplicatePairs, setDuplicatePairs] = useState([]);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [duplicatesDismissed, setDuplicatesDismissed] = useState(false);

  const allWealthItems = useWealthItems({ accounts, assets, liabilities, accountBalances });

  useEffect(() => {
    if (duplicatesDismissed) return;
    // 2026-05-21 : avant on exigeait accounts.length ET assets.length pour
    // declencher la detection (pensait que detectDuplicates ne matchait que
    // Account ↔ Asset). Maintenant detectDuplicates couvre AUSSI les
    // doublons Account ↔ Account (manuel + sync GoCardless) — on doit donc
    // declencher des qu'il y a au moins 2 accounts. Cas user (frere) :
    // connecte sa banque manuellement puis via GoCardless -> 2 lignes
    // visibles, pas detectees avant.
    if (accounts.length < 2 && assets.length === 0) return;
    const pairs = detectDuplicates(allWealthItems);
    setDuplicatePairs(pairs);
  }, [allWealthItems, accounts.length, assets.length, duplicatesDismissed]);

  // Périmètre PATRIMOINE ≠ périmètre BUDGET. Le budget « Famille » ne lit
  // que le compte joint (les dépenses communes) ; le patrimoine de la
  // famille, lui, comprend TOUS ses comptes. Un membre possède les comptes
  // dont il est titulaire, joint compris au prorata (memberShare).
  // Avant (2026-11-30) : l'Accueil en vue Famille affichait 5 180 € de
  // liquidités (le joint seul) contre 23 790 € sur Patrimoine.
  const wealthAccounts = useMemo(
    () => (activeMemberId === 'all'
      ? accounts
      : accounts.filter(a => (a.memberIds || []).includes(activeMemberId))),
    [accounts, activeMemberId]
  );
  const liquidWealth = useMemo(
    () => wealthAccounts
      .filter(a => accountIncludeInNetWorth(a.role))
      .reduce((sum, a) => sum + (accountBalances[a.id] || 0) * memberShare(a), 0),
    [wealthAccounts, accountBalances, memberShare]
  );
  // Fix bug double-comptage PEA : les positions filles (parentAssetId set)
  // sont deja incluses dans la valorisation du parent (cf useWealthItems).
  // Sans ce filtre, un PEA de 32 500 € avec 6 positions filles ~32 400 €
  // gonflait le patrimoine de 32 k €.
  const assetsValue = useMemo(() => visibleAssets.filter(a => !a.parentAssetId).reduce((sum, a) => sum + (parseFloat(a.currentValue) || 0) * memberShare(a), 0), [visibleAssets, memberShare]);
  const liabilitiesValue = useMemo(() => visibleLiabilities.reduce((sum, l) => sum + (parseFloat(l.remainingCapital) || 0) * liabilityShare(l), 0), [visibleLiabilities, liabilityShare]);
  const netWorth = liquidWealth + assetsValue - liabilitiesValue;

  // Patrimoine financier : exclut immobilier (valeur du bien) + emprunts immo
  // (mortgage). C'est le patrimoine 'liquide' que l'user peut effectivement
  // utiliser, sans l'équity bloquée dans la pierre.
  const realEstateValue = useMemo(
    () => visibleAssets.filter(a => a.type === 'real_estate').reduce((s, a) => s + (parseFloat(a.currentValue) || 0) * memberShare(a), 0),
    [visibleAssets, memberShare]
  );
  const mortgageDebt = useMemo(
    // Un emprunt est solidaire (chaque co-emprunteur doit le total) → liabilityShare
    // (binaire 1/0), pas memberShare (1/N). Aligne sur Dashboard.realEstateNet.
    () => visibleLiabilities.filter(l => l.type === 'mortgage').reduce((s, l) => s + (parseFloat(l.remainingCapital) || 0) * liabilityShare(l), 0),
    [visibleLiabilities, liabilityShare]
  );
  const financialWealth = liquidWealth + (assetsValue - realEstateValue) - (liabilitiesValue - mortgageDebt);

  // ---- Wealth snapshots (patrimoine history) ----
  const [wealthHistory, setWealthHistory] = useState([]);
  const lastSnapshotKeyRef = useRef(null);

  // Load snapshot history once on mount.
  useEffect(() => {
    let cancelled = false;
    api.wealthSnapshots.list().then((rows) => {
      if (!cancelled && Array.isArray(rows)) setWealthHistory(rows);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Auto-upsert the current month's snapshot whenever the net-worth math
  // resolves to a meaningful value. Gated by a ref so we don't spam the
  // backend on every re-render — we only re-post if the month or the
  // computed totals changed materially.
  useEffect(() => {
    // L'historique est celui du FOYER (une ligne par mois) : ne l'écrire que
    // depuis la vue Famille. Avant, ouvrir la vue d'un membre écrasait le
    // point du mois avec le seul patrimoine de ce membre.
    if (activeMemberId !== 'all') return;
    if (!Number.isFinite(netWorth)) return;
    if (liquidWealth === 0 && assetsValue === 0 && liabilitiesValue === 0) return;
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    // Compute the breakdown fields needed by the brut / net / financier toggle.
    const realEstateValue = visibleAssets
      .filter(a => a.type === 'real_estate')
      .reduce((s, a) => s + (parseFloat(a.currentValue) || 0) * memberShare(a), 0);
    const financialAssetsValue = liquidWealth + (assetsValue - realEstateValue);
    const mortgageDebt = visibleLiabilities
      .filter(l => l.type === 'mortgage')
      .reduce((s, l) => s + (parseFloat(l.remainingCapital) || 0) * liabilityShare(l), 0);
    const otherDebt = liabilitiesValue - mortgageDebt;
    // Round to 1 € so micro-fluctuations don't trigger noisy POSTs.
    const key = `${month}|${Math.round(netWorth)}|${Math.round(liquidWealth)}|${Math.round(assetsValue)}|${Math.round(liabilitiesValue)}|${Math.round(realEstateValue)}|${Math.round(mortgageDebt)}`;
    if (lastSnapshotKeyRef.current === key) return;
    lastSnapshotKeyRef.current = key;
    const handle = setTimeout(() => {
      api.wealthSnapshots.upsert({
        month,
        net_worth: Number(netWorth.toFixed(2)),
        liquid_wealth: Number(liquidWealth.toFixed(2)),
        assets_value: Number(assetsValue.toFixed(2)),
        liabilities_value: Number(liabilitiesValue.toFixed(2)),
        real_estate_value: Number(realEstateValue.toFixed(2)),
        financial_assets_value: Number(financialAssetsValue.toFixed(2)),
        mortgage_debt: Number(mortgageDebt.toFixed(2)),
        other_debt: Number(otherDebt.toFixed(2)),
      }).then((row) => {
        setWealthHistory((prev) => {
          const others = prev.filter((s) => s.month !== row.month);
          return [...others, row].sort((a, b) => a.month.localeCompare(b.month));
        });
      }).catch(() => {});
    }, 1500); // debounce — wait for any settling re-renders before posting
    return () => clearTimeout(handle);
  }, [netWorth, liquidWealth, assetsValue, liabilitiesValue, visibleAssets, visibleLiabilities, memberShare, liabilityShare, activeMemberId]);

  const recurringData = useMemo(() => detectRecurring(visibleTransactions, recurringOverrides), [visibleTransactions, recurringOverrides]);
  const recurringIds = recurringData.recurringIds;
  const recurringGroups = recurringData.recurringGroups;

  // Identify pair-matched transfers between the user's own accounts so we
  // can exclude them from cashflow aggregates. Recomputes whenever the
  // visible transaction set changes.
  // Effective set = auto-detected âˆª {override:true} âˆ’ {override:false}.
  // Override is the source of truth so the user can always correct a bad
  // auto-classification. Pairs come from auto-detection only — manual
  // overrides don't reconstruct a counterpart.
  const { transferIds, transferPairs } = useMemo(() => {
    const auto = detectInternalTransfers(visibleTransactions, { accounts });
    const ids = new Set();
    visibleTransactions.forEach(t => {
      if (t.isTransferOverride === true) ids.add(t.id);
      else if (t.isTransferOverride === false) { /* explicitly NOT a transfer */ }
      else if (auto.has(t.id)) ids.add(t.id);
    });
    // Filter out pairs whose either leg has been overridden to "not a transfer"
    const overriddenOff = new Set(visibleTransactions.filter(t => t.isTransferOverride === false).map(t => t.id));
    const pairs = (auto.pairs || []).filter(p => !overriddenOff.has(p.outTxId) && !overriddenOff.has(p.inTxId));
    return { transferIds: ids, transferPairs: pairs };
  }, [visibleTransactions, accounts]);

  // Transparisation (look-through) : chaque virement interne est suivi
  // jusqu'aux dépenses qu'il finance sur le compte destinataire (CA → Revolut
  // → La Redoute). Calculée sur TOUT le foyer, pas sur le périmètre affiché :
  // dans la vue Famille, un virement du compte joint vers un Revolut perso
  // reste ainsi explicable et ventilable par catégorie.
  const householdTransfers = useMemo(() => {
    const auto = detectInternalTransfers(transactions, { accounts });
    const off = new Set(transactions.filter(t => t.isTransferOverride === false).map(t => t.id));
    const ids = new Set();
    transactions.forEach(t => {
      if (t.isTransferOverride === true) ids.add(t.id);
      else if (!off.has(t.id) && auto.has(t.id)) ids.add(t.id);
    });
    const pairs = (auto.pairs || []).filter(p => !off.has(p.outTxId) && !off.has(p.inTxId));
    return { ids, pairs };
  }, [transactions, accounts]);
  const lookThrough = useMemo(
    () => buildLookThrough({ transactions, accounts, pairs: householdTransfers.pairs }),
    [transactions, accounts, householdTransfers]
  );

  // Étapes de configuration — source unique partagée par l'Accueil (« À faire
  // maintenant ») et Réglages → Vue d'ensemble. Calculées sur tout le foyer.
  const setupSteps = useMemo(
    () => buildSetupSteps({ currentUser, members, accounts, bankConnections, transactions }),
    [currentUser, members, accounts, bankConnections, transactions],
  );

  // Contributions PERSO → COMPTE COMMUN (option "compte commun intelligent") :
  // les DÉBITS de TON perso qui alimentent un compte joint. Ils comptent comme
  // une dépense de ton perso, décalée au mois suivant (comme le salaire).
  // Détection GLOBALE (toutes les transactions) car dans le scope perso la jambe
  // entrante (le joint) n'est pas visible → la détection scopée ne l'apparie pas.
  // NB : le côté "les entrées d'un compte joint ne sont pas un revenu" est géré
  // séparément par le flag isJoint dans monthlyEvolution — ça couvre AUSSI la
  // contribution du conjoint dont le compte source n'est pas dans l'app.
  const jointContribIds = useMemo(() => {
    if (!incomeShiftSettings.shiftJointContrib) return new Set();
    const jointAccIds = new Set(accounts.filter(isJointAccount).map(a => a.id));
    if (jointAccIds.size === 0) return new Set();
    const txById = new Map(transactions.map(t => [t.id, t]));
    const auto = detectInternalTransfers(transactions, { requireLabelHint: true, accounts });
    const contrib = new Set();
    for (const p of (auto.pairs || [])) {
      const inTx = txById.get(p.inTxId);
      const outTx = txById.get(p.outTxId);
      // Entrée sur un compte joint, sortie d'un compte NON joint (le perso).
      if (inTx && jointAccIds.has(inTx.accountId) && outTx && !jointAccIds.has(outTx.accountId)) {
        contrib.add(p.outTxId);
      }
    }
    return contrib;
  }, [transactions, accounts, incomeShiftSettings.shiftJointContrib]);

  // Auto-application des regles de virement (Phase C). Les regles sont
  // persistees backend (table categorisation_rules, rule_type='transfer').
  // Walk les tx apres chaque change : si une tx match ET n'a pas encore
  // d'override, on applique le tag transfer-dest + override=true.
  const transferRulesRef = useRef([]);
  const rulesAppliedRef = useRef(new Set());
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await api.rules.list();
        if (cancelled) return;
        transferRulesRef.current = (Array.isArray(list) ? list : [])
          .filter(r => r.rule_type === 'transfer' && r.transfer_dest_account_id)
          .map(r => ({ id: r.id, pattern: r.pattern, transferDestAccountId: r.transfer_dest_account_id }));
      } catch { /* tolere : pas connecte, demo, etc. */ }
    })();
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    const rules = transferRulesRef.current;
    if (!rules || rules.length === 0) return;
    const toApply = [];
    for (const tx of visibleTransactions) {
      if (rulesAppliedRef.current.has(tx.id)) continue;
      if (tx.isTransferOverride !== null && tx.isTransferOverride !== undefined) continue;
      const existingDest = (tx.tags || []).find(t => typeof t === 'string' && t.startsWith('transfer-dest:'));
      if (existingDest) continue;
      const match = matchTransferRule(tx, rules);
      if (match) toApply.push({ tx, destAccountId: match.destAccountId });
    }
    if (toApply.length === 0) return;
    toApply.forEach(({ tx }) => rulesAppliedRef.current.add(tx.id));
    (async () => {
      for (const { tx, destAccountId } of toApply) {
        const currentTags = (tx.tags || []).filter(t => !(typeof t === 'string' && t.startsWith('transfer-dest:')));
        currentTags.push(buildTransferDestTag(destAccountId));
        try {
          await api.transactions.update(tx.id, { is_transfer_override: true, tags: currentTags });
          setTransactions(prev => prev.map(t => t.id === tx.id ? { ...t, isTransferOverride: true, tags: currentTags } : t));
        } catch { /* tolerated */ }
      }
    })();
  }, [visibleTransactions]);

  const monthlyEvolution = useMemo(() => {
    const monthly = {};
    const sortedTx = [...visibleTransactions].sort((a, b) => a.date.localeCompare(b.date));
    const months = new Set();
    // Bug fix 2026-05-21 : avant on n'agregait que les monthKey civils. Si un
    // salaire date du 28 avril est shifte vers mai par incomeShiftSettings,
    // le mois "mai" du monthlyEvolution n'existait pas tant qu'il n'y avait
    // aucune tx en date civile de mai. Maintenant on enregistre aussi les
    // effectiveMonth pour garantir l'existence du bucket cible.
    sortedTx.forEach(t => {
      months.add(monthKey(t.date));
      months.add(effectiveMonth(t, incomeShiftSettings, categories));
      // Le bucket cible d'un virement compte-commun décalé doit exister aussi.
      if (incomeShiftSettings.shiftJointContrib && jointContribIds.has(t.id)) {
        months.add(shiftMonthForDate(t.date, incomeShiftSettings.pivotDay ?? 25));
      }
    });
    const sortedMonths = Array.from(months).sort();
    // Fix 2026-05-19 : avant on partait de initialBalance puis on ajoutait
    // chronologiquement -> le balance final divergeait du solde courant
    // affiche sur le Dashboard (last_known_balance officiel banque). Le
    // chart d'evolution n'aboutissait pas au vrai chiffre courant.
    //
    // Maintenant : on part du solde CURRENT (= accountBalances qui pioche
    // last_known_balance pour comptes synces, fallback initial+sumtx sinon)
    // et on remonte dans le temps en soustrayant le net mensuel. Garantit
    // que balance(mois le plus recent) === netWorth Dashboard.
    const currentTotalNW = visibleAccounts
      .filter(a => accountIncludeInNetWorth(a.role))
      .reduce((sum, a) => sum + (accountBalances[a.id] || 0) * memberShare(a), 0);
    sortedMonths.forEach(m => { monthly[m] = { month: m, income: 0, funding: 0, resources: 0, expenses: 0, net: 0, balance: 0, fixed: 0, variable: 0, savings: 0 }; });
    sortedTx.forEach(t => {
      const mCivil = monthKey(t.date);
      const acc = accounts.find(a => a.id === t.accountId);
      const share = acc ? memberShare(acc) : 1;
      const sharedAmount = t.amount * share;
      const cat = categories.find(c => c.id === t.categoryId);
      const role = acc?.role || 'principal';
      const isTransfer = transferIds.has(t.id);
      const flow = classifyCashflowTransaction({
        transaction: { ...t, sharedAmount },
        account: acc,
        category: cat,
        accounts,
        isTransfer,
        isJointContribution: incomeShiftSettings.shiftJointContrib && jointContribIds.has(t.id),
        isHouseholdScope: activeMemberId === 'all',
        settings: incomeShiftSettings,
      });
      const bucket = monthly[flow.month] || monthly[mCivil];

      if (flow.kind === FLOW_KINDS.INCOME) {
        bucket.income += flow.amount;
      } else if (flow.kind === FLOW_KINDS.FUNDING) {
        bucket.funding += flow.amount;
      } else if (flow.kind === FLOW_KINDS.SAVING) {
        bucket.savings += flow.amount;
      } else if (flow.kind === FLOW_KINDS.EXPENSE) {
        // Un remboursement porte un montant négatif et réduit donc aussi le
        // fixe/variable au lieu d'être transformé en revenu.
        bucket.expenses += flow.amount;
        if (recurringIds.has(t.id)) bucket.fixed += flow.amount;
        else bucket.variable += flow.amount;
      }
      // Running balance still tracks every transaction on a NW-eligible
      // account on its CIVIL month, so the net worth chart stays correct
      // (cash flow d'avril impacte le solde fin avril, pas fin mai).
      if (accountIncludeInNetWorth(role)) monthly[mCivil].net += sharedAmount;
    });
    // Marche a rebours depuis le mois le plus recent en partant du solde
    // courant officiel. balance(mois n) = solde a la fin du mois n.
    // balance(mois n - 1) = balance(mois n) - net(mois n).
    let cursor = currentTotalNW;
    for (let i = sortedMonths.length - 1; i >= 0; i--) {
      const m = sortedMonths[i];
      monthly[m].resources = monthly[m].income + monthly[m].funding;
      monthly[m].balance = cursor;
      cursor -= monthly[m].net;
    }
    return Object.values(monthly);
  }, [visibleTransactions, visibleAccounts, accounts, categories, recurringIds, memberShare, transferIds, jointContribIds, accountBalances, incomeShiftSettings, activeMemberId]);

  const currentMonth = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  const thisMonthStats = useMemo(() => monthlyEvolution.find(x => x.month === currentMonth) || { income: 0, funding: 0, resources: 0, expenses: 0, net: 0, fixed: 0, variable: 0, savings: 0 }, [monthlyEvolution, currentMonth]);

  // Dépenses par catégorie et par mois — SOURCE UNIQUE pour l'analyse par
  // catégorie : alertes de budget, enveloppes (Budget) et historique 12 mois.
  // Même lecture que les totaux (financeEngine) + transparisation des
  // virements. { [catId]: { [month]: { amount, txs: [{ id, amount }] } } }
  const categoryMonthly = useMemo(() => {
    const byCat = {};
    visibleTransactions.forEach(t => {
      const acc = accounts.find(a => a.id === t.accountId);
      const cat = categories.find(c => c.id === t.categoryId);
      const share = acc ? memberShare(acc) : 1;
      const flow = classifyCashflowTransaction({
        transaction: { ...t, sharedAmount: t.amount * share },
        account: acc,
        category: cat,
        accounts,
        isTransfer: transferIds.has(t.id),
        isJointContribution: jointContribIds.has(t.id),
        isHouseholdScope: activeMemberId === 'all',
        settings: incomeShiftSettings,
      });
      if (flow.kind !== FLOW_KINDS.EXPENSE) return;
      const m = flow.month;
      const add = (catId, amount) => {
        if (!byCat[catId]) byCat[catId] = {};
        if (!byCat[catId][m]) byCat[catId][m] = { amount: 0, txs: [] };
        byCat[catId][m].amount += amount;
        byCat[catId][m].txs.push({ id: t.id, amount });
      };
      if (jointContribIds.has(t.id)) { add('joint-contribution', flow.amount); return; }
      // Virement compté comme dépense dans ce périmètre (le compte
      // destinataire n'y figure pas) : on le ventile selon ce qu'il a
      // réellement financé. Le reliquat non dépensé garde la catégorie
      // d'origine. Pas de ventilation vers un compte joint (alimenté par
      // plusieurs personnes : attribution trop arbitraire).
      const lt = lookThrough.byTransfer.get(t.id);
      const ltDest = lt ? accounts.find(a => a.id === lt.toAccountId) : null;
      if (lt && lt.spent > 0 && lt.amount > 0 && !isJointAccount(ltDest)) {
        const ratio = flow.amount / lt.amount;
        let allocated = 0;
        for (const part of lookThroughCategorySplit(lt)) {
          const share = part.amount * ratio;
          allocated += share;
          add(part.categoryId, share);
        }
        if (flow.amount - allocated > 0.005) add(t.categoryId || 'uncategorized', flow.amount - allocated);
        return;
      }
      add(t.categoryId || 'uncategorized', flow.amount);
    });
    return byCat;
  }, [visibleTransactions, categories, accounts, memberShare, transferIds, jointContribIds, activeMemberId, incomeShiftSettings, lookThrough]);

  // Category breakdown for current month, with previous 3-month avg
  // (dérivé de categoryMonthly : mêmes chiffres partout).
  const categoryAnalysis = useMemo(() => {
    const result = {};
    const lastMonths = monthlyEvolution.slice(-4, -1).map(m => m.month);
    categories.filter(c => c.type === 'expense').forEach(cat => {
      result[cat.id] = { current: 0, history: {}, avg3m: 0 };
      lastMonths.forEach(m => { result[cat.id].history[m] = 0; });
    });
    for (const [catId, months] of Object.entries(categoryMonthly)) {
      if (!result[catId]) result[catId] = { current: 0, history: {}, avg3m: 0 };
      result[catId].current += months[currentMonth]?.amount || 0;
      for (const m of lastMonths) {
        if (months[m]) result[catId].history[m] = (result[catId].history[m] || 0) + months[m].amount;
      }
    }
    Object.values(result).forEach(v => {
      v.current = Math.max(0, v.current);
      const histVals = Object.values(v.history);
      v.avg3m = histVals.length > 0 ? histVals.reduce((s, x) => s + Math.max(0, x), 0) / histVals.length : 0;
    });
    return result;
  }, [categoryMonthly, categories, currentMonth, monthlyEvolution]);

  // Number of budget categories the user has overspent this month — drives
  // the red dot on the "Budgets" nav button so the user notices without
  // having to open the page.
  const budgetsOverCount = useMemo(() => {
    let count = 0;
    for (const [catId, budget] of Object.entries(budgets)) {
      if (budget > 0 && (categoryAnalysis[catId]?.current || 0) > budget) count += 1;
    }
    return count;
  }, [budgets, categoryAnalysis]);

  // Anomaly detection: categories that doubled vs avg
  const anomalies = useMemo(() => {
    return Object.entries(categoryAnalysis)
      .filter(([catId, data]) => data.avg3m > 30 && data.current > data.avg3m * 1.5)
      .map(([catId, data]) => {
        const cat = categories.find(c => c.id === catId);
        return {
          categoryId: catId,
          name: cat?.name,
          icon: cat?.icon,
          color: cat?.color,
          current: data.current,
          avg: data.avg3m,
          ratio: data.current / data.avg3m,
        };
      })
      .sort((a, b) => b.ratio - a.ratio);
  }, [categoryAnalysis, categories]);

  // Cashflow projection: based on day of month + recurring + avg
  const cashflowProjection = useMemo(() => {
    const today = new Date();
    const isCurrentMonth = currentMonth === `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    if (!isCurrentMonth) return null;
    const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    const dayNum = today.getDate();
    const elapsed = dayNum / daysInMonth;
    const projected = { income: (thisMonthStats.resources ?? thisMonthStats.income) / Math.max(elapsed, 0.05), expenses: thisMonthStats.expenses / Math.max(elapsed, 0.05) };
    return {
      daysLeft: daysInMonth - dayNum,
      elapsed: Math.round(elapsed * 100),
      projectedIncome: projected.income,
      projectedExpenses: projected.expenses,
      projectedNet: projected.income - projected.expenses,
    };
  }, [thisMonthStats, currentMonth]);

  // Snapshot pour le Coach IA (chiffres déterministes, cf buildInsightsSnapshot).
  const insightsSnapshot = useMemo(() => buildInsightsSnapshot({
    transactions: visibleTransactions,
    categories,
    currentMonth,
    netWorth,
    liquidWealth,
    // Ressources = revenus + financement (versements reçus par le compte
    // commun). Avant, la vue Famille disait « aucun revenu ce mois-ci »
    // alors que Budget affichait 3 400 € de financement.
    monthIncome: thisMonthStats.resources ?? thisMonthStats.income,
    monthExpenses: thisMonthStats.expenses,
    monthSavings: thisMonthStats.savings,
    currency: baseCurrency || 'EUR',
    categoryMonthly,
  }), [visibleTransactions, categories, currentMonth, netWorth, liquidWealth, thisMonthStats, baseCurrency, categoryMonthly]);

  // ============================================================================
  // ACTIONS — all hit the API
  // ============================================================================
  const completeOnboarding = async (data, target) => {
    // Robuste : on ne doit JAMAIS rester bloqué sur l'onboarding. Chaque étape
    // est best-effort et, quoi qu'il arrive, on entre dans l'app (finally).
    // `target` = vue où atterrir juste après (le « moment wow » : import/wealth).
    let createdOk = true;
    try {
      // 1) Membres — on garde la correspondance id local → id serveur pour
      // pouvoir assigner le compte (les memberIds du payload sont locaux).
      const localToServerMemberId = {};
      for (const m of data.members) {
        try {
          const created = await api.members.create({ name: m.name, role: m.role, color: m.color });
          if (created?.id && m.id) localToServerMemberId[m.id] = created.id;
        } catch (e) {
          createdOk = false;
          console.warn('[onboarding] member create failed', e);
        }
      }
      // 2) Premier compte (optionnel) — best-effort, ne bloque jamais l'entrée.
      if (data.account && data.account.name) {
        try {
          const serverMemberIds = (data.account.memberIds || [])
            .map(id => localToServerMemberId[id])
            .filter(Boolean);
          await api.accounts.create(accountToApi({ ...data.account, memberIds: serverMemberIds }));
        } catch (e) {
          console.warn('[onboarding] account create failed', e);
        }
      }
      try {
        await reloadAll();
      } catch (e) {
        console.warn('[onboarding] reloadAll failed', e);
      }
    } finally {
      setOnboarded(true); // toujours entrer dans l'app
      // Atterrissage sur l'action choisie (le « moment wow ») plutôt qu'un
      // dashboard vide. Vues valides : 'import', 'wealth', sinon dashboard.
      if (target === 'import') { setImportStep('upload'); setView('import'); }
      else if (target === 'wealth') setView('wealth');
    }
    showToast(
      createdOk ? t('toasts.householdSet') : "Bienvenue ! Certaines données se chargeront à la prochaine synchro.",
      createdOk ? 'success' : 'info'
    );
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setImportFile(file);

    let parsed;
    if (file.name.toLowerCase().endsWith('.xlsx') || file.name.toLowerCase().endsWith('.xls')) {
      // Parse Excel file with SheetJS
      const XLSX = await import('xlsx');
      const arrayBuffer = await file.arrayBuffer();
      const workbook = XLSX.read(arrayBuffer, { type: 'array', cellDates: true });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      // Convert to array of arrays (raw), preserving header row
      const raw = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      if (raw.length < 2) {
        showToast('Le fichier Excel semble vide ou sans données', 'error');
        return;
      }
      const headers = raw[0].map(h => String(h).trim());
      // SheetJS lit les dates en UTC (serial Excel → Date UTC minuit), donc
      // getUTCFullYear/Month/Date évite le décalage d'un jour selon le fuseau.
      const cellToString = (v) => {
        if (v === undefined || v === null) return '';
        if (v instanceof Date) {
          if (Number.isNaN(v.getTime())) return '';
          const y = v.getUTCFullYear();
          const m = String(v.getUTCMonth() + 1).padStart(2, '0');
          const d = String(v.getUTCDate()).padStart(2, '0');
          return `${y}-${m}-${d}`;
        }
        return String(v);
      };
      const rows = raw.slice(1).map(row =>
        Object.fromEntries(headers.map((h, i) => [h, cellToString(row[i])]))
      );
      parsed = { headers, rows, delimiter: 'xlsx' };
    } else {
      const text = await file.text();
      parsed = parseCSV(text);
    }

    setParsedData(parsed);
    const detected = detectBankProfile(parsed.headers);
    setDetectedBank(detected);
    if (detected && detected.profile.mapping) {
      setCurrentMapping(detected.profile.mapping);
      setImportAccount(prev => ({ ...prev, bank: detected.profile.name }));
    } else {
      setCurrentMapping(autoDetectMapping(parsed.headers));
    }
    setImportStep('mapping');
  };

  const proceedToAccountStep = () => {
    if (!currentMapping.date || (!currentMapping.amount && (!currentMapping.debit || !currentMapping.credit))) {
      showToast(t('toasts.mapColumns'), 'warning');
      return;
    }
    setImportStep('account');
  };

  const proceedToPreview = async () => {
    if (!importAccount.name) { showToast(t('toasts.nameAccount'), 'warning'); return; }
    if (!importAccount.memberIds || importAccount.memberIds.length === 0) { showToast(t('toasts.assignAccount'), 'warning'); return; }
    let accountId;
    const existing = accounts.find(a => a.name === importAccount.name && a.bank === importAccount.bank);
    accountId = existing ? existing.id : generateId();
    const options = detectedBank ? (detectedBank.profile.options || {}) : {};
    const txs = applyMapping(parsedData.rows, currentMapping, accountId, options);

    // Refonte moteur unique (2026-07-03) : la catégorisation de la preview
    // vient du SERVEUR (/categorize = moteur canonique payees + règles
    // apprises + ~120 builtin, puis IA batch pour le reste). La preview
    // affiche donc EXACTEMENT ce que l'import va produire. La regex locale
    // ne sert plus que de fallback si le serveur est injoignable.
    setImportStep('preview');
    setImportPreview(txs.map(x => ({ ...x }))); // affichage immédiat pendant la résolution
    setAiCategorizing(true);
    try {
      const res = await api.categorizeAI.categorize(
        txs.filter(t => t.label).map(t => ({ label: t.label, amount: t.amount }))
      );
      txs.forEach(t => {
        const slug = res.results?.[t.label];
        const source = res.sources?.[t.label];
        if (slug && slug !== 'uncategorized') {
          t.categoryId = slug;
          t.catSource = source;
          // Seuls les résultats IA doivent voyager en category_slug à
          // l'import — le moteur re-résout le reste côté serveur (et y
          // rattache payee + source proprement).
          t.aiCategorized = source === 'llm';
        } else {
          t.categoryId = 'uncategorized';
        }
      });
      const aiCount = txs.filter(t => t.aiCategorized).length;
      if (res.ai_used && aiCount > 0) {
        showToast(t('toasts.aiCategorized', { count: aiCount }), 'success');
      }
    } catch {
      // Serveur injoignable — fallback regex locale (dégradé mais fonctionnel).
      txs.forEach(tx => { tx.categoryId = categorize(tx, customRules); });
    }
    // Replace with cloned objects so React re-renders with the new categories
    setImportPreview(txs.map(x => ({ ...x })));
    setAiCategorizing(false);
  };

  const confirmImport = async () => {
    if (importing || aiCategorizing) return;
    setImporting(true);
    try {
      let accountId;
      const existing = accounts.find(a => a.name === importAccount.name && a.bank === importAccount.bank);
      if (existing) {
        accountId = existing.id;
      } else {
        // Create new account
        const created = await api.accounts.create(accountToApi({
          name: importAccount.name,
          bank: importAccount.bank,
          type: importAccount.type,
          initialBalance: importAccount.initialBalance,
          memberIds: importAccount.memberIds,
        }));
        accountId = created.id;
      }
      // Save bank mapping locally for next imports
      if (importAccount.bank) {
        const newMappings = { ...columnMappings, [importAccount.bank]: currentMapping };
        setColumnMappings(newMappings);
        await persist(STORAGE_KEYS.MAPPINGS, newMappings);
      }
      // Bulk import transactions via API (server handles dedup).
      // category_slug ne voyage QUE pour les catégories IA (non reproductibles
      // serveur) et les choix manuels : le moteur canonique re-résout tout le
      // reste à l'insertion (payees créés, cat_source fiable, règles apprises
      // du foyer appliquées) — la preview et l'import donnent le même résultat.
      const txsForApi = importPreview.map(tx => ({
        ...txToApi(tx),
        account_id: accountId, // override to ensure correct account
        category_slug: (tx.aiCategorized || tx.isManualCategory) && tx.categoryId && tx.categoryId !== 'uncategorized'
          ? tx.categoryId
          : null,
      }));
      const result = await api.transactions.bulkImport(accountId, txsForApi);
      showToast(result.skipped_duplicates > 0 ? t('toasts.importedTxDup', { count: result.inserted, dup: result.skipped_duplicates }) : t('toasts.importedTx', { count: result.inserted }), 'success');
      // Reload from server to get fresh state
      await reloadAll();
      setImportFile(null); setImportStep('upload'); setParsedData(null);
      setCurrentMapping({}); setImportPreview([]); setImportAccount({ name: '', bank: '', memberIds: [], type: 'checking', initialBalance: 0 });
      setView('dashboard');
    } catch (err) {
      showToast(t('toasts.importError', { message: err.message }), 'error');
    } finally {
      setImporting(false);
    }
  };

  const cancelImport = () => {
    setImportFile(null); setImportStep('upload'); setParsedData(null);
    setCurrentMapping({}); setImportPreview([]); setDetectedBank(null);
  };

  // State for the rule-creation modal (set after a manual category change).
  const [ruleModal, setRuleModal] = useState(null); // { txId, categoryId, suggested, categoryName }
  const [showAiPromptModal, setShowAiPromptModal] = useState(false);

  // Apply a batch of categorizations from the AI prompt response.
  const applyAiCategorizations = async (updates) => {
    // updates: [{ txId, slug }, ...]
    await Promise.allSettled(updates.map(u =>
      api.transactions.update(u.txId, { category_slug: u.slug })
    ));
    setTransactions(prev => prev.map(tx => {
      const u = updates.find(x => x.txId === tx.id);
      return u ? { ...tx, categoryId: u.slug } : tx;
    }));
    showToast(`${updates.length} transaction${updates.length > 1 ? 's' : ''} catégorisée${updates.length > 1 ? 's' : ''} via IA externe.`, 'success');
  };

  // One-click server-side AI categorization (Haiku, quota-capped via ai_budget).
  // Replaces the legacy manual copy-paste prompt flow now that we run on a
  // server key. Operates on the currently visible uncategorized transactions.
  const [aiCatRunning, setAiCatRunning] = useState(false);
  const [aiCatSummary, setAiCatSummary] = useState(null);
  const categorizeViaServerAI = async () => {
    if (aiCatRunning) return;
    const candidates = visibleTransactions.filter(tx =>
      (!tx.categoryId || tx.categoryId === 'uncategorized') &&
      !transferIds.has(tx.id) &&
      (tx.label || '').trim().length > 0
    );
    if (candidates.length === 0) {
      showToast('Aucune transaction à catégoriser.', 'info');
      return;
    }
    setAiCatRunning(true);
    setAiCatSummary({
      status: 'running', phase: 'Reconnaissance des marchands',
      phaseIndex: 1, phaseCount: 2, progress: 0,
      total: candidates.length, phaseTotal: candidates.length, phaseProcessed: 0,
      categorized: 0, remaining: candidates.length,
    });
    try {
      let categorized = 0;
      let unresolved = [...candidates];
      let diagnostic = null;

      const runPass = async (input, { deep, batchSize, phase, phaseIndex }) => {
        const stillUnresolved = [];
        let phaseProcessed = 0;
        const batchCount = Math.ceil(input.length / batchSize);
        setAiCatSummary(s => ({
          ...s, phase, phaseIndex, phaseCount: 2,
          phaseTotal: input.length, phaseProcessed: 0,
          currentBatch: batchCount > 0 ? 1 : 0, batchCount,
        }));
        for (let offset = 0; offset < input.length; offset += batchSize) {
          const batch = input.slice(offset, offset + batchSize);
          const currentBatch = Math.floor(offset / batchSize) + 1;
          setAiCatSummary(s => ({ ...s, currentBatch, batchCount }));
          const res = await api.categorizeAI.categorize(
            batch.map(t => {
              const amount = Number(t.amount);
              return { label: t.label, amount: Number.isFinite(amount) ? amount : 0 };
            }),
            { deep },
          );
          diagnostic = diagnostic || res?.ai_error || null;
          const updates = [];
          batch.forEach(t => {
            const slug = res?.results?.[t.label];
            if (slug && slug !== 'uncategorized') {
              updates.push({ transaction_id: t.id, category_slug: slug });
            } else {
              stillUnresolved.push(t);
            }
          });
          if (updates.length > 0) {
            await api.categorizeAI.apply(updates);
            const byId = new Map(updates.map(u => [u.transaction_id, u.category_slug]));
            setTransactions(prev => prev.map(tx => byId.has(tx.id)
              ? { ...tx, categoryId: byId.get(tx.id), catSource: 'llm', aiCategorized: true }
              : tx));
            categorized += updates.length;
          }
          phaseProcessed += batch.length;
          const phaseRatio = Math.min(1, phaseProcessed / Math.max(1, input.length));
          const progress = phaseIndex === 1
            ? phaseRatio * 70
            : 70 + phaseRatio * 30;
          setAiCatSummary(s => ({
            ...s, phaseProcessed: Math.min(phaseProcessed, input.length), progress,
            categorized,
            remaining: Math.max(candidates.length - categorized, 0),
          }));
          // Un problème fournisseur ne sera pas résolu en répétant plusieurs
          // lots : on conserve le reste pour la file de vérification.
          if (res?.ai_error) {
            stillUnresolved.push(...input.slice(offset + batchSize));
            break;
          }
        }
        return stillUnresolved;
      };

      // Passe rapide par lots suffisamment grands pour rester sous ~30 s.
      unresolved = await runPass(unresolved, {
        deep: false, batchSize: 32, phase: 'Reconnaissance des marchands', phaseIndex: 1,
      });

      // Seconde passe « enquête » uniquement sur les résistantes : lots plus
      // petits et prompt spécialisé, sans recherche web ni donnée ajoutée.
      if (unresolved.length > 0 && !diagnostic) {
        unresolved = await runPass(unresolved, {
          deep: true, batchSize: 16, phase: 'Analyse approfondie des libellés ambigus', phaseIndex: 2,
        });
      }

      const remaining = unresolved.length;
      setAiCatSummary({
        status: 'done', phase: remaining > 0 ? 'À vérifier' : 'Terminé',
        phaseIndex: 2, phaseCount: 2, progress: 100,
        total: candidates.length, phaseTotal: remaining, phaseProcessed: remaining,
        categorized, remaining, diagnostic,
      });
      if (categorized > 0) {
        showToast(
          `${categorized} transaction${categorized > 1 ? 's' : ''} classée${categorized > 1 ? 's' : ''}. ${remaining > 0 ? `${remaining} reste${remaining > 1 ? 'nt' : ''} à vérifier.` : 'Tout est classé.'}`,
          'success',
        );
      } else {
        const detail = diagnostic ? ` (${diagnostic})` : '';
        showToast(`Aucune catégorie fiable trouvée${detail}. Les opérations restent dans « À vérifier ».`, 'warning');
      }
    } catch (err) {
      console.error('[categorizeViaServerAI] échec:', err);
      const detail = err?.message ? ` ${err.message}` : '';
      setAiCatSummary(s => ({ ...s, status: 'error', phase: 'Analyse interrompue', diagnostic: err?.message || null }));
      showToast(`Échec de la catégorisation IA.${detail}`, 'error');
    } finally {
      setAiCatRunning(false);
    }
  };

  const updateTransactionCategory = async (txId, categoryId) => {
    // 'transfer' is not a real category — it triggers the transfer-override flag instead.
    if (categoryId === 'transfer') { setTransferOverride(txId, true); return; }
    const tx = transactions.find(x => x.id === txId);
    const prevCategoryId = tx?.categoryId;
    // Optimistic update — UI reflects the change instantly, even if Railway is cold-starting
    setTransactions(prev => prev.map(x => x.id === txId ? { ...x, categoryId, isManualCategory: true, reviewStatus: 'reviewed' } : x));
    let resp;
    try {
      resp = await api.transactions.update(txId, { category_slug: categoryId, is_manual_category: true, review_status: 'reviewed' });
      // Si le backend a créé/mis à jour une règle apprise (Category Learning
      // a passé le seuil de 2 observations), on propose à l'user d'appliquer
      // la règle aux transactions historiques du même marchand.
      if (resp?.learned_rule) {
        setLearningOffer({
          ruleId: resp.learned_rule.rule_id,
          payeeName: resp.learned_rule.payee_name,
          categoryName: resp.learned_rule.category_name,
          matchableCount: resp.learned_rule.matchable_count || 0,
          updated: resp.learned_rule.updated,
        });
      }
    } catch (err) {
      // Roll back the optimistic update on failure
      setTransactions(prev => prev.map(x => x.id === txId ? { ...x, categoryId: prevCategoryId, isManualCategory: tx?.isManualCategory } : x));
      showToast(t('toasts.genericError', { message: err.message }), 'error');
      return;
    }
    if (resp?.learned_rule || !tx) return;
    // « Une décision par marchand » : au lieu d'une boîte de confirmation
    // système puis d'un éditeur de règle, un bandeau non bloquant propose
    // d'appliquer le choix aux autres opérations du marchand ET aux
    // prochaines (règle créée en un clic).
    const name = merchantName(tx);
    const pattern = merchantRulePattern(name);
    if (!pattern) return;
    const ruleExists = customRules.some(r =>
      String(r.pattern || '').toLowerCase() === pattern.toLowerCase() && r.categoryId === categoryId
    );
    const siblings = findMerchantSiblings(tx, transactions, { targetCategoryId: categoryId, transferIds });
    if (ruleExists && siblings.length === 0) return;
    const cat = categories.find(c => c.id === categoryId);
    setMerchantOffer({
      txId,
      categoryId,
      categoryName: cat?.name || categoryId,
      name,
      pattern,
      ruleExists,
      siblingIds: siblings.map(s => s.id),
    });
  };

  // Applique une décision à tout un marchand : opérations passées (hors
  // choix manuels) + règle pour les prochaines. Utilisé par le bandeau après
  // une correction ET par le tri groupé (« Classer » sur un groupe).
  const applyMerchantCategory = async ({ categoryId, pattern, ruleExists = false, siblingIds = [], name }) => {
    if (!categoryId || categoryId === 'transfer') return;
    const ids = new Set(siblingIds);
    const before = transactions.filter(x => ids.has(x.id));
    setTransactions(prev => prev.map(x => ids.has(x.id)
      ? { ...x, categoryId, catSource: 'user_rule', reviewStatus: 'reviewed' }
      : x));
    try {
      if (pattern && !ruleExists) {
        const newRule = await api.rules.create({ pattern, category_slug: categoryId, source: 'learned' });
        setCustomRules(prev => [...prev, { pattern, categoryId, source: 'learned', _id: newRule.id }]);
        // Le backend reclasse aussi les opérations qui matchent le motif sans
        // avoir été repérées côté navigateur (autres membres, historique).
        if (newRule?.id) await api.transactions.applyRuleRetroactively(newRule.id);
      } else if (siblingIds.length) {
        await Promise.allSettled(siblingIds.map(id => api.transactions.update(id, { category_slug: categoryId })));
      }
      if (siblingIds.length) await api.transactions.markReviewed(siblingIds).catch(() => {});
      const cat = categories.find(c => c.id === categoryId);
      const n = siblingIds.length;
      showToast(n > 0
        ? `${name || 'Marchand'} → ${cat?.name || categoryId} : ${n} autre${n > 1 ? 's' : ''} opération${n > 1 ? 's' : ''} reclassée${n > 1 ? 's' : ''}, les prochaines suivront.`
        : `Les prochaines opérations ${name || ''} iront en ${cat?.name || categoryId}.`, 'success');
      reloadAll().catch(() => {});
    } catch (err) {
      const byId = new Map(before.map(x => [x.id, x]));
      setTransactions(prev => prev.map(x => byId.get(x.id) || x));
      showToast(t('toasts.genericError', { message: err.message }), 'error');
    }
  };

  // Tri groupé : classe d'un coup toutes les opérations d'un marchand
  // (choix explicite → manuel + validé) puis applique la règle au reste.
  const categorizeMerchantGroup = async ({ ids, categoryId, name }) => {
    if (!ids?.length || !categoryId) return;
    if (categoryId === 'transfer') {
      await Promise.allSettled(ids.map(id => setTransferOverride(id, true)));
      return;
    }
    const idSet = new Set(ids);
    setTransactions(prev => prev.map(x => idSet.has(x.id)
      ? { ...x, categoryId, isManualCategory: true, reviewStatus: 'reviewed' }
      : x));
    const results = await Promise.allSettled(ids.map(id =>
      api.transactions.update(id, { category_slug: categoryId, is_manual_category: true, review_status: 'reviewed' })));
    if (results.every(r => r.status === 'rejected')) {
      showToast(t('toasts.genericError', { message: results[0].reason?.message || 'échec' }), 'error');
      reloadAll().catch(() => {});
      return;
    }
    const pattern = merchantRulePattern(name);
    const ruleExists = !!pattern && customRules.some(r =>
      String(r.pattern || '').toLowerCase() === pattern.toLowerCase() && r.categoryId === categoryId);
    await applyMerchantCategory({ categoryId, pattern, ruleExists, siblingIds: [], name });
  };

  const markTransactionsReviewed = async (ids) => {
    const validIds = (ids || []).filter(Boolean);
    if (!validIds.length) return;
    await api.transactions.markReviewed(validIds);
    const idSet = new Set(validIds);
    setTransactions(prev => prev.map(tx => idSet.has(tx.id) ? { ...tx, reviewStatus: 'reviewed' } : tx));
    showToast(`${validIds.length} transaction${validIds.length > 1 ? 's' : ''} validée${validIds.length > 1 ? 's' : ''}.`, 'success');
  };

  // Confirm callback from CreateRuleModal — actually creates the rule and
  // applies it retroactively to non-manually-categorized matching txs.
  // chosen = { keyword, categoryId } where categoryId is the target slug
  // (sub-category if user picked one, else the top-level).
  const applyRule = async (chosen) => {
    if (!ruleModal) return;
    const { txId } = ruleModal;
    const keyword = (chosen?.keyword || '').trim();
    const mode = chosen?.mode || 'category';
    const targetSlug = chosen?.categoryId;
    if (!keyword) { setRuleModal(null); return; }
    if (mode === 'category' && !targetSlug) { setRuleModal(null); return; }
    const pattern = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(pattern, 'i');

    // â”€â”€â”€ Mode 'transfer' : persiste une CategorisationRule(rule_type='transfer')
    // + flag les tx existantes matching pour UX immédiate. Le moteur backend
    // (engine.py couche user_rule) flag automatiquement les futurs imports
    // ET les sync GoCardless via la même règle persistée.
    if (mode === 'transfer') {
      const matches = transactions.filter(x => regex.test(x.label || ''));
      try {
        // 1) Persiste la règle pour les futurs imports
        const newRule = await api.rules.create({
          pattern, category_slug: 'uncategorized', source: 'learned',
          created_by: 'user', rule_type: 'transfer', priority: 100,
        });
        setCustomRules(prev => [...prev, { pattern, categoryId: 'uncategorized', source: 'learned', _id: newRule.id, rule_type: 'transfer' }]);
        // 2) Flag les tx existantes (instant feedback)
        if (matches.length > 0) {
          await Promise.allSettled(matches.map(x => setTransferOverride(x.id, true)));
        }
        showToast(
          matches.length > 0
            ? `Règle « ${keyword} » créée — ${matches.length} transaction${matches.length > 1 ? 's' : ''} marquée${matches.length > 1 ? 's' : ''} comme virement, futurs imports auto-flag.`
            : `Règle « ${keyword} » créée — les futurs imports seront marqués comme virement interne.`,
          'success'
        );
      } catch (err) {
        showToast(t('toasts.genericError', { message: err.message }), 'error');
      } finally {
        setRuleModal(null);
      }
      return;
    }

    // â”€â”€â”€ Mode 'category' (comportement historique)
    const targetCat = categories.find(c => c.id === targetSlug);
    const targetName = targetCat?.name || targetSlug;
    const toUpdate = transactions.filter(x =>
      x.id !== txId &&
      !x.isManualCategory &&
      x.categoryId !== targetSlug &&
      regex.test(x.label || '')
    );
    try {
      const newRule = await api.rules.create({ pattern, category_slug: targetSlug, source: 'learned' });
      setCustomRules(prev => [...prev, { pattern, categoryId: targetSlug, source: 'learned', _id: newRule.id }]);
      if (ruleModal.categoryId !== targetSlug) {
        try { await api.transactions.update(txId, { category_slug: targetSlug, is_manual_category: true }); } catch { /* tolerated */ }
        setTransactions(prev => prev.map(x => x.id === txId ? { ...x, categoryId: targetSlug, isManualCategory: true } : x));
      }
      if (toUpdate.length > 0) {
        await Promise.allSettled(toUpdate.map(x =>
          api.transactions.update(x.id, { category_slug: targetSlug })
        ));
        setTransactions(prev => prev.map(x =>
          toUpdate.some(u => u.id === x.id) ? { ...x, categoryId: targetSlug } : x
        ));
        showToast(`Règle « ${keyword} » → ${targetName} appliquée à ${toUpdate.length + 1} transaction${toUpdate.length + 1 > 1 ? 's' : ''}.`, 'success');
      } else {
        showToast(`Règle « ${keyword} » créée.`, 'success');
      }
    } catch (err) {
      showToast(t('toasts.genericError', { message: err.message }), 'error');
    } finally {
      setRuleModal(null);
    }
  };

  // Live count of matching txs for the rule modal preview.
  // targetSlug=null means "transfer mode" → count any tx matching the keyword
  // (no exclusion by category) since we'll flag them all as internal transfer.
  const countRuleMatches = (keyword, targetSlug) => {
    if (!keyword || keyword.length < 2 || !ruleModal) return 0;
    try {
      const pattern = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(pattern, 'i');
      if (targetSlug === null) {
        return transactions.filter(x => regex.test(x.label || '')).length;
      }
      const slug = targetSlug || ruleModal.categoryId;
      return transactions.filter(x =>
        x.id !== ruleModal.txId &&
        !x.isManualCategory &&
        x.categoryId !== slug &&
        regex.test(x.label || '')
      ).length;
    } catch { return 0; }
  };

  // Re-applique categorize() aux transactions actuellement non catégorisées.
  // Utile après un import où l'IA n'a pas tourné (pas de clé) ou après avoir
  // étoffé les règles. Ne touche pas aux transactions déjà catégorisées
  // manuellement ou automatiquement à un slug différent d'uncategorized.
  const recategorizeUncategorized = async () => {
    const candidates = transactions.filter(tx => !tx.categoryId || tx.categoryId === 'uncategorized');
    if (candidates.length === 0) {
      showToast('Aucune transaction non catégorisée.', 'info');
      return;
    }
    const updates = [];
    for (const tx of candidates) {
      const newCat = categorize(tx, customRules);
      if (newCat && newCat !== 'uncategorized' && newCat !== tx.categoryId) {
        updates.push({ id: tx.id, categoryId: newCat });
      }
    }
    if (updates.length === 0) {
      showToast('Aucune correspondance trouvée — étoffez vos règles ou catégorisez manuellement quelques transactions.', 'info');
      return;
    }
    const results = await Promise.allSettled(
      updates.map(u => api.transactions.update(u.id, { category_slug: u.categoryId }))
    );
    const ok = results.filter(r => r.status === 'fulfilled').length;
    setTransactions(prev => prev.map(tx => {
      const u = updates.find(uu => uu.id === tx.id);
      return u && results[updates.indexOf(u)].status === 'fulfilled'
        ? { ...tx, categoryId: u.categoryId }
        : tx;
    }));
    showToast(`${ok} transactions re-catégorisées sur ${candidates.length} candidates.`, 'success');
  };

  // Re-run the v2 engine's transfer-detection layer on existing transactions.
  // Backend filters to is_transfer_override IS NULL (no manual user decision)
  // and flags those whose label matches a xfer.* rule. Manual overrides
  // (true OR false) are never touched.
  //
  // Use case: tx imported before 2026-05-16 (when engine v2 shipped) that
  // never traversed the engine and still pollute period totals — typically
  // AMEX PRELEVEMENT AUTOMATIQUE arriving as +X via GoCardless and counted
  // as fake "income".
  const [transferRecatResult, setTransferRecatResult] = useState(null);
  const recategorizeTransfers = async () => {
    try {
      const res = await api.transactions.recategorizeTransfers();
      const flagged = res?.flagged ?? 0;
      if (flagged > 0) {
        // Reload tx so the frontend Set transferIds includes the new flags
        // and the Total période panel updates.
        await reloadAll();
      }
      // Toujours afficher la modale — même si flagged=0, l'utilisateur veut
      // savoir que le clic a fait quelque chose. C'est le retour visuel
      // attendu (vs un toast qui peut passer inaperçu).
      setTransferRecatResult({
        scanned: res?.scanned ?? 0,
        flagged,
        details: res?.details ?? [],
      });
    } catch (e) {
      showToast(e.message || 'Erreur lors de la détection des virements internes.', 'error');
    }
  };

  const toggleRecurring = async (txId, isFixed) => {
    // Stored locally as UI override (the backend has its own column but we keep this client-side for speed)
    const newOverrides = { ...recurringOverrides, [txId]: isFixed };
    setRecurringOverrides(newOverrides);
    await persist(STORAGE_KEYS.RECURRING_OVERRIDES, newOverrides);
    // Also persist to backend
    try { await api.transactions.update(txId, { is_recurring_override: isFixed }); } catch {}
  };

  // Override the auto-detected internal-transfer flag for a single tx.
  // Tri-state: true = force-transfer, false = force-not-transfer, null =
  // defer to auto-detection. Persisted to the backend via PUT /transactions.
  const setTransferOverride = async (txId, value) => {
    const tx = transactions.find(x => x.id === txId);
    const prev = tx?.isTransferOverride ?? null;
    setTransactions(ts => ts.map(t => t.id === txId ? { ...t, isTransferOverride: value } : t));
    try { await api.transactions.update(txId, { is_transfer_override: value }); }
    catch (err) {
      setTransactions(ts => ts.map(t => t.id === txId ? { ...t, isTransferOverride: prev } : t));
      showToast(t('toasts.genericError', { message: err.message }), 'error');
    }
  };

  // Update transverse tags on a transaction. tags is the full new array.
  const updateTransactionTags = async (txId, tags) => {
    setTransactions(prev => prev.map(t => t.id === txId ? { ...t, tags } : t));
    try { await api.transactions.update(txId, { tags }); }
    catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const deleteTransaction = async (txId) => {
    if (!confirm(t('confirms.deleteTransaction'))) return;
    try {
      await api.transactions.delete(txId);
      setTransactions(prev => prev.filter(t => t.id !== txId));
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  // Cree une transaction manuelle (utilise pour les tx miroir de virements
  // internes vers un compte non synchro). Renvoie la tx creee (ou null si erreur).
  const createTransaction = async ({ accountId, amount, date, label, isTransferOverride = false, tags = [], categorySlug = undefined, isManualCategory = false }) => {
    try {
      const payload = {
        account_id: accountId,
        amount: amount,
        date,
        label,
        is_transfer_override: isTransferOverride,
        tags,
        // Saisie manuelle : catégorie optionnelle (suggestion acceptée ou
        // choix explicite — dans ce cas is_manual_category verrouille la
        // catégorie face au learning / aux règles).
        ...(categorySlug ? { category_slug: categorySlug, is_manual_category: isManualCategory } : {}),
      };
      const created = await api.transactions.create(payload);
      // Le backend renvoie le shape API ; on push direct dans state (best effort).
      setTransactions(prev => [...prev, {
        id: created.id,
        accountId: created.account_id || accountId,
        amount: created.amount ?? amount,
        date: created.date || date,
        label: created.label || label,
        categoryId: created.category_slug || categorySlug || null,
        isTransferOverride: created.is_transfer_override ?? isTransferOverride,
        tags: created.tags || tags,
      }]);
      return created;
    } catch (err) {
      showToast(t('toasts.genericError', { message: err.message }), 'error');
      return null;
    }
  };

  const createAccount = async (fields) => {
    try {
      const created = await api.accounts.create(accountToApi(fields));
      setAccounts(prev => [...prev, accountFromApi(created)]);
      showToast(t('toasts.accountAdded'), 'success');
      setShowAddAccount(false);
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  // Serialize writes per account. Owner chips can be clicked in quick
  // succession (remove Alice, add Éric); two concurrent PUTs used to race and
  // the slower, older response could overwrite the final choice.
  const accountUpdateQueuesRef = useRef(new Map());
  const accountUpdateVersionsRef = useRef(new Map());
  const updateAccount = async (accId, patch) => {
    const version = (accountUpdateVersionsRef.current.get(accId) || 0) + 1;
    accountUpdateVersionsRef.current.set(accId, version);
    // Optimistic update : applique immédiatement le patch côté UI pour que
    // le toggle réponde tout de suite. Si l'API rejette ou renvoie un état
    // différent (ex : Railway en cours de déploiement avant migration),
    // on réconcilie avec la réponse.
    const localPatch = { ...patch };
    if ('initialBalance' in localPatch) localPatch.initialBalance = parseFloat(localPatch.initialBalance) || 0;
    // Snapshot de l'état AVANT patch (capturé dans l'updater pour éviter toute
    // valeur périmée) → sert au rollback si l'enregistrement échoue.
    let prevAccount = null;
    setAccounts(prev => {
      prevAccount = prev.find(a => a.id === accId) || null;
      return prev.map(a => a.id === accId ? { ...a, ...localPatch } : a);
    });

    const fieldMap = { initialBalance: 'initial_balance', memberIds: 'member_ids', isJoint: 'is_joint' };
    const apiPatch = {};
    for (const [k, v] of Object.entries(patch)) {
      apiPatch[fieldMap[k] || k] = k === 'initialBalance' ? (parseFloat(v) || 0) : v;
    }
    const previousWrite = accountUpdateQueuesRef.current.get(accId) || Promise.resolve();
    const write = previousWrite.catch(() => {}).then(async () => {
      // Retry sur échec transitoire : le PUT est idempotent. Les erreurs de
      // validation de titulaire ne sont pas retentées inutilement.
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await new Promise(r => setTimeout(r, 1500 * attempt));
        try {
          const updated = await api.accounts.update(accId, apiPatch);
          const mapped = accountFromApi(updated);
          const safeMapped = Object.fromEntries(
            Object.entries(mapped).filter(([, v]) => v !== undefined)
          );
          // An older response must never repaint over a newer optimistic edit.
          if (accountUpdateVersionsRef.current.get(accId) === version) {
            setAccounts(prev => prev.map(a => a.id === accId ? { ...a, ...safeMapped } : a));
          }
          return true;
        } catch (err) {
          lastErr = err;
          if (/titulaire|n.existent plus|actualisez/i.test(err?.message || '')) break;
        }
      }

      // Roll back only when this is still the newest requested state. Rolling
      // back an older failed write would erase a newer owner selection.
      if (accountUpdateVersionsRef.current.get(accId) === version) {
        if (prevAccount) setAccounts(prev => prev.map(a => a.id === accId ? prevAccount : a));
        showToast(lastErr?.message || 'Modification non enregistrée. Réessaie dans un instant.', 'error');
      }
      if (lastErr) console.warn('[updateAccount] échec après tentative(s):', lastErr);
      return false;
    });

    accountUpdateQueuesRef.current.set(accId, write);
    try {
      return await write;
    } finally {
      if (accountUpdateQueuesRef.current.get(accId) === write) {
        accountUpdateQueuesRef.current.delete(accId);
      }
    }
  };

  const deleteAccount = async (accId) => {
    if (!confirm(t('confirms.deleteAccount'))) return;
    try {
      await api.accounts.delete(accId);
      setAccounts(prev => prev.filter(a => a.id !== accId));
      setTransactions(prev => prev.filter(t => t.accountId !== accId));
    } catch (err) {
      // Compte fantôme : présent en state mais introuvable en DB (ex : DB
      // reset, autre session, dédup raté). On nettoie quand même le state
      // local et on resynchronise pour ne pas bloquer l'utilisateur.
      const msg = String(err?.message || '');
      if (/non trouv|not found|404/i.test(msg)) {
        setAccounts(prev => prev.filter(a => a.id !== accId));
        setTransactions(prev => prev.filter(t => t.accountId !== accId));
        try { await reloadAll(); } catch {}
        showToast(t('toasts.accountCleaned', { defaultValue: 'Compte fantôme retiré' }), 'success');
      } else {
        showToast(t('toasts.genericError', { message: err.message }), 'error');
      }
    }
  };

  const mergeAccounts = async (targetId, sourceId) => {
    try {
      const updated = await api.accounts.merge(targetId, sourceId);
      const mapped = accountFromApi(updated);
      setAccounts(prev => prev.filter(a => a.id !== sourceId).map(a => a.id === targetId ? mapped : a));
      await reloadAll();
      showToast('Comptes fusionnés avec succès', 'success');
    } catch (err) {
      showToast(t('toasts.genericError', { message: err.message }), 'error');
    }
  };

  const unlockAchievement = async (slug) => {
    try {
      await api.achievements.unlock(slug);
      setAchievements(prev => prev.includes(slug) ? prev : [...prev, slug]);
    } catch {}
  };

  // ===== Banking / GoCardless =====
  // Sync NON-BLOQUANTE des opérations après la connexion. GoCardless prépare
  // les transactions en asynchrone côté banque (compte DISCOVERED → PROCESSING
  // → READY) : le tout premier sync tombe très souvent sur « en cours » et
  // ramène 0 opération. Plutôt que d'afficher un faux « Banque connectée » vide
  // (bug user 2026-07-10), on relâche l'écran et on ré-essaie en arrière-plan,
  // espacé, jusqu'à ce que les opérations redescendent. Délais volontairement
  // larges pour respecter le quota GoCardless (~4 appels/jour/compte sur les
  // données) — le backend saute les comptes pas prêts sans brûler ce quota.
  const runBackgroundBankSync = useCallback(async (connectionId) => {
    // Front-load : on retente PLUS TÔT et plus souvent au début pour que les
    // opérations apparaissent vite dès que la banque a fini de les préparer.
    // Sûr côté quota : un compte pas encore prêt ne coûte qu'un GET de statut
    // (hors quota données) ; dès qu'un compte est lu, on s'arrête (cf. `done`).
    const DELAYS = [0, 6000, 14000, 28000, 55000, 110000];   // 0s · 6s · 14s · 28s · 55s · 1 min 50
    let informed = false;
    for (let i = 0; i < DELAYS.length; i++) {
      if (DELAYS[i] > 0) await new Promise(r => setTimeout(r, DELAYS[i]));
      let res;
      try {
        res = await api.banking.sync(connectionId, 90, { initialSync: true });
      } catch (e) {
        // Erreur dure (403 consentement, 429 quota, réseau…) → on arrête.
        showToast(e?.detail || e?.message || 'Erreur de synchronisation bancaire', 'error');
        try { setBankConnections(await api.banking.listConnections()); } catch { /* ignore */ }
        return;
      }
      // Rafraîchit la liste (badge « en cours » → « synchronisé »).
      try { setBankConnections(await api.banking.listConnections()); } catch { /* ignore */ }

      if (res.status === 'rate_limited') {
        showToast('Votre banque limite temporairement les mises à jour. Vos banques restent connectées et Yotori Finance réessaiera automatiquement plus tard.', 'info');
        return res;
      }

      // On ne continue à réessayer QUE si RIEN n'a encore pu être lu (tous les
      // comptes sont en préparation). Dès qu'au moins un compte a été lu
      // (accounts_read > 0), on s'arrête : re-tirer un compte déjà lu juste
      // parce qu'un compte frère reste bloqué brûlerait son quota (~4/j/compte)
      // pour rien — le cron nightly finira les comptes encore en préparation.
      const pendingCount = res.pending_accounts?.length || 0;
      const done = pendingCount === 0 && res.status !== 'processing';
      if (done) {
        await reloadAll();
        if (res.status === 'error' || res.status === 'partial' || res.errors?.length) {
          showToast(res.errors?.join(' · ') || 'Certaines opérations bancaires n’ont pas pu être récupérées.', 'error');
          return;
        }
        if (res.imported > 0) {
          unlockAchievement('first_import');
          showToast(`${res.imported} opération${res.imported > 1 ? 's' : ''} importée${res.imported > 1 ? 's' : ''}`, 'success');
        }
        return res;
      }
      // Tout est encore en préparation côté banque → on informe une fois, puis on relance.
      if (!informed) {
        informed = true;
        showToast('Ta banque prépare tes opérations — elles apparaîtront dans quelques minutes.', 'info');
      }
    }
    // Fenêtre épuisée : le cron nightly ou un « Sync » manuel finira le travail.
    showToast('La synchronisation prend plus de temps que prévu. Tes opérations arriveront automatiquement — tu peux aussi relancer « Sync » dans Réglages → Comptes bancaires.', 'info');
    return { status: 'processing' };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadAll]);

  const completeBankCallback = useCallback(async (pending) => {
    // GoCardless ne passe PAS toujours le statut à "linked" (LN) instantanément
    // au retour de la banque : le statut peut rester GA/SA/UA (granting access /
    // selecting accounts / undergoing auth) pendant quelques secondes. Appeler
    // /complete une seule fois renvoyait alors "pending" et l'utilisateur croyait
    // que la connexion avait échoué. On POLL désormais /complete (idempotent) avec
    // feedback visible jusqu'à autorisation, erreur terminale, ou épuisement.
    const TERMINAL_ERR = new Set(['RJ', 'EX', 'SU']);   // rejected / expired / suspended
    const MAX_ATTEMPTS = 7;
    setSyncStage('connecting', 'Finalisation de la connexion bancaire…', { current: 1, total: MAX_ATTEMPTS });

    let result = null;
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        result = await api.banking.complete(pending.state, {
          code: pending.code, error: pending.error, errorDescription: pending.errorDescription,
        });
        if (result.status === 'authorized') break;
        if (result.status === 'error' || TERMINAL_ERR.has(result.session_status)) break;
        // Un code d'autorisation ne s'échange qu'une fois : pas de relance.
        if (pending.code || pending.error) break;
        // Toujours en attente côté banque → on patiente et on relance.
        if (attempt < MAX_ATTEMPTS - 1) {
          setSyncStage('connecting', 'Ta banque finalise l\'autorisation…', { current: attempt + 2, total: MAX_ATTEMPTS });
          await new Promise(r => setTimeout(r, 2500));
        }
      }
    } catch (err) {
      setBankingPendingState(null);
      setSyncStatus(null);
      showToast(t('toasts.bankError', { message: err.message }), 'error');
      return;
    }

    setBankingPendingState(null);

    // Cas d'échec terminal explicite côté banque.
    if (result && (result.status === 'error' || TERMINAL_ERR.has(result.session_status)) && result.status !== 'authorized') {
      setSyncStatus(null);
      showToast('La banque a interrompu ou refusé l\'autorisation. Relance la connexion depuis Réglages → Comptes bancaires.', 'error');
      try { setBankConnections(await api.banking.listConnections()); } catch { /* ignore */ }
      return;
    }

    // Toujours en attente après tous les essais : la connexion existe, elle
    // finira de se lier côté GoCardless. On l'affiche + message actionnable.
    if (!result || result.status !== 'authorized') {
      setSyncStatus(null);
      try { setBankConnections(await api.banking.listConnections()); } catch { /* ignore */ }
      showToast('Ta banque prend un peu plus de temps que prévu. La connexion apparaît dans Réglages → Comptes bancaires — clique « Récupérer les comptes » dans une minute.', 'info');
      return;
    }

    // ── result.status === 'authorized' ──
    showToast(t('toasts.bankConnected'), 'success');
    try {
      setBankConnections(await api.banking.listConnections());
    } catch { /* ignore */ }

    // On ferme l'overlay tout de suite : la récupération des opérations se fait
    // en arrière-plan (non-bloquant). L'utilisateur reprend la main pendant que
    // GoCardless prépare puis pousse les transactions — qui apparaissent seules.
    setSyncStage('success', 'Banque connectée', { current: 1, total: 1, progress: 1 });
    setTimeout(() => setSyncStatus(null), 1400);

    if (result.connection_id) {
      runBackgroundBankSync(result.connection_id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runBackgroundBankSync]);

  // Auto-complete when bankingPendingState is set (after URL callback detection)
  useEffect(() => {
    if (bankingPendingState && !loading) {
      completeBankCallback(bankingPendingState);
    }
  }, [bankingPendingState, loading, completeBankCallback]);

  const syncBankConnection = async (connectionId) => {
    const conn = bankConnections.find(c => c.id === connectionId);
    const bankLabel = conn ? formatBankName(conn.bank_name, conn.institution_name) : 'votre banque';
    setSyncStage('balance', `Lecture du solde — ${bankLabel}…`, { current: 1, total: 1 });
    try {
      await new Promise(r => setTimeout(r, 400));
      setSyncStage('transactions', `${bankLabel} — récupération des opérations…`, { current: 1, total: 1 });
      const result = await api.banking.sync(connectionId);
      if (result.status === 'rate_limited') {
        setSyncStage('waiting', 'Mise à jour mise en pause par la banque', { current: 1, total: 1, progress: 1 });
        showToast('Vos banques restent connectées. La banque limite temporairement les mises à jour ; Yotori Finance réessaiera plus tard.', 'info');
        setTimeout(() => setSyncStatus(null), 3500);
        return;
      }
      if (result.status === 'error') {
        throw new Error(result.errors?.join(' · ') || 'La banque n’a renvoyé aucune opération exploitable.');
      }
      if (result.status === 'partial' || result.errors?.length) {
        await reloadAll();
        setSyncStage('error',
          `${result.imported || 0} importée(s) · certaines opérations ont échoué`,
          { current: 1, total: 1, progress: 1 }
        );
        showToast(result.errors?.join(' · ') || 'Synchronisation bancaire partielle.', 'info');
        setTimeout(() => setSyncStatus(null), 3500);
        return;
      }
      setSyncStage('success',
        result.imported > 0
          ? `${result.imported} opération${result.imported > 1 ? 's' : ''} importée${result.imported > 1 ? 's' : ''}`
          : 'Banque à jour',
        { current: 1, total: 1, progress: 1 }
      );
      await reloadAll();
      if (result.imported > 0) unlockAchievement('first_import');
      setTimeout(() => setSyncStatus(null), 1800);
    } catch (err) {
      setSyncStage('error',
        err?.detail || err?.message || 'Erreur pendant la synchronisation',
        { current: 1, total: 1, progress: 1 }
      );
      const friendly = err?.detail || err?.message || 'Réessayez dans quelques instants.';
      showToast(friendly, 'error');
      setTimeout(() => setSyncStatus(null), 3500);
    }
  };

  const syncAllBankAccounts = async ({ silent = false } = {}) => {
    if (!bankConnections || bankConnections.length === 0) {
      if (!silent) showToast(t('toasts.noBankConnected'), 'info');
      return { totalImported: 0, errors: 0 };
    }
    const N = bankConnections.length;
    // Petit sleep pour que le user puisse LIRE chaque stage avant le
    // suivant. Sinon les stages defilent trop vite et l'effet "logs temps
    // reel" est perdu. Pas applique en mode silent (auto-refresh).
    const breathe = (ms) => silent ? Promise.resolve() : new Promise(r => setTimeout(r, ms));

    if (!silent) {
      setSyncStage('connecting',
        N === 1
          ? `Connexion à ${formatBankName(bankConnections[0].bank_name, bankConnections[0].institution_name)}…`
          : `Synchronisation de ${N} banques · démarrage…`,
        { current: 1, total: N }
      );
      await breathe(400);
    }

    let totalImported = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    let errors = 0;
    let firstError = null;
    let rateLimited = false;
    // Log par-banque pour le retour final (et debug investisseurs).
    const perBankLog = [];

    try {
      for (let i = 0; i < N; i++) {
        const conn = bankConnections[i];
        const bankLabel = formatBankName(conn.bank_name, conn.institution_name);
        // Feedback temps reel : 3 stages mini par banque pour donner
        // l'impression que l'app travaille pas que la barre tourne dans
        // le vide. User feedback "qu'il dise en temps reel ce que ca fait".
        if (!silent) {
          setSyncStage('connecting',
            `${bankLabel} — connexion sécurisée…`,
            { current: i + 1, total: N, progress: N > 1 ? i / N : null }
          );
          await breathe(350);
          setSyncStage('balance',
            `${bankLabel} — lecture des soldes…`,
            { current: i + 1, total: N, progress: N > 1 ? (i + 0.33) / N : null }
          );
          await breathe(300);
          setSyncStage('transactions',
            `${bankLabel} — récupération des opérations…`,
            { current: i + 1, total: N, progress: N > 1 ? (i + 0.66) / N : null }
          );
        }
        try {
          const result = await api.banking.sync(conn.id);
          if (result.status === 'rate_limited') {
            rateLimited = true;
            const limited = new Error('Mise à jour temporairement limitée par la banque');
            limited.rateLimited = true;
            if (!firstError) firstError = limited;
            errors++;
            perBankLog.push({ bank: bankLabel, imported: 0, updated: 0, skipped: 0, ok: false, error: limited.message });
            // Le quota est partagé : solliciter les autres banques maintenant
            // ne ferait qu'empiler les 429.
            break;
          }
          if (result.status === 'error') {
            throw new Error(result.errors?.join(' · ') || 'Échec de récupération des opérations');
          }
          const imp = result.imported || 0;
          const upd = result.updated || 0;
          const skp = result.skipped || 0;
          totalImported += imp;
          totalUpdated += upd;
          totalSkipped += skp;
          const partial = result.status === 'partial' || result.errors?.length > 0;
          if (partial) {
            errors++;
            const partialError = new Error(result.errors?.join(' · ') || 'Synchronisation partielle');
            if (!firstError) firstError = partialError;
            perBankLog.push({ bank: bankLabel, imported: imp, updated: upd, skipped: skp, ok: false, error: partialError.message });
          } else {
            perBankLog.push({ bank: bankLabel, imported: imp, updated: upd, skipped: skp, ok: true });
          }

          // Affichage du resume per-bank avant de passer a la suivante
          if (!silent) {
            const msg = partial
              ? `${bankLabel} ⚠ ${imp} importée${imp > 1 ? 's' : ''}, récupération incomplète`
              : imp > 0
              ? `${bankLabel} ✓ ${imp} nouvelle${imp > 1 ? 's' : ''} op${imp > 1 ? 's' : ''}.`
              : `${bankLabel} ✓ déjà à jour.`;
            setSyncStage(partial ? 'error' : 'success', msg, { current: i + 1, total: N, progress: (i + 1) / N });
            await breathe(550);
          }
        } catch (err) {
          errors++;
          if (!firstError) firstError = err;
          perBankLog.push({ bank: bankLabel, imported: 0, updated: 0, skipped: 0, ok: false, error: err?.message });
          if (!silent) {
            setSyncStage('error',
              `${bankLabel} ✗ échec`,
              { current: i + 1, total: N, progress: (i + 1) / N }
            );
            await breathe(500);
          }
        }
      }
      await reloadAll();
    } finally {
      if (!silent) {
        // Stage final enrichi : on resume tout ce qui s'est passe en 1 ligne
        // explicite. Si N>1 banques, on inclut la repartition.
        if (rateLimited) {
          setSyncStage('waiting', 'Mises à jour bancaires en pause · réessai automatique', { current: 1, total: 1, progress: 1 });
          setTimeout(() => setSyncStatus(null), 3800);
        } else if (errors === 0) {
          let summary;
          if (totalImported > 0) {
            summary = `${totalImported} opération${totalImported > 1 ? 's' : ''} importée${totalImported > 1 ? 's' : ''}`;
            if (totalSkipped > 0) summary += ` · ${totalSkipped} déjà connue${totalSkipped > 1 ? 's' : ''}`;
            if (N > 1) summary += ` · ${N} banques sync`;
          } else {
            summary = N > 1 ? `${N} banques à jour` : 'Comptes à jour';
          }
          setSyncStage('success', summary, { current: N, total: N, progress: 1 });
          setTimeout(() => setSyncStatus(null), 2400);
        } else {
          const okBanks = perBankLog.filter(b => b.ok).map(b => b.bank).join(', ');
          const koBanks = perBankLog.filter(b => !b.ok).map(b => b.bank).join(', ');
          let summary;
          if (errors === N) {
            summary = `Échec ${N === 1 ? '' : `(${N} banques)`}`;
          } else {
            summary = `${N - errors}/${N} synchronisées · échec ${koBanks}`;
          }
          setSyncStage('error', summary, { current: N, total: N, progress: 1 });
          setTimeout(() => setSyncStatus(null), 3800);
        }
      }
    }
    if (silent) return { totalImported, errors, firstError };
    if (rateLimited) {
      showToast('Vos banques restent connectées. La banque limite temporairement les mises à jour ; Yotori Finance réessaiera automatiquement plus tard.', 'info');
    } else if (errors > 0 && totalImported === 0) {
      // Détecte les erreurs 401/403 → consentement GoCardless expiré (90j max)
      const msg = (firstError?.detail || firstError?.message || '').toLowerCase();
      const expired = /expir|401|403|reconnexion|invalid.*consent/i.test(msg);
      if (expired) {
        showToast('Le consentement bancaire a expiré (max 90 jours). Reconnectez votre banque depuis Réglages → Comptes bancaires.', 'error');
      } else {
        // Message du backend si dispo (maintenant user-friendly grace au retry _gc)
        const detail = firstError?.detail || firstError?.message;
        showToast(detail || t('toasts.syncAllFail', { count: errors }), 'error');
      }
    } else if (errors > 0) {
      showToast(t('toasts.syncAllPartial', { count: totalImported, errors }), 'info');
    } else if (totalImported > 0) {
      showToast(t('toasts.syncImported', { count: totalImported }), 'success');
    } else {
      showToast('Vos comptes sont à jour — aucune nouvelle opération.', 'info');
    }
    if (totalImported > 0) unlockAchievement('first_import');
  };

  // Auto-sync au chargement de l'app — si au moins une connexion bancaire
  // n'a pas été synchronisée depuis 6h, on déclenche un sync silencieux en
  // arrière-plan (pas de toast, pas de spinner). Empêche le scénario
  // "données pourries parce que l'utilisateur a oublié de cliquer Sync".
  // Capped à 1 exécution par session (ref) pour éviter les boucles.
  const autoSyncRef = useRef(false);
  useEffect(() => {
    if (autoSyncRef.current) return;
    if (loading || demoMode) return;
    if (!bankConnections || bankConnections.length === 0) return;
    const STALE_HOURS = 6;
    const now = Date.now();
    const neverSynced = bankConnections.filter(c => c.status === 'authorized' && !c.last_synced_at);
    const isStale = bankConnections.some(c => {
      if (!c.last_synced_at) return true;
      const last = new Date(c.last_synced_at).getTime();
      return (now - last) > STALE_HOURS * 3600 * 1000;
    });
    if (!isStale) return;
    autoSyncRef.current = true;
    // Délai 2s après le mount pour laisser le rendu initial respirer
    const tid = setTimeout(() => {
      // Une première synchronisation inachevée doit conserver le mécanisme de
      // retry dédié. Le sync global ne faisait qu'un essai puis affichait à
      // tort "à jour" lorsque GoCardless était encore en préparation.
      if (neverSynced.length > 0) {
        // Séquentiel : l'ancien forEach lançait toutes les nouvelles banques
        // simultanément et provoquait précisément les rafales 429 visibles
        // dans Réglages. On s'arrête dès que GoCardless demande une pause.
        (async () => {
          for (const c of neverSynced) {
            const result = await runBackgroundBankSync(c.id);
            if (result?.status === 'rate_limited') break;
          }
        })();
        return;
      }
      syncAllBankAccounts({ silent: true }).then(res => {
        if (res?.totalImported > 0) {
          showToast(`${res.totalImported} nouvelle${res.totalImported > 1 ? 's' : ''} opération${res.totalImported > 1 ? 's' : ''} récupérée${res.totalImported > 1 ? 's' : ''} en arrière-plan.`, 'success');
        }
      });
    }, 2000);
    return () => clearTimeout(tid);
  }, [loading, demoMode, bankConnections, runBackgroundBankSync]);  // eslint-disable-line react-hooks/exhaustive-deps

  // ── Passe moteur GRATUITE automatique (2026-07-03) ────────────────────────
  // « Ça catégorise sans demander » : au chargement, si des transactions sont
  // restées non catégorisées, on demande au backend de les re-résoudre via le
  // moteur canonique (règles custom + payees + règles apprises + builtin).
  // Zéro LLM, zéro coût, silencieux — l'historique se soigne tout seul à
  // mesure que les règles s'enrichissent. Le bouton « IA » ne sert plus qu'aux
  // transactions résistantes. 1 exécution par session (ref).
  const enginePassRef = useRef(false);
  useEffect(() => {
    if (enginePassRef.current) return;
    if (loading || demoMode) return;
    if (!transactions.length) return;
    const hasUncat = transactions.some(tx =>
      (!tx.categoryId || tx.categoryId === 'uncategorized') &&
      !tx.isManualCategory && !tx.isTransferOverride && (tx.label || '').trim()
    );
    enginePassRef.current = true;
    if (!hasUncat) return;
    // Fire-and-forget SANS cleanup : `transactions` change plusieurs fois
    // pendant le boot (reloadAll, snapshots…) — un cleanup annulerait le
    // timer à chaque re-render avant qu'il tire, et le ref-guard empêcherait
    // de le re-poser. YotoriApp ne se démonte qu'au logout, risque nul.
    setTimeout(() => {
      api.categorizeAI.enginePass().then(res => {
        if (!res || !res.updated) return;
        const byId = new Map((res.results || []).map(r => [r.id, r]));
        setTransactions(prev => prev.map(tx => {
          const u = byId.get(tx.id);
          if (!u) return tx;
          return {
            ...tx,
            categoryId: u.category_slug ?? tx.categoryId,
            isTransferOverride: u.is_transfer_override ?? tx.isTransferOverride,
            catSource: u.cat_source || tx.catSource,
          };
        }));
        showToast(`${res.updated} transaction${res.updated > 1 ? 's' : ''} catégorisée${res.updated > 1 ? 's' : ''} automatiquement (règles & marchands connus).`, 'info');
      }).catch(() => { /* best effort — silencieux */ });
    }, 2500);
  }, [loading, demoMode, transactions]);  // eslint-disable-line react-hooks/exhaustive-deps

  const deleteBankConnection = async (connectionId) => {
    const conn = bankConnections.find(c => c.id === connectionId);
    const bankLabel = conn ? formatBankName(conn.bank_name, conn.institution_name) : 'cette banque';
    // Confirm dialog clair sur l'effet — le backend cascade-delete les
    // comptes + transactions GoCardless liees (cf delete_connection).
    const ok = window.confirm(
      `Déconnecter ${bankLabel} ?\n\n` +
      `Les comptes synchronisés et leur historique seront retirés. ` +
      `Vous pourrez reconnecter cette banque plus tard.`
    );
    if (!ok) return;
    try {
      const result = await api.banking.deleteConnection(connectionId);
      // reloadAll pour refresh accounts + transactions cote frontend
      // (le simple setBankConnections suffit pas — les Account etaient
      // toujours en state local, d'ou le bug "comptes fantomes en sidebar").
      await reloadAll();
      const nAcc = result?.deleted_accounts || 0;
      const nTx = result?.deleted_transactions || 0;
      let msg = `${bankLabel} déconnectée.`;
      if (nAcc > 0) {
        msg += ` ${nAcc} compte${nAcc > 1 ? 's' : ''} retiré${nAcc > 1 ? 's' : ''}`;
        if (nTx > 0) msg += ` (${nTx} opération${nTx > 1 ? 's' : ''})`;
        msg += '.';
      }
      showToast(msg, 'success');
    } catch (err) {
      const friendly = err?.detail || err?.message || 'Échec de la déconnexion.';
      showToast(friendly, 'error');
    }
  };

  const saveAsset = async (asset) => {
    try {
      const apiPayload = assetToApi(asset);
      let saved;
      if (asset.id) saved = await api.assets.update(asset.id, apiPayload);
      else saved = await api.assets.create(apiPayload);
      const mapped = assetFromApi(saved);
      setAssets(prev => asset.id ? prev.map(a => a.id === asset.id ? mapped : a) : [...prev, mapped]);
      showToast(t('toasts.assetSaved'), 'success');
      return mapped;
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const deleteAsset = async (assetId) => {
    if (!confirm(t('confirms.deleteAsset'))) return;
    try {
      await api.assets.delete(assetId);
      setAssets(prev => prev.filter(a => a.id !== assetId));
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const saveLiability = async (lia) => {
    try {
      const apiPayload = liaToApi(lia);
      let saved;
      if (lia.id) saved = await api.liabilities.update(lia.id, apiPayload);
      else saved = await api.liabilities.create(apiPayload);
      const mapped = liaFromApi(saved);
      setLiabilities(prev => lia.id ? prev.map(l => l.id === lia.id ? mapped : l) : [...prev, mapped]);
      showToast(t('toasts.loanSaved'), 'success');
      return mapped;
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const deleteLiability = async (liaId) => {
    if (!confirm(t('confirms.deleteLoan'))) return;
    try {
      await api.liabilities.delete(liaId);
      setLiabilities(prev => prev.filter(l => l.id !== liaId));
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const saveMember = async (member) => {
    try {
      const payload = { name: member.name, role: member.role, color: member.color };
      let saved;
      if (member.id) saved = await api.members.update(member.id, payload);
      else saved = await api.members.create(payload);
      setMembers(prev => member.id ? prev.map(m => m.id === member.id ? saved : m) : [...prev, saved]);
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const deleteMember = async (memberId) => {
    if (!confirm(t('confirms.deleteMember'))) return;
    try {
      await api.members.delete(memberId);
      setMembers(prev => prev.filter(m => m.id !== memberId));
      if (activeMemberId === memberId) setActiveMemberId('all');
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const setBudget = async (categoryId, amount) => {
    const num = parseFloat(amount) || 0;
    try {
      await api.budgets.set(categoryId, num);
      setBudgets(prev => ({ ...prev, [categoryId]: num }));
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  // Scope helper — 'household' for famille (compte joint), sinon le memberId
  // (Mois type personnel d'un adulte). Les enfants n'ont pas de Mois type.
  const refMonthScope = useMemo(() => {
    if (activeMemberId === 'all') return 'household';
    const m = members.find(x => x.id === activeMemberId);
    if (!m || m.role === 'child') return 'household';
    return activeMemberId;
  }, [activeMemberId, members]);

  // Le Mois type courant — celui du scope actif. Si le scope personnel d'un
  // membre est vide (jamais configure), fallback automatique sur le mois
  // type du foyer (household) — l'user voit la base familiale au lieu d'un
  // vide qui surprend (fix 2026-05-20).
  const refMonth = useMemo(() => {
    const own = refMonthsByScope[refMonthScope];
    if (own && (own.lines || []).length > 0) return own;
    // Fallback : si on est sur un scope perso vide, utilise le household
    if (refMonthScope !== 'household') {
      const fallback = refMonthsByScope['household'];
      if (fallback && (fallback.lines || []).length > 0) {
        return { ...fallback, _fromFallback: true };
      }
    }
    return own || { version: 1, updated_at: null, lines: [] };
  }, [refMonthsByScope, refMonthScope]);

  // Charger à la volée le Mois type d'un scope quand l'utilisateur switche
  // sur cet onglet membre pour la première fois.
  useEffect(() => {
    if (loading) return;
    if (refMonthsByScope[refMonthScope]) return; // déjà chargé
    const arg = refMonthScope === 'household' ? undefined : refMonthScope;
    api.refMonth.get(arg)
      .then(rm => setRefMonthsByScope(prev => ({ ...prev, [refMonthScope]: rm })))
      .catch(() => {});
  }, [refMonthScope, loading, refMonthsByScope]);

  // Persist the Mois type template pour le scope actif. Optimistic update,
  // backend round-trip réinjecte la version canonique (avec updated_at).
  //
  // FIX 2026-05-18 (bug critique) : avant ce fix le catch silencieux avalait
  // les erreurs réseau / 401 / 422 → l'utilisateur voyait l'optimistic en
  // local mais le backend n'avait rien stocké. Au refresh, mois type vide.
  //
  // Comportement correct :
  //   - en cas d'erreur : ROLLBACK de l'optimistic + toast explicite +
  //     RE-THROW pour que l'appelant (RefMonthEditor.handleSave) ne ferme
  //     PAS la modale.
  //   - en cas de succès : on remplace l'optimistic par la version backend
  //     (updated_at correct).
  const saveRefMonth = async (next) => {
    const scope = refMonthScope;
    const previous = refMonthsByScope[scope] || { version: 1, updated_at: null, lines: [] };
    setRefMonthsByScope(prev => ({ ...prev, [scope]: next }));
    try {
      const arg = scope === 'household' ? undefined : scope;
      const saved = await api.refMonth.put(arg, { version: next.version || 1, lines: next.lines || [] });
      setRefMonthsByScope(prev => ({ ...prev, [scope]: saved }));
      return saved;
    } catch (err) {
      // Rollback optimistic + alerte explicite — pas de toast générique
      setRefMonthsByScope(prev => ({ ...prev, [scope]: previous }));
      const detail = err?.detail || err?.message || 'erreur inconnue';
      showToast(`Mois type non enregistré : ${detail}. Vos modifications locales ont été annulées.`, 'error');
      throw err;  // ← critique : laisse RefMonthEditor savoir qu'il a échoué
    }
  };

  const saveGoal = async (goal) => {
    try {
      const apiPayload = goalToApi(goal);
      let saved;
      if (goal.id) saved = await api.goals.update(goal.id, apiPayload);
      else saved = await api.goals.create(apiPayload);
      const mapped = goalFromApi(saved);
      setGoals(prev => goal.id ? prev.map(g => g.id === goal.id ? mapped : g) : [...prev, mapped]);
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const deleteGoal = async (id) => {
    if (!confirm(t('confirms.deleteGoal'))) return;
    try {
      await api.goals.delete(id);
      setGoals(prev => prev.filter(g => g.id !== id));
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const saveFixedCharge = async (charge) => {
    try {
      const payload = {
        name: charge.name,
        amount: parseFloat(charge.amount) || 0,
        day_of_month: charge.day_of_month || null,
        category_slug: charge.category_slug || null,
        start_month: charge.start_month || null,
        end_month: charge.end_month || null,
        notes: charge.notes || '',
        member_ids: charge.member_ids || [],
      };
      let saved;
      if (charge.id) saved = await api.fixedCharges.update(charge.id, payload);
      else saved = await api.fixedCharges.create(payload);
      setFixedCharges(prev => charge.id ? prev.map(f => f.id === charge.id ? saved : f) : [...prev, saved]);
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const deleteFixedCharge = async (id) => {
    if (!confirm(t('confirms.deleteFixed'))) return;
    try {
      await api.fixedCharges.delete(id);
      setFixedCharges(prev => prev.filter(f => f.id !== id));
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  // ===== Planned events (Vue Projection — événements ponctuels futurs) =====
  const savePlannedEvent = async (ev) => {
    try {
      const payload = {
        label: ev.label,
        amount: Math.abs(parseFloat(ev.amount) || 0),
        direction: ev.direction === 'in' ? 'in' : 'out',
        date: ev.date,
        account_id: ev.account_id || null,
        category_slug: ev.category_slug || null,
        notes: ev.notes || '',
      };
      let saved;
      if (ev.id) saved = await api.plannedEvents.update(ev.id, payload);
      else saved = await api.plannedEvents.create(payload);
      setPlannedEvents(prev => ev.id ? prev.map(p => p.id === ev.id ? saved : p) : [...prev, saved]);
      return saved;
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); throw err; }
  };

  const deletePlannedEvent = async (id) => {
    if (!confirm(t('confirms.deletePlannedEvent'))) return;
    try {
      await api.plannedEvents.delete(id);
      setPlannedEvents(prev => prev.filter(p => p.id !== id));
    } catch (err) { showToast(t('toasts.genericError', { message: err.message }), 'error'); }
  };

  const exportData = () => {
    // Export current frontend state as JSON (matches v2 backup format)
    const data = {
      version: 2, app: 'Yotori Finance', exportedAt: new Date().toISOString(),
      members, accounts, transactions, assets, liabilities, categories, customRules, budgets, columnMappings, recurringOverrides, goals,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `yotori-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    showToast(t('toasts.backupDownloaded'), 'success');
  };

  const importData = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!confirm(t('confirms.import'))) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const result = await api.migrate.importJson(data);
      const stats = result.imported || {};
      showToast(t('toasts.backupImported', { tx: stats.transactions || 0, members: stats.members || 0, assets: stats.assets || 0 }), 'success');
      await reloadAll();
    } catch (err) {
      showToast(t('toasts.genericError', { message: err.message }), 'error');
    }
  };

  const resetAllData = async () => {
    if (!confirm(t('confirms.resetAll1'))) return;
    if (!confirm(t('confirms.resetAll2'))) return;
    try {
      // Un seul appel backend qui purge tout en une transaction.
      // Beaucoup plus fiable que d'itérer entité par entité (où une
      // erreur silencieuse laissait des orphelins — comptes supprimés
      // mais positions enfants ou liabilities restantes → patrimoine
      // négatif après "reset").
      await api.wipeHousehold();
      // Reset le ref snapshot pour éviter que l'auto-upsert re-poste
      // des valeurs stales pendant le transitoire post-wipe.
      lastSnapshotKeyRef.current = null;
      // Purge le state local et les caches localStorage
      setMembers([]);
      setAccounts([]);
      setTransactions([]);
      setAssets([]);
      setLiabilities([]);
      setCategories(DEFAULT_CATEGORIES);
      setGoals([]);
      setFixedCharges([]);
      setBudgets({});
      setBankConnections([]);
      setWealthHistory([]);
      setAchievements([]);
      setDcaPlans([]);
      setCustomRules([]);
      for (const k of Object.values(STORAGE_KEYS)) { try { await storage.delete(k); } catch {} }
      setOnboarded(false);
      showToast(t('toasts.resetDone'), 'success');
    } catch (err) {
      showToast(t('toasts.resetError', { message: err.message }), 'error');
    }
  };

  const logout = async () => {
    // 2026-05-22 : on AWAIT la requete logout (cookie clear) avant de
    // transition l'UI. L'ancienne version fire-and-forget pouvait laisser
    // l'user F5 avant que le cookie soit nettoye -> auth.me() reussissait
    // au refresh -> retour automatique sur le dashboard. Le request /logout
    // est ~50ms, le user ne percoit pas le delai.
    try {
      await api.auth.logout();
    } catch (e) {
      // Backend pas joignable : on continue quand meme, le cookie sera
      // peut-etre orphan cote serveur mais l'UI se transitionne.
      // eslint-disable-next-line no-console
      console.warn('[logout] backend request failed, continuing anyway', e);
    }
    if (onLogout) {
      onLogout();
    } else {
      window.location.href = '/';
    }
  };

  // ============================================================================
  // RENDER
  // ============================================================================
  // Stable across renders so memoized children aren't invalidated when only
  // an unrelated piece of state changes. Identity flips only when the user
  // toggles "masquer montants".
  // Multi-currency: convert from the source currency (per-account/asset, default
  // EUR) to the user's chosen base before formatting. Rates come from Frankfurter
  // and are cached for 1h; when rates aren't loaded yet we no-op the conversion.
  const fmt = useCallback(
    (v, opts = {}) => {
      if (hideAmounts) return '···';
      const from = opts.from || opts.currency || 'EUR';
      const converted = convertCurrency(v, from, baseCurrency, rates);
      // Always display in the user's base currency, with the locale matching it.
      return formatCurrency(converted, { ...opts, currency: baseCurrency });
    },
    [hideAmounts, baseCurrency, rates]
  );

  if (loading) {
    // Skeleton de chargement (sprint visuel 2026-05-19) — remplace le spinner
    // bloquant par une silhouette de l'app shell + Dashboard pour donner une
    // impression de chargement plus rapide et stable (pas de CLS au mount).
    return (
      <div className="app theme-light">
        <Styles theme={theme}/>
        <div style={{
          display: 'flex',
          height: '100vh',
          background: 'var(--bg)',
        }} role="status" aria-live="polite" aria-label="Chargement de l'application">
          {/* Sidebar shell */}
          <div style={{
            width: 256,
            borderRight: '1px solid var(--border)',
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}>
            <Skeleton w="60%" h={28} radius={6}/>
            <Skeleton w="100%" h={32} radius={8}/>
            <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} h={28} radius={6}/>)}
            </div>
          </div>
          {/* Main shell */}
          <div style={{ flex: 1, padding: 32, display: 'flex', flexDirection: 'column', gap: 24 }}>
            <Skeleton w="40%" h={32}/>
            <Skeleton w="22%" h={14}/>
            <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: 16, marginTop: 16 }}>
              <Skeleton.Card height={280}/>
              <Skeleton.Card height={280}/>
            </div>
            <div style={{ marginTop: 8 }}>
              <Skeleton.Row/>
              <Skeleton.Row/>
              <Skeleton.Row/>
            </div>
          </div>
        </div>

        {/* Overlay "préparation de vos données" — rend le chargement explicite
            et rassurant (au lieu d'un skeleton muet). L'app ne se révèle
            qu'une fois le 1er reloadAll terminé (nouveau login sans cache). */}
        <div style={{
          position: 'fixed', inset: 0,
          display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          gap: 18,
          background: 'color-mix(in srgb, var(--bg) 78%, transparent)',
          backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)',
          zIndex: 50,
        }}>
          <Logo size={40}/>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 10,
            font: '500 15px/1 Geist, system-ui, sans-serif', color: 'var(--ink)',
          }}>
            <span style={{
              width: 16, height: 16, flexShrink: 0,
              border: '2px solid var(--border)',
              borderTopColor: 'var(--accent)',
              borderRadius: '50%',
              display: 'inline-block',
              animation: 'spin 0.7s linear infinite',
            }}/>
            Préparation de votre espace…
          </div>
          <div style={{ font: '400 13px/1.4 Geist, system-ui, sans-serif', color: 'var(--ink-3)' }}>
            Récupération et vérification de vos données
          </div>
        </div>
        <span className="sr-only">Chargement…</span>
      </div>
    );
  }

  // null = encore en cours de check backend ; on n'affiche PAS l'Onboarding
  // tant qu'on ne sait pas (evite le flash qui ferait recreer un user sur
  // nouveau device alors que le household a deja des membres).
  //
  // BUG FIX 2026-05-21 (demo investisseurs mobile) : ce state intermediaire
  // entre `loading=false` et `onboarded` resolu rendait un div vide avec
  // juste un sr-only span -> sur mobile dark mode = ecran NOIR complet
  // pendant la requete backend. Maintenant on render un spinner cobalt
  // visible identique au pre-paint script de index.html.
  if (onboarded === null) {
    return (
      <div className={`app theme-${theme}`}>
        <Styles theme={theme}/>
        <div
          style={{
            position: 'fixed', inset: 0,
            background: 'var(--bg)',
            zIndex: 1,
          }}
          role="status"
          aria-live="polite"
          aria-label="Chargement de l'application"
        >
          <div style={{
            position: 'fixed', top: '50%', left: '50%',
            transform: 'translate(-50%, -50%)',
            width: 28, height: 28,
            border: '2px solid var(--border)',
            borderTopColor: 'var(--accent)',
            borderRadius: '50%',
            animation: 'ws 0.7s linear infinite',
          }}/>
        </div>
      </div>
    );
  }
  if (!onboarded) {
    return (
      <>
        <Styles theme={theme}/>
        <Onboarding onComplete={completeOnboarding}/>
      </>
    );
  }

  const activeMember = members.find(m => m.id === activeMemberId);

  // 2FA proposée à l'inscription (fortement recommandée) mais NON bloquante :
  // l'utilisateur peut "Configurer plus tard" et l'activer depuis Réglages →
  // Sécurité. On ne ré-impose pas l'overlay s'il a déjà reporté.
  const requires2FA = !demoMode
    && currentUser
    && currentUser.totp_enabled === false
    && !twoFASkipped;

  return (
    <CurrencyContext.Provider value={{ baseCurrency, rates }}>
    <HideAmountsContext.Provider value={hideAmounts}>
    <div className={`app theme-${theme}`}>
      <Styles theme={theme}/>
      {/* Top progress bar : indique a l'user que ca mute (POST/PUT/DELETE)
          ou que l'init sync est en cours. */}
      <div className={`top-progress-bar ${mutationsInFlight > 0 || initialSyncing ? 'is-active' : ''}`} aria-hidden="true">
        <div className="top-progress-fill"/>
      </div>
      {/* Initial sync banner — rassure l'user que ses donnees ne sont PAS
          perdues, juste en cours de fetch depuis Supabase. Apparait au boot
          tant que le premier reloadAll() n'a pas resolu (Railway cold start
          15-30s en navigation privee). */}
      {initialSyncing && (
        <div className="init-sync-banner" role="status" aria-live="polite">
          <span className="init-sync-spinner" aria-hidden="true"/>
          <span className="init-sync-text">Chargement sécurisé de votre espace…</span>
          <span className="init-sync-meta">Vos comptes vont apparaître dans un instant</span>
        </div>
      )}
      {/* Backend offline banner — Railway tombe, cold start trop long, etc.
          Apparait des qu'un fetch echoue cote reseau ou renvoie un 5xx. Les
          donnees deja chargees restent visibles (pas d'ecran vide). Retry
          exponentiel auto via api.subscribeBackendStatus. */}
      {!initialSyncing && backendStatus.status === 'offline' && (
        <div className="backend-status-banner backend-status-offline" role="alert" aria-live="assertive">
          <span className="backend-status-dot" aria-hidden="true"/>
          <div className="backend-status-body">
            <span className="backend-status-title">Connexion temporairement interrompue</span>
            <span className="backend-status-meta">
              Vos données restent visibles. Nouvelle tentative automatique{backendStatus.retryAttempt ? ` n°${backendStatus.retryAttempt}` : ''}.
            </span>
          </div>
          <button
            type="button"
            className="backend-status-retry"
            onClick={() => api.retryBackendNow()}
          >
            Réessayer
          </button>
        </div>
      )}
      {backendStatus.status === 'restored' && (
        <div className="backend-status-banner backend-status-restored" role="status" aria-live="polite">
          <span className="backend-status-check" aria-hidden="true">✓</span>
          <span className="backend-status-title">Connexion rétablie</span>
        </div>
      )}
      {toasts.length > 0 && (
        <div className="toast-stack">
          {toasts.map((tt) => <Toast key={tt.id} message={tt.message} type={tt.type}/>)}
        </div>
      )}
      {requires2FA && (
        <Mandatory2FAOverlay
          onComplete={async () => {
            try {
              const me = await api.auth.me();
              if (me) setCurrentUser(me);
            } catch {}
          }}
          onSkip={skip2FA}
          onLogoutEscape={() => { logout(); }}
        />
      )}
      {reconnectPrompt && reconnectPrompt.length > 0 && (
        <BankReconnectModal
          connections={reconnectPrompt}
          onClose={dismissReconnectPrompt}
        />
      )}
      {transferRecatResult && (
        <ResponsiveModal
          open={true}
          onClose={() => setTransferRecatResult(null)}
          className="transfer-recat-modal"
          title="Détection des virements internes"
        >
            <div className="modal-header">
              <h2 style={{ margin: 0 }}>Détection des virements internes</h2>
              <button className="ds-btn ghost" onClick={() => setTransferRecatResult(null)}>Fermer</button>
            </div>
            <div style={{ padding: '8px 4px 16px' }}>
              <div style={{ marginBottom: 12, color: 'var(--ink-2)', fontSize: 13 }}>
                <strong style={{ color: 'var(--ink)' }}>{transferRecatResult.scanned}</strong> transaction(s) analysée(s) ·{' '}
                <strong style={{ color: 'var(--ink)' }}>{transferRecatResult.flagged}</strong> flaggée(s) comme virement interne.
              </div>
              {transferRecatResult.flagged === 0 ? (
                <div style={{ padding: 16, background: 'var(--bg-sunk)', borderRadius: 8, fontSize: 13, color: 'var(--ink-2)' }}>
                  Aucune nouvelle transaction à flagger. Toutes les tx éligibles ont
                  déjà soit un override manuel, soit ont été traitées par le moteur.
                </div>
              ) : (
                <div style={{ maxHeight: 360, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
                  <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
                    <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-elev)' }}>
                      <tr style={{ borderBottom: '1px solid var(--border)' }}>
                        <th style={{ textAlign: 'left', padding: '8px 10px', fontWeight: 500, color: 'var(--ink-3)' }}>Date</th>
                        <th style={{ textAlign: 'left', padding: '8px 10px', fontWeight: 500, color: 'var(--ink-3)' }}>Libellé</th>
                        <th style={{ textAlign: 'right', padding: '8px 10px', fontWeight: 500, color: 'var(--ink-3)' }}>Montant</th>
                      </tr>
                    </thead>
                    <tbody>
                      {transferRecatResult.details.map(d => (
                        <tr key={d.id} style={{ borderBottom: '1px solid var(--border)' }}>
                          <td style={{ padding: '8px 10px', color: 'var(--ink-2)', whiteSpace: 'nowrap' }}>{d.date}</td>
                          <td style={{ padding: '8px 10px' }}>{d.label}</td>
                          <td className="num" style={{ padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                            {(d.amount >= 0 ? '+' : '') + (d.amount?.toFixed(2) ?? '0.00')} €
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div style={{ marginTop: 14, fontSize: 12, color: 'var(--ink-3)' }}>
                Ces transactions sont désormais exclues des totaux Revenus / Dépenses.
                Vous pouvez toujours en débloquer une manuellement (clic sur le badge ↔ dans la liste).
              </div>
            </div>
        </ResponsiveModal>
      )}
      <SyncProgressBar status={syncStatus}/>

      <PostSyncReviewModal
        open={Array.isArray(postSyncReviewIds) && postSyncReviewIds.length > 0}
        onClose={() => setPostSyncReviewIds(null)}
        transactions={Array.isArray(postSyncReviewIds)
          ? transactions.filter(t => postSyncReviewIds.includes(t.id))
          : []}
        categories={categories}
        accounts={accounts}
        onUpdateCategory={updateTransactionCategory}
        onAfterValidate={() => { reloadAll(); }}
      />

      {merchantOffer && !learningOffer && (
        <div className="learning-banner merchant-offer" role="status">
          <div className="learning-banner-text">
            <span className="learning-banner-icon" aria-hidden="true">✦</span>
            <span>
              <strong>{merchantOffer.name}</strong> → <strong>{merchantOffer.categoryName}</strong>.{' '}
              {merchantOffer.siblingIds.length > 0
                ? <>Appliquer aussi aux <strong>{merchantOffer.siblingIds.length}</strong> autre{merchantOffer.siblingIds.length > 1 ? 's' : ''} opération{merchantOffer.siblingIds.length > 1 ? 's' : ''} et aux prochaines ?</>
                : <>Classer aussi les prochaines opérations de ce marchand ?</>}
            </span>
          </div>
          <div className="learning-banner-actions">
            <button
              className="ds-btn primary sm"
              onClick={() => { const offer = merchantOffer; setMerchantOffer(null); applyMerchantCategory(offer); }}
            >
              Appliquer
            </button>
            <button
              className="ds-btn ghost sm"
              title="Choisir un autre mot-clé ou en faire un virement interne"
              onClick={() => {
                const offer = merchantOffer;
                setMerchantOffer(null);
                setRuleModal({ txId: offer.txId, categoryId: offer.categoryId, suggested: offer.name, categoryName: offer.categoryName });
              }}
            >
              Personnaliser
            </button>
            <button className="ds-btn ghost sm" onClick={() => setMerchantOffer(null)}>
              Juste celle-ci
            </button>
          </div>
        </div>
      )}

      {learningOffer && (
        <div className="learning-banner" role="status">
          <div className="learning-banner-text">
            <span className="learning-banner-icon">🧠</span>
            <span>
              <strong>Yotori Finance a appris</strong> : « {learningOffer.payeeName} » → <strong>{learningOffer.categoryName}</strong>.
              {learningOffer.matchableCount > 0 && <> Appliquer aux <strong>{learningOffer.matchableCount}</strong> transaction{learningOffer.matchableCount > 1 ? 's' : ''} historique{learningOffer.matchableCount > 1 ? 's' : ''} de ce marchand ?</>}
            </span>
          </div>
          <div className="learning-banner-actions">
            {learningOffer.matchableCount > 0 && (
              <button
                className="ds-btn primary sm"
                onClick={async () => {
                  try {
                    const res = await api.transactions.applyRuleRetroactively(learningOffer.ruleId);
                    showToast(`${res.updated || 0} transaction${(res.updated || 0) > 1 ? 's' : ''} reclassée${(res.updated || 0) > 1 ? 's' : ''}.`, 'success');
                    await reloadAll();
                  } catch (err) {
                    showToast(t('toasts.genericError', { message: err.message }), 'error');
                  } finally {
                    setLearningOffer(null);
                  }
                }}
              >
                Appliquer
              </button>
            )}
            <button className="ds-btn ghost sm" onClick={() => setLearningOffer(null)}>
              Plus tard
            </button>
          </div>
        </div>
      )}

      {demoMode && (
        <div className="demo-banner">
          <span className="demo-banner-pill">DÉMO</span>
          <span className="demo-banner-text">
            <span className="demo-banner-text-long">Données fictives — les modifications ne sont pas enregistrées.</span>
            <span className="demo-banner-text-short">Mode démo</span>
          </span>
          <button className="demo-banner-action" onClick={onExitDemo}>
            Quitter
          </button>
        </div>
      )}

      <div className="app-shell">
        {/* Desktop sidebar (â‰¥1024px) — Yotori Finance v3 handoff spec */}
        <aside className="ws-sidebar">

          {/* Brand block — identité app fixe, séparée du filtre membre */}
          <button type="button" className="ws-brand-row" onClick={() => setView('dashboard')} aria-label={t('nav.dashboard')}>
            <div className="ws-brand-logo"><Logo size={20} /></div>
            <div className="ws-brand-name">Yotori Finance</div>
          </button>

          {/* Member filter — pills horizontales avec mini-avatars (C+D hybride).
              Toujours visible, scale jusqu'à ~5 membres dans 256 px. */}
          <div className="ws-member-filter">
            <div className="ws-member-filter-label">{t('nav.filtered_on')}</div>
            <div className="ws-member-pills" role="radiogroup" aria-label={t('nav.switch_member')}>
              <button
                type="button"
                className={`ws-pill ws-pill--family ${activeMemberId === 'all' ? 'on' : ''}`}
                onClick={() => setActiveMemberId('all')}
                role="radio"
                aria-checked={activeMemberId === 'all'}
                title={t('nav.all_members')}
              >
                <span className="ws-pill-avatar"><Users size={10}/></span>
                <span>{t('nav.family_view')}</span>
              </button>
              {members.map(m => (
                <button
                  key={m.id}
                  type="button"
                  className={`ws-pill ${activeMemberId === m.id ? 'on' : ''}`}
                  onClick={() => setActiveMemberId(m.id)}
                  role="radio"
                  aria-checked={activeMemberId === m.id}
                  title={`${m.name} · ${m.role === 'child' ? t('nav.role_child') : t('nav.role_adult')}`}
                >
                  <span className="ws-pill-avatar" style={{ background: m.color }}>
                    {m.name.charAt(0).toUpperCase()}
                  </span>
                  <span>{m.name}</span>
                </button>
              ))}
              <button
                type="button"
                className="ws-pill ws-pill--add"
                onClick={() => setEditingMember({})}
                title={t('nav.manage_members')}
                aria-label={t('nav.manage_members')}
              >
                <Plus size={11}/>
              </button>
            </div>
          </div>

          <nav className="ws-nav" aria-label="Navigation principale" ref={navRef}>
            <span className="ws-nav-indicator" ref={navIndicatorRef} aria-hidden="true"/>

            {/* Quatre intentions principales, toujours visibles. */}
            <div className="ws-nav-section ws-nav-section--core">
              <div className="ws-nav-group"><span className="ws-nav-group-label">Essentiel</span></div>
              <div className="ws-nav-section-items">
                <a href="#/dashboard" title={t('nav.dashboard')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('dashboard'); }}
                   className={view === 'dashboard' ? 'on' : ''}>
                  <Activity size={16}/> <span>{t('nav.dashboard')}</span>
                </a>
                <a href="#/transactions" title={t('nav.transactions')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('transactions'); }}
                   className={view === 'transactions' ? 'on' : ''}>
                  <BarChart3 size={16}/> <span>{t('nav.transactions')}</span>
                </a>
                <a href="#/monthly" title={t('nav.monthly')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('monthly'); }}
                   className={view === 'monthly' ? 'on' : ''}>
                  <Calendar size={16}/> <span>{t('nav.monthly')}</span>
                  {budgetsOverCount > 0 && (
                    <span className="ws-nav-dot" title={`${budgetsOverCount} budget(s) dépassé(s)`}>
                      {budgetsOverCount}
                    </span>
                  )}
                </a>
                <a href="#/wealth" title={t('nav.wealth')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('wealth'); }}
                   className={view === 'wealth' ? 'on' : ''}>
                  <Landmark size={16}/> <span>{t('nav.wealth')}</span>
                </a>
              </div>
            </div>

            {/* Fonctions avancées : présentes, mais hors du chemin principal. */}
            <div className={`ws-nav-section ws-nav-section--secondary ${navCollapsed.explore ? 'is-collapsed' : ''}`}>
              <button type="button" className="ws-nav-group ws-nav-group-toggle"
                      onClick={() => toggleNavGroup('explore')} aria-expanded={!navCollapsed.explore}
                      aria-controls="ws-nav-explore" aria-label="Explorer">
                <span className="ws-nav-group-label">Explorer</span>
                <ChevronDown size={13} className="ws-nav-group-chev"/>
              </button>
              <div className="ws-nav-section-items" id="ws-nav-explore">
                <a href="#/subscriptions" title={t('nav.subscriptions')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('subscriptions'); }}
                   className={view === 'subscriptions' ? 'on' : ''}>
                  <Repeat size={16}/> <span>{t('nav.subscriptions')}</span>
                </a>
                <a href="#/projection" title={t('nav.projection')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('projection'); }}
                   className={view === 'projection' ? 'on' : ''}>
                  <LineChartIcon size={16}/> <span>{t('nav.projection')}</span>
                </a>
                <a href="#/dca" title={t('nav.dca')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('dca'); }}
                   className={view === 'dca' ? 'on' : ''}>
                  <TrendingUp size={16}/> <span>{t('nav.dca')}</span>
                </a>
                <a href="#/immo" title={t('nav.immo')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('immo'); }}
                   className={view === 'immo' ? 'on' : ''}>
                  <Home size={16}/> <span>{t('nav.immo')}</span>
                </a>
                <a href="#/tax" title={t('nav.tax')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('tax'); }}
                   className={view === 'tax' ? 'on' : ''}>
                  <Calculator size={16}/> <span>{t('nav.tax')}</span>
                </a>
              </div>
            </div>

            <div className={`ws-nav-section ws-nav-section--accounts ${navCollapsed.accounts ? 'is-collapsed' : ''}`}>
              <button type="button" className="ws-nav-group ws-nav-group-toggle"
                      onClick={() => toggleNavGroup('accounts')} aria-expanded={!navCollapsed.accounts}
                      aria-controls="ws-nav-accounts" aria-label={t('nav.group_accounts')}>
                <span className="ws-nav-group-label">{t('nav.group_accounts')}</span>
                <ChevronDown size={13} className="ws-nav-group-chev"/>
              </button>
              <div className="ws-nav-section-items" id="ws-nav-accounts">
                <button className="ws-account-add" onClick={() => setAddBankAccountStep('choice')}>
                  <Plus size={15}/><span>Ajouter un compte</span>
                </button>
                {(accounts || []).map(a => {
                  const balance = accountBalances?.[a.id];
                  return (
                    <button
                      key={a.id}
                      onClick={() => setDrawerAccount(a)}
                      className="ws-account-item"
                      title={a.name || a.bank}
                    >
                      <BankMark bank={a.bank || a.name || '?'} size={22}/>
                      <span className="ws-account-name">{a.name || a.bank}</span>
                      {Number.isFinite(balance) && !hideAmounts && (
                        <span className="ws-account-balance">
                          {fmtAmount(balance, 'card', { currency: a.currency || 'EUR' })}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ws-nav-section ws-nav-section--settings">
              <div className="ws-nav-group">
                <span className="ws-nav-group-label">{t('nav.group_config')}</span>
              </div>
              <div className="ws-nav-section-items">
                <a href="#/settings" title={t('nav.settings')}
                   onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('settings'); }}
                   className={view === 'settings' ? 'on' : ''}>
                  <Settings size={16}/> <span>{t('nav.settings')}</span>
                </a>
                {currentUser?.is_admin && (
                  <a href="#/admin"
                     onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; e.preventDefault(); setView('admin'); }}
                     className={view === 'admin' ? 'on' : ''}>
                    <Lock size={16}/> <span>Admin</span>
                  </a>
                )}
              </div>
            </div>
          </nav>

          {/* "Mes banques" section retiree 2026-05-21 — faisait doublon
              avec la section COMPTES existante (plus haut dans la nav).
              Le badge a ete migre vers BankMark dans COMPTES directement. */}

          <div className="ws-foot">
            <div className="ws-foot-actions">
              <ThemeToggle/>
              <LangButton/>
              <CurrencyButton baseCurrency={baseCurrency} setBaseCurrency={setBaseCurrency}/>
              <button className="ds-icon-btn" onClick={() => setHideAmounts(!hideAmounts)}
                      title={hideAmounts ? 'Afficher les montants' : 'Masquer les montants'}>
                {hideAmounts ? <EyeOff size={15}/> : <Eye size={15}/>}
              </button>
            </div>
            {currentUser && (
              <button
                className={`ws-user ${sidebarMenuOpen ? 'open' : ''}`}
                onClick={() => setSidebarMenuOpen(o => !o)}
                title={currentUser.email}
                aria-label={`${currentUser.full_name || currentUser.email} · ${t('nav.settings')}`}
                aria-expanded={sidebarMenuOpen}
                aria-haspopup="menu"
              >
                <div className="ws-user-avatar">
                  {(currentUser.full_name || currentUser.email || '?')[0].toUpperCase()}
                </div>
                <div className="ws-user-info">
                  <div className="ws-user-name">
                    {currentUser.full_name || currentUser.email.split('@')[0]}
                  </div>
                  <div className="ws-user-meta">
                    <span className="ws-plan-badge">{currentUser.plan || 'Gratuit'}</span>
                    <span className="ws-dsp2-badge" title="Open Banking DSP2 actif">DSP2</span>
                  </div>
                </div>
                <ChevronUp size={13} className={`ws-user-chev ${sidebarMenuOpen ? 'open' : ''}`}/>
              </button>
            )}
            {sidebarMenuOpen && (
              <>
                <div className="ws-popover-overlay" onClick={() => setSidebarMenuOpen(false)}/>
                <div className="ws-popover" role="menu">
                  <div className="ws-popover-eyebrow">{currentUser?.email}</div>
                  <button onClick={() => { setView('settings'); setSidebarMenuOpen(false); }} role="menuitem">
                    <Settings size={14}/>
                    <span>{t('nav.settings')}</span>
                  </button>
                  <div className="ws-popover-divider"/>
                  <button
                    onClick={() => { logout(); setSidebarMenuOpen(false); }}
                    className="ws-popover-danger"
                    role="menuitem"
                  >
                    <LogOut size={14}/>
                    <span>{t('nav.logout') || 'Déconnexion'}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </aside>

        <div className="app-main">
          {/* Mobile-only top bar (<1024px) */}
          <header className="app-header-mobile">
            <button ref={mobileMenuButtonRef} className="icon-btn hamburger-btn" onClick={() => setNavOpen(true)} title="Menu" aria-label="Menu">
              <Menu size={20}/>
            </button>
            <button type="button" className="brand" onClick={() => setView('dashboard')} aria-label={t('nav.dashboard')}>
              <Logo size={22} wordmark wordmarkSize={14} />
            </button>
            <div className="header-actions">
              <button className="icon-btn" onClick={() => setHideAmounts(!hideAmounts)} title="Masquer/afficher">
                {hideAmounts ? <EyeOff size={16}/> : <Eye size={16}/>}
              </button>
              <button className="ds-btn primary mob-icon-only" onClick={() => { setView('import'); setImportStep('upload'); }}
                      aria-label={t('nav.import')} title={t('nav.import')}>
                <Upload size={14}/> <span>{t('nav.import')}</span>
              </button>
            </div>
          </header>

          {members.length > 1 && (
            <div className="member-bar">
              <div className="member-tabs">
                <button className={`member-tab ${activeMemberId === 'all' ? 'active' : ''}`} onClick={() => setActiveMemberId('all')}>
                  <Users size={13}/> <span>Famille</span>
                </button>
                {members.map(m => (
                  <button key={m.id} className={`member-tab ${activeMemberId === m.id ? 'active' : ''}`} onClick={() => setActiveMemberId(m.id)}>
                    <span className="member-avatar" style={{ background: m.color }}>{m.name.charAt(0).toUpperCase()}</span>
                    <span>{m.name}</span>
                    {m.role === 'child' && <span className="role-badge">enfant</span>}
                  </button>
                ))}
              </div>
            </div>
          )}

          {duplicatePairs.length > 0 && !showDuplicates && !duplicatesDismissed && (
            <div className="duplicates-banner">
              <span>
                <strong>{duplicatePairs.length}</strong> doublon{duplicatePairs.length > 1 ? 's' : ''} détecté{duplicatePairs.length > 1 ? 's' : ''} dans votre patrimoine.
              </span>
              <div>
                <button className="ds-btn primary" onClick={() => setShowDuplicates(true)}>Examiner</button>
                <button className="link-btn" onClick={() => setDuplicatesDismissed(true)}>Ignorer</button>
              </div>
            </div>
          )}

          <main ref={contentRef} className="content">
          <Suspense fallback={<div className="chart-empty"><Loader2 size={24} className="spin"/><span>Chargement de la vue…</span></div>}>
        {view === 'dashboard' && (<>
          <Dashboard
            netWorth={netWorth} liquidWealth={liquidWealth} assetsValue={assetsValue} liabilitiesValue={liabilitiesValue}
            thisMonthStats={thisMonthStats} monthlyEvolution={monthlyEvolution}
            accounts={accounts}
            visibleAccounts={visibleAccounts} wealthAccounts={wealthAccounts} accountBalances={accountBalances}
            visibleAssets={visibleAssets} visibleAssetsAll={visibleAssetsAll} visibleLiabilities={visibleLiabilities}
            members={members} activeMemberId={activeMemberId}
            transactions={visibleTransactions} categories={categories} fmt={fmt}
            memberShare={memberShare} liabilityShare={liabilityShare} categoryAnalysis={categoryAnalysis}
            anomalies={anomalies} cashflowProjection={cashflowProjection}
            goals={goals} budgets={budgets} wealthHistory={wealthHistory}
            recurringGroups={recurringGroups} currentMonth={currentMonth}
            transferIds={transferIds} transferPairs={transferPairs}
            setView={setView}
            onAccountClick={(a) => setDrawerAccount(a)}
            onAddAccount={() => setShowAddAccount(true)}
            onSyncAll={syncAllBankAccounts}
            hasConnections={bankConnections.length > 0}
            baseCurrency={baseCurrency} rates={rates}
            currentUser={currentUser}
            bankConnections={bankConnections}
            coachPanel={onboarded ? (
              <AIInsights
                snapshot={insightsSnapshot}
                scope={activeMemberId || 'all'}
                hasData={visibleTransactions.length > 0 || netWorth !== 0}
                scopeLabel={activeMemberId && activeMemberId !== 'all' ? (activeMember?.name || null) : null}
              />
            ) : null}
            onReviewTransactions={() => { setTxInitialReviewMode('review'); setView('transactions'); }}
            onOpenBankSettings={() => { setSettingsFocus('banks'); setView('settings'); }}
            setupSteps={setupSteps}
            onOpenSetup={(section) => { setSettingsFocus(section || 'overview'); setView('settings'); }}
          />
        </>)}
        {['monthly','cashflow'].includes(view) && (
          <div className="monthly-hub">
            <nav className="hub-tabs" aria-label="Budget et flux">
              <button
                type="button"
                className={view === 'monthly' ? 'active' : ''}
                aria-current={view === 'monthly' ? 'page' : undefined}
                onClick={() => setView('monthly')}
              >
                <Calendar size={15}/> Budget mensuel
              </button>
              <button
                type="button"
                className={view === 'cashflow' ? 'active' : ''}
                aria-current={view === 'cashflow' ? 'page' : undefined}
                onClick={() => setView('cashflow')}
              >
                <Activity size={15}/> Flux d’argent
              </button>
            </nav>
            {view === 'monthly' && (
              <Monthly
                transactions={visibleTransactions} accounts={accounts} categories={categories} members={members}
                recurringIds={recurringIds} recurringGroups={recurringGroups}
                monthlyEvolution={monthlyEvolution} thisMonthStats={thisMonthStats}
                anomalies={anomalies}
                categoryAnalysis={categoryAnalysis}
                categoryMonthly={categoryMonthly}
                budgets={budgets} setBudget={setBudget}
                fixedCharges={fixedCharges} saveFixedCharge={saveFixedCharge} deleteFixedCharge={deleteFixedCharge}
                refMonth={refMonth} saveRefMonth={saveRefMonth}
                refMonthScope={refMonthScope}
                activeMember={activeMember} activeMemberId={activeMemberId}
                transferIds={transferIds}
                jointContribIds={jointContribIds}
                memberShare={memberShare}
                currentMonth={currentMonth} fmt={fmt}
                onOpenSubscriptions={() => setView('subscriptions')}
                onOpenTransactions={() => setView('transactions')}
              />
            )}
            {view === 'cashflow' && (
              <Cashflow
                transactions={visibleTransactions} categories={categories} accounts={accounts}
                memberShare={memberShare} fmt={fmt} currentMonth={currentMonth} transferIds={transferIds}
                jointContribIds={jointContribIds} isHouseholdScope={activeMemberId === 'all'}
                incomeShiftSettings={incomeShiftSettings}
              />
            )}
          </div>
        )}
        {view === 'tax' && (
          <Suspense fallback={<div className="chart-empty"><Calculator size={28}/><span>Chargement du simulateur…</span></div>}>
            <TaxSimulator transactions={visibleTransactions} />
          </Suspense>
        )}
        {view === 'dca' && (
          <DCAView
            accounts={accounts} members={members}
            dcaPlans={dcaPlans} onPlansChange={setDcaPlans}
            currentUserEmail={currentUser?.email}
          />
        )}
        {view === 'subscriptions' && (
          <SubscriptionsView
            /* Vue Famille = tout ce que paie le foyer (pas seulement le
               compte joint) : un Netflix réglé sur un compte perso reste
               un abonnement de la famille. */
            transactions={activeMemberId === 'all' ? transactions : visibleTransactions} categories={categories} fmt={fmt}
            transferIds={activeMemberId === 'all' ? householdTransfers.ids : transferIds}
            onGoTransactions={() => setView('transactions')}
          />
        )}
        {view === 'projection' && (
          <Projection
            accounts={accounts} accountBalances={accountBalances}
            liabilities={liabilities} fixedCharges={fixedCharges}
            dcaPlans={dcaPlans} plannedEvents={plannedEvents}
            savePlannedEvent={savePlannedEvent} deletePlannedEvent={deletePlannedEvent}
            categories={categories} members={members}
            fmt={fmt} currentMonth={currentMonth}
          />
        )}
        {view === 'immo' && (
          <ImmoSimulator
            fmt={fmt}
            monthlyIncome={thisMonthStats?.income || 0}
            monthlyCharges={0}
          />
        )}
        {view === 'wealth' && (
          <Wealth
            assets={assets} liabilities={liabilities} members={members} activeMemberId={activeMemberId}
            visibleAssets={visibleAssets} visibleLiabilities={visibleLiabilities}
            accounts={accounts} accountBalances={accountBalances}
            transactions={visibleTransactions}
            saveAsset={saveAsset} deleteAsset={deleteAsset}
            saveLiability={saveLiability} deleteLiability={deleteLiability}
            memberShare={memberShare} fmt={fmt}
            wealthHistory={wealthHistory}
            liquidWealth={liquidWealth}
            onOpenAddWizard={() => setShowAddAccount(true)}
            reload={reloadAll}
            seededNewItem={seededNewItem}
            onSeededConsumed={() => setSeededNewItem(null)}
            demoMode={demoMode}
          />
        )}
        {view === 'transactions' && (
          <Transactions
            transactions={visibleTransactions} accounts={accounts} categories={categories}
            members={members} customRules={customRules}
            recurringIds={recurringIds} toggleRecurring={toggleRecurring}
            transferIds={transferIds} setTransferOverride={setTransferOverride}
            lookThrough={lookThrough}
            onCategorizeGroup={categorizeMerchantGroup}
            updateCategory={updateTransactionCategory} updateTags={updateTransactionTags} deleteTransaction={deleteTransaction} createTransaction={createTransaction} fmt={fmt}
            initialAccountFilter={txInitialAccountFilter}
            onConsumeInitialFilter={() => setTxInitialAccountFilter(null)}
            onCategorizeAI={categorizeViaServerAI}
            aiCatRunning={aiCatRunning}
            aiCatSummary={aiCatSummary}
            onOpenAiPrompt={() => setShowAiPromptModal(true)}
            onAfterSync={handleAfterSync}
            initialReviewMode={txInitialReviewMode}
            onConsumeInitialReviewMode={() => setTxInitialReviewMode(null)}
            onMarkReviewed={markTransactionsReviewed}
          />
        )}
        {view === 'settings' && (
          <SettingsView
            members={members} accounts={accounts} accountBalances={accountBalances}
            saveMember={saveMember} deleteMember={deleteMember}
            deleteAccount={deleteAccount}
            updateAccount={updateAccount}
            mergeAccounts={mergeAccounts}
            /* Réglages = tout le foyer : tous les comptes y sont listés, il
               leur faut donc toutes les opérations (sinon un compte hors du
               périmètre affiché apparaissait « Pas de transactions »). */
            transactions={transactions}
            transferIds={transferIds}
            updateTags={updateTransactionTags}
            setTransferOverride={setTransferOverride}
            exportData={exportData} importData={importData} resetAllData={resetAllData}
            bankConnections={bankConnections}
            syncBankConnection={syncBankConnection}
            deleteBankConnection={deleteBankConnection}
            categories={categories}
            showToast={showToast}
            onCategoryCreated={(apiCat) => {
              if (!apiCat) return;
              const mapped = categoryFromApi(apiCat);
              setCategories(prev => {
                if (prev.some(c => c.id === mapped.id)) return prev;
                return [...prev, mapped];
              });
            }}
            onCategoryUpdated={(apiCat) => {
              if (!apiCat) return;
              const mapped = categoryFromApi(apiCat);
              setCategories(prev => prev.map(category => category.id === mapped.id ? mapped : category));
            }}
            onCategoryDeleted={(slug) => {
              setCategories(prev => prev.filter(c => c.id !== slug && c.parent !== slug));
            }}
            reloadCategories={async () => {
              try {
                const list = await api.categories.list();
                if (Array.isArray(list)) setCategories(list.map(categoryFromApi));
              } catch (err) { showToast(t('toasts.loadError', { message: err.message }), 'error'); }
            }}
            fmt={fmt}
            baseCurrency={baseCurrency} setBaseCurrency={setBaseCurrency}
            rates={rates} ratesDate={ratesDate}
            currentUser={currentUser}
            onImport={() => { setView('import'); setImportStep('upload'); }}
            recategorizeUncategorized={recategorizeUncategorized}
            recategorizeTransfers={recategorizeTransfers}
            demoMode={demoMode}
            initialFocus={settingsFocus}
            onConsumeInitialFocus={() => setSettingsFocus(null)}
          />
        )}
        {view === 'admin' && currentUser?.is_admin && (
          <Admin />
        )}
        {view === 'import' && (
          <ImportFlow
            step={importStep} parsedData={parsedData} mapping={currentMapping} setMapping={setCurrentMapping}
            account={importAccount} setAccount={setImportAccount} preview={importPreview}
            categories={categories} members={members} existingAccounts={accounts}
            knownMappings={columnMappings} detectedBank={detectedBank}
            handleFileUpload={handleFileUpload} proceedToAccountStep={proceedToAccountStep}
            proceedToPreview={proceedToPreview} confirmImport={confirmImport} cancelImport={cancelImport}
            setStep={setImportStep} fmt={fmt}
            aiCategorizing={aiCategorizing} importing={importing}
          />
        )}
          </Suspense>
          </main>
        </div>
      </div>

      {/* Mobile nav drawer — slide in from left */}
      {navOpen && (
        <div className="nav-drawer-overlay" onClick={() => setNavOpen(false)}>
          <aside className="nav-drawer" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Navigation principale">
            <div className="nav-drawer-header">
              <div className="sidebar-brand" style={{padding:'0 0 0 4px', cursor:'default'}}>
                <Logo size={22} wordmark wordmarkSize={14} />
              </div>
              <button ref={mobileMenuCloseRef} className="icon-btn" onClick={() => setNavOpen(false)}
                      aria-label={t('actions.close')} title={t('actions.close')}><X size={18}/></button>
            </div>
            <nav className="sidebar-nav" style={{flex:1}}>
              <div className="sidebar-section">Essentiel</div>
              {[
                { v: 'dashboard', icon: <Activity size={16}/>, label: t('nav.dashboard') },
                { v: 'transactions', icon: <ArrowUpDown size={16}/>, label: t('nav.transactions') },
                { v: 'monthly',   icon: <Calendar size={16}/>,  label: t('nav.monthly'), badge: budgetsOverCount },
                { v: 'wealth',    icon: <Landmark size={16}/>,  label: t('nav.wealth') },
              ].map(({ v, icon, label, badge }) => (
                <button key={v}
                  className={view === v || (v === 'monthly' && ['monthly','cashflow'].includes(view)) ? 'active' : ''}
                  onClick={() => { setView(v); setNavOpen(false); }}>
                  {icon} <span>{label}</span>
                  {badge > 0 && <span className="nav-alert-dot">{badge}</span>}
                </button>
              ))}
              <div className="sidebar-section">Explorer</div>
              {[
                { v: 'subscriptions', icon: <Repeat size={16}/>, label: 'Abonnements' },
                { v: 'projection', icon: <LineChartIcon size={16}/>, label: t('nav.projection') },
                { v: 'dca', icon: <TrendingUp size={16}/>, label: t('nav.dca') },
                { v: 'immo', icon: <Home size={16}/>, label: t('nav.immo') },
                { v: 'tax',       icon: <Calculator size={16}/>, label: t('nav.tax') },
                { v: 'settings',  icon: <Settings size={16}/>,  label: t('nav.settings') },
              ].map(({ v, icon, label, badge }) => (
                <button key={v}
                  className={view === v || (v === 'monthly' && ['monthly','cashflow'].includes(view)) ? 'active' : ''}
                  onClick={() => { setView(v); setNavOpen(false); }}>
                  {icon} <span>{label}</span>
                  {badge > 0 && <span className="nav-alert-dot">{badge}</span>}
                </button>
              ))}
            </nav>
            <div className="nav-drawer-footer">
              {currentUser && (
                <div className="sidebar-user">
                  <div className="sidebar-user-avatar">{(currentUser.full_name || currentUser.email || '?')[0].toUpperCase()}</div>
                  <div className="sidebar-user-info">
                    <div className="sidebar-user-name">{currentUser.full_name || currentUser.email}</div>
                    <div className="sidebar-user-email">{currentUser.email}</div>
                  </div>
                </div>
              )}
              <div style={{display:'flex', gap:6, marginTop:8}}>
                <LangButton />
                <button className="icon-btn" onClick={() => { setHideAmounts(!hideAmounts); }} title="Masquer/afficher">{hideAmounts ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
                <button className="icon-btn" onClick={logout} title="Déconnexion"><LogOut size={16}/></button>
              </div>
            </div>
          </aside>
        </div>
      )}


      {/* Mobile bottom nav (<768px) — fixed bottom bar, 5 items max */}
      <nav className="bottom-nav">
        <button onClick={() => setView('dashboard')} className={view === 'dashboard' ? 'active' : ''}><Activity size={18}/> <span>{t('nav.dashboard')}</span></button>
        <button onClick={() => setView('transactions')} className={view === 'transactions' ? 'active' : ''}><ArrowUpDown size={18}/> <span>{t('nav.transactionsShort')}</span></button>
        <button onClick={() => setView('monthly')} className={['monthly','cashflow'].includes(view) ? 'active' : ''}>
          <Calendar size={18}/> <span>{t('nav.monthlyShort')}</span>
          {budgetsOverCount > 0 && <span className="nav-alert-dot">{budgetsOverCount}</span>}
        </button>
        <button onClick={() => setView('wealth')} className={view === 'wealth' ? 'active' : ''}><Landmark size={18}/> <span>{t('nav.wealth')}</span></button>
        <button onClick={() => setView('settings')} className={view === 'settings' ? 'active' : ''}><Settings size={18}/> <span>{t('nav.settings')}</span></button>
      </nav>

      {editingMember && (
        <MemberEditor
          member={editingMember}
          onSave={async (m) => { await saveMember(m); setEditingMember(null); }}
          onCancel={() => setEditingMember(null)}
        />
      )}

      {drawerAccount && (
        <AccountDrawer
          account={drawerAccount}
          transactions={transactions}
          members={members}
          accountBalance={accountBalances[drawerAccount.id] || 0}
          fmt={fmt}
          onClose={() => setDrawerAccount(null)}
          onSeeAll={(accountId) => {
            setDrawerAccount(null);
            setTxInitialAccountFilter(accountId);
            setView('transactions');
          }}
        />
      )}

      {showDuplicates && (
        <DuplicateMergeModal
          pairs={duplicatePairs}
          fmt={fmt}
          onMerge={async (pair, keep) => {
            const toDelete = keep === 'keep-account' ? pair.assetItem : pair.accountItem;
            try {
              await api.wealth.delete(toDelete);
              await reloadAll();
            } catch (err) {
              console.error('Failed to merge duplicate:', err);
            }
          }}
          onSkip={(_pair) => { /* placeholder — could persist a "skip" marker later */ }}
          onClose={() => { setShowDuplicates(false); setDuplicatesDismissed(true); }}
        />
      )}

      <CreateRuleModal
        open={!!ruleModal}
        suggested={ruleModal?.suggested || ''}
        categories={categories}
        initialCategoryId={ruleModal?.categoryId || ''}
        matchCount={countRuleMatches}
        onConfirm={applyRule}
        onClose={() => setRuleModal(null)}
      />

      <AiPromptModal
        open={showAiPromptModal}
        transactions={visibleTransactions}
        categories={categories}
        accounts={accounts}
        onApply={applyAiCategorizations}
        onClose={() => setShowAiPromptModal(false)}
      />


      {showAddAccount && (
        <AddWealthModal
          onPickType={({ category, subtype }) => {
            setShowAddAccount(false);
            // Un compte courant / livret saisi à la main est un VRAI compte
            // bancaire (solde, transactions, cashflow, sidebar) — pas un
            // actif générique « Autre actif ». On route vers le formulaire
            // compte manuel existant. Avant : l'user choisissait « Compte
            // courant » et tombait sur l'éditeur Or/art/SCPI.
            if (category === 'liquidites' && (subtype === 'compte_courant' || subtype === 'livret')) {
              setAddBankAccountStep('manual');
              return;
            }
            // Mode manuel: l'éditeur canonique 5-step (LiabilityEditor /
            // RealEstateEditor / SimpleAssetEditor) prend le relais côté
            // vue Patrimoine pour capturer toutes les infos d'un coup.
            setSeededNewItem({ category, subtype });
            // Bascule en vue Patrimoine si on n'y est pas déjà.
            if (view !== 'wealth') setView('wealth');
          }}
          onConnectBank={() => {
            setShowAddAccount(false);
            setShowBankConnect(true);
          }}
          onClose={() => setShowAddAccount(false)}
        />
      )}

      {/* Connexion bancaire DSP2 — UN SEUL composant partout (2026-07-04) :
          le BankConnectModal moderne (logos, recherche, états d'attente).
          L'ancien step "bank-list" d'AddAccountModal (liste brute sans logos)
          est retiré — feedback user : « vue pas au niveau ». */}
      {showBankConnect && (
        <BankConnectModal onClose={() => setShowBankConnect(false)}/>
      )}

      {/* Bouton + sidebar (section Comptes) -> modal compte bancaire avec
          choix DSP2 / manuel / CSV. Le choix DSP2 ouvre le BankConnectModal
          unifié ci-dessus. */}
      {addBankAccountStep && (
        <AddAccountModal
          members={members}
          onSave={async (fields) => {
            await createAccount(fields);
            setAddBankAccountStep(null);
          }}
          onClose={() => setAddBankAccountStep(null)}
          onImportCsv={() => { setView('import'); setImportStep('upload'); }}
          onOpenBankConnect={() => { setAddBankAccountStep(null); setShowBankConnect(true); }}
          initialStep={addBankAccountStep}
        />
      )}

      {/* Mode Presentation — overlay z-index 9000+, controlled par demoTourActive.
          Trigger : user menu OR â‡§âŒ˜P. Le composant navigue lui-meme via setView. */}
      <DemoTour
        active={demoTourActive}
        onExit={() => setDemoTourActive(false)}
        setView={setView}
      />
    </div>
    </HideAmountsContext.Provider>
    </CurrencyContext.Provider>
  );
}

// ============================================================================
// AddAccountModal — Finary-style multi-step: choice → bank flow OR manual form
// ============================================================================
const ACCOUNT_TYPES = [
  { value: 'checking',     label: 'Compte courant',   role: 'principal',      hint: 'Revenus et dépenses du quotidien comptabilisés dans le cashflow.' },
  { value: 'savings',      label: 'Livret / Épargne', role: 'epargne',        hint: 'Hors cashflow mensuel — solde inclus dans le patrimoine.' },
  { value: 'investment',   label: 'PEA / CTO / AV',  role: 'investissement', hint: 'Hors cashflow mensuel — valorisation incluse dans le patrimoine.' },
  { value: 'joint',        label: 'Compte joint',     role: 'principal',      hint: 'Revenus et dépenses partagés comptabilisés dans le cashflow.' },
  { value: 'professional', label: 'Professionnel',    role: 'professionnel',  hint: 'Entièrement exclu du patrimoine personnel et du cashflow.' },
];

function AddAccountModal({ members = [], onSave, onClose, onImportCsv, onOpenBankConnect, initialStep = 'choice' }) {
  // steps: 'choice' | 'manual' — la connexion DSP2 vit dans le BankConnectModal
  // unifié (logos, recherche, états d'attente) ouvert via onOpenBankConnect.
  // L'ancien step 'bank-list' (liste brute sans logos) est retiré (2026-07-04).
  const [step, setStep] = useState(initialStep === 'bank-list' ? 'choice' : initialStep);

  // --- manual form state ---
  const [form, setForm] = useState({
    name: '', bank: '', type: 'checking', initialBalance: '', memberIds: [], currency: 'EUR',
  });
  const [saving, setSaving] = useState(false);

  const setField = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const toggleMember = (id) =>
    setForm(f => ({
      ...f,
      memberIds: f.memberIds.includes(id) ? f.memberIds.filter(x => x !== id) : [...f.memberIds, id],
    }));

  // Manual form submit
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    const typeToRole = {
      checking: 'principal', savings: 'epargne', investment: 'investissement',
      joint: 'principal', professional: 'professionnel',
    };
    const role = typeToRole[form.type] || 'principal';
    await onSave({ ...form, role, initialBalance: parseFloat(form.initialBalance) || 0 });
    setSaving(false);
  };

  const titles = {
    'choice': 'Ajouter un compte',
    'manual': 'Compte manuel',
  };

  const backStep = {
    'manual': 'choice',
  };

  return (
    <ResponsiveModal open={true} onClose={onClose} className="add-account-modal" title={titles[step]}>
        <div className="modal-header">
          {backStep[step] && (
            <button className="icon-btn" onClick={() => setStep(backStep[step])} style={{ marginRight: 6 }}>
              <ChevronLeft size={18}/>
            </button>
          )}
          <h2 style={{ flex: 1 }}>{titles[step]}</h2>
          <button className="icon-btn" onClick={onClose}><X size={18}/></button>
        </div>

        {/* â”€â”€ STEP 1: CHOICE â”€â”€ */}
        {step === 'choice' && (
          <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 4px' }}>
              Comment souhaitez-vous ajouter ce compte ?
            </p>

            {/* Bank connect card — délègue au BankConnectModal unifié */}
            <button
              onClick={() => { onClose(); onOpenBankConnect && onOpenBankConnect(); }}
              style={{
                display: 'flex', alignItems: 'center', gap: 16, padding: '18px 20px',
                background: 'var(--bg-elevated, var(--bg-card))',
                border: '1px solid var(--border)',
                borderRadius: 12, cursor: 'pointer', textAlign: 'left', width: '100%',
                transition: 'border-color .15s, background .15s', fontFamily: 'inherit',
              }}
              onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--primary)'}
              onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--border)'}
            >
              <span style={{
                width: 44, height: 44, borderRadius: 10, flexShrink: 0,
                background: 'var(--primary-soft, rgba(197,165,114,.12))',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: 'var(--primary)',
              }}>
                <Cloud size={22}/>
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-primary)', marginBottom: 3 }}>
                  Connecter ma banque
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                  Synchronisation automatique par open banking (DSP2). Vos identifiants restent sur le site de votre banque.
                </div>
              </div>
              <ChevronRight size={16} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}/>
            </button>

            {/* Manual card */}
            <button
              onClick={() => setStep('manual')}
              style={{
                display: 'flex', alignItems: 'center', gap: 16, padding: '18px 20px',
                background: 'var(--bg-elevated, var(--bg-card))',
                border: '1px solid var(--border)',
                borderRadius: 12, cursor: 'pointer', textAlign: 'left', width: '100%',
                transition: 'border-color .15s', fontFamily: 'inherit',
              }}
              onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--primary)'}
              onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--border)'}
            >
              <span style={{
                width: 44, height: 44, borderRadius: 10, flexShrink: 0,
                background: 'rgba(139,138,133,.10)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: 'var(--text-secondary)',
              }}>
                <Edit3 size={22}/>
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-primary)', marginBottom: 3 }}>
                  Ajouter manuellement
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                  Saisissez le solde et les transactions à la main. Idéal pour les livrets, espèces ou comptes étrangers.
                </div>
              </div>
              <ChevronRight size={16} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}/>
            </button>

            {/* CSV import card — affichee uniquement si la prop onImportCsv
                est fournie (sidebar context). Pas affichee depuis Dashboard
                "Nouveau compte" qui ne propage pas ce callback. */}
            {onImportCsv && (
              <button
                onClick={() => { onClose(); onImportCsv(); }}
                style={{
                  display: 'flex', alignItems: 'center', gap: 16, padding: '18px 20px',
                  background: 'var(--bg-elevated, var(--bg-card))',
                  border: '1px solid var(--border)',
                  borderRadius: 12, cursor: 'pointer', textAlign: 'left', width: '100%',
                  transition: 'border-color .15s', fontFamily: 'inherit',
                }}
                onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--primary)'}
                onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--border)'}
              >
                <span style={{
                  width: 44, height: 44, borderRadius: 10, flexShrink: 0,
                  background: 'rgba(139,138,133,.10)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: 'var(--text-secondary)',
                }}>
                  <FileUp size={22}/>
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-primary)', marginBottom: 3 }}>
                    Importer un CSV
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                    Importez l'historique d'une banque non compatible DSP2 depuis un fichier exporté.
                  </div>
                </div>
                <ChevronRight size={16} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}/>
              </button>
            )}

            <div style={{ marginTop: 4 }}>
              <button className="ds-btn" style={{ width: '100%' }} onClick={onClose}>Annuler</button>
            </div>
          </div>
        )}

        {/* ── STEP 2: MANUAL FORM ── (la connexion DSP2 vit dans BankConnectModal) */}
        {step === 'manual' && (
          <form onSubmit={handleSubmit}>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label className="form-label">Nom du compte *</label>
                <input className="form-input" placeholder="ex: Compte courant BNP" value={form.name}
                  onChange={e => setField('name', e.target.value)} autoFocus required/>
              </div>
              <div>
                <label className="form-label">Banque</label>
                <input className="form-input" placeholder="ex: BNP Paribas" value={form.bank}
                  onChange={e => setField('bank', e.target.value)}/>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label className="form-label">Type</label>
                  <Combobox
                    value={form.type}
                    onChange={val => setField('type', val)}
                    options={ACCOUNT_TYPES.map(t => ({ value: t.value, label: t.label }))}
                  />
                  {(() => {
                    const t = ACCOUNT_TYPES.find(t => t.value === form.type);
                    if (!t) return null;
                    return (
                      <p style={{ margin: '5px 0 0', fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.4 }}>
                        <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{ACCOUNT_ROLES[t.role]?.label}</span>
                        {' '}— {t.hint}
                      </p>
                    );
                  })()}
                </div>
                <div>
                  <label className="form-label">Devise</label>
                  <Combobox
                    value={form.currency}
                    onChange={val => setField('currency', val)}
                    options={[
                      { value: 'EUR', label: 'EUR — Euro',           icon: '🇪🇺' },
                      { value: 'USD', label: 'USD — Dollar US',      icon: '🇺🇸' },
                      { value: 'GBP', label: 'GBP — Livre sterling', icon: '🇬🇧' },
                      { value: 'CHF', label: 'CHF — Franc suisse',   icon: '🇨🇭' },
                    ]}
                  />
                </div>
              </div>
              <div>
                <label className="form-label">Solde initial ({form.currency})</label>
                <input className="form-input" type="number" step="0.01" placeholder="0,00"
                  value={form.initialBalance} onChange={e => setField('initialBalance', e.target.value)}/>
              </div>
              {members.length > 0 && (
                <div>
                  <label className="form-label">Titulaire(s)</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                    {members.map(m => (
                      <button key={m.id} type="button" onClick={() => toggleMember(m.id)}
                        style={{
                          padding: '5px 12px', borderRadius: 20, fontSize: 13, cursor: 'pointer',
                          border: `1px solid ${form.memberIds.includes(m.id) ? 'var(--primary)' : 'var(--border)'}`,
                          background: form.memberIds.includes(m.id) ? 'var(--primary-soft)' : 'var(--bg-card)',
                          color: form.memberIds.includes(m.id) ? 'var(--primary-text)' : 'var(--text-primary)',
                          fontFamily: 'inherit',
                        }}>
                        {m.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="ds-btn" onClick={onClose}>Annuler</button>
              <button type="submit" className="ds-btn primary" disabled={saving || !form.name.trim()}>
                {saving ? 'Enregistrement…' : 'Créer le compte'}
              </button>
            </div>
          </form>
        )}
    </ResponsiveModal>
  );
}
