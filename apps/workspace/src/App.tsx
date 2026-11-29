import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  FileCode2,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  Home,
  Lock,
  Menu,
  MessageSquareLock,
  Moon,
  ScanEye,
  Shield,
  Sun,
  Waypoints,
  X,
  LogOut,
} from 'lucide-react';
import type {
  AuditEntry,
  ChatMessage,
  Language,
  TelemetryStats,
  WorkspaceTab,
} from './types/privacy';
import { useEncryptedVault } from './hooks/useEncryptedVault';
import { createRandomId, safeStorageGet, safeStorageSet } from './lib/browserUtils';
import { getCopy } from './lib/i18n';
import { LocalLogin } from './components/LocalLogin';
import { OverviewWorkspace } from './components/OverviewWorkspace';
import { OnboardingTutorialModal } from './components/OnboardingTutorialModal';
import { PasscodeLockScreen, type LockScreenMode } from './components/PasscodeLockScreen';
import { WorkspaceErrorBoundary } from './components/WorkspaceErrorBoundary';

const workspaceLoaders: Partial<Record<WorkspaceTab, () => Promise<unknown>>> = {
  vault: () => import('./components/VaultWorkspace'),
  forms: () => import('./components/FormFillerWorkspace'),
  redactor: () => import('./components/RedactorWorkspace'),
  pdf: () => import('./components/PdfWorkspace'),
  chat: () => import('./components/PolicyChatWorkspace'),
  proxy: () => import('./components/CloudProxyWorkspace'),
  export: () => import('./components/ExportAuditWorkspace'),
  help: () => import('./components/HelpWorkspace'),
};

const prefetchedTabs = new Set<WorkspaceTab>();
function prefetchWorkspace(tab: WorkspaceTab) {
  if (prefetchedTabs.has(tab)) return;
  const loader = workspaceLoaders[tab];
  if (!loader) return;
  prefetchedTabs.add(tab);
  void loader().catch(() => {
    prefetchedTabs.delete(tab);
  });
}

const VaultWorkspace = lazy(() =>
  import('./components/VaultWorkspace').then((m) => ({ default: m.VaultWorkspace }))
);
const FormFillerWorkspace = lazy(() =>
  import('./components/FormFillerWorkspace').then((m) => ({ default: m.FormFillerWorkspace }))
);
const RedactorWorkspace = lazy(() =>
  import('./components/RedactorWorkspace').then((m) => ({ default: m.RedactorWorkspace }))
);
const PdfWorkspace = lazy(() => import('./components/PdfWorkspace'));
const PolicyChatWorkspace = lazy(() =>
  import('./components/PolicyChatWorkspace').then((m) => ({ default: m.PolicyChatWorkspace }))
);
const CloudProxyWorkspace = lazy(() =>
  import('./components/CloudProxyWorkspace').then((m) => ({ default: m.CloudProxyWorkspace }))
);
const ExportAuditWorkspace = lazy(() =>
  import('./components/ExportAuditWorkspace').then((m) => ({ default: m.ExportAuditWorkspace }))
);
const HelpWorkspace = lazy(() =>
  import('./components/HelpWorkspace').then((m) => ({ default: m.HelpWorkspace }))
);

const STORAGE_LANG_KEY = 'privacyguard_workspace_lang_v1';
const STORAGE_THEME_KEY = 'privacyguard_workspace_theme_v1';
const STORAGE_TUTORIAL_SEEN_KEY = 'privacyguard_tutorial_seen_v1';

export default function App() {
  const [lang, setLang] = useState<Language>(() => {
    const saved = safeStorageGet(STORAGE_LANG_KEY);
    return saved === 'en' ? 'en' : 'de';
  });

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = safeStorageGet(STORAGE_THEME_KEY);
    return saved === 'light' ? 'light' : 'dark';
  });

  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const endSession = useCallback(() => setSessionToken(null), []);
  const toggleTheme = () => setTheme((current) => current === 'dark' ? 'light' : 'dark');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    safeStorageSet(STORAGE_THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    safeStorageSet(STORAGE_LANG_KEY, lang);
  }, [lang]);

  if (!sessionToken) {
    return <LocalLogin lang={lang} theme={theme} onChangeLang={setLang} onToggleTheme={toggleTheme} onLogin={setSessionToken} />;
  }

  return <Workspace lang={lang} setLang={setLang} theme={theme} toggleTheme={toggleTheme} sessionToken={sessionToken} onLogout={endSession} />;
}

interface WorkspaceProps {
  lang: Language;
  setLang: (language: Language) => void;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  sessionToken: string;
  onLogout: () => void;
}

function Workspace({ lang, setLang, theme, toggleTheme, sessionToken, onLogout }: WorkspaceProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [isScrolledMobile, setIsScrolledMobile] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [tutorialOpen, setTutorialOpen] = useState<boolean>(
    () => safeStorageGet(STORAGE_TUTORIAL_SEEN_KEY) !== '1'
  );
  const mainRef = useRef<HTMLElement>(null);

  const handleCloseTutorial = useCallback(() => {
    setTutorialOpen(false);
    safeStorageSet(STORAGE_TUTORIAL_SEEN_KEY, '1');
  }, []);

  // Audit log stays strictly in volatile RAM for the current session
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [approvedAskKeys, setApprovedAskKeys] = useState<string[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetryStats>({
    cloudBytesSent: 0,
    lastLatencyMs: null,
    blockedCount: 0,
  });

  const recordTelemetryEvent = useCallback(
    (
      module: WorkspaceTab,
      args: {
        action: string;
        details: string;
        bytesSent: number;
        latencyMs: number;
        blockedCount: number;
      }
    ) => {
      setTelemetry((prev) => ({
        cloudBytesSent: prev.cloudBytesSent + args.bytesSent,
        lastLatencyMs: args.latencyMs,
        blockedCount: prev.blockedCount + args.blockedCount,
      }));

      const entry: AuditEntry = {
        id: createRandomId('audit'),
        timestamp: new Date().toLocaleTimeString(),
        module,
        action: args.action,
        details: args.details,
        bytesSent: args.bytesSent,
        latencyMs: args.latencyMs,
        blockedCount: args.blockedCount,
      };

      setAuditLog((prev) => [entry, ...prev].slice(0, 100));
    },
    []
  );

  const clearVolatileChat = useCallback(() => {
    setApprovedAskKeys([]);
    setChatMessages([]);
  }, []);

  const clearAllSessionState = useCallback(() => {
    setAuditLog([]);
    setChatMessages([]);
    setApprovedAskKeys([]);
    setTelemetry({ cloudBytesSent: 0, lastLatencyMs: null, blockedCount: 0 });
  }, []);

  const vault = useEncryptedVault({
    lang,
    onProfileSwitched: clearVolatileChat,
    onSessionCleared: clearAllSessionState,
    onTelemetryEvent: recordTelemetryEvent,
  });

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      if (y > 88) {
        setIsScrolledMobile(true);
      } else if (y < 24) {
        setIsScrolledMobile(false);
        setMobileMenuOpen(false);
      }
    };
    const onResize = () => {
      if (window.innerWidth >= 1024) {
        setMobileMenuOpen(false);
        setIsScrolledMobile(false);
      }
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Warm core local workspaces during browser idle time for 0ms tab switches on desktop & mobile
  useEffect(() => {
    if (vault.showLockScreen) return;
    const warmCore = () => {
      prefetchWorkspace('vault');
      prefetchWorkspace('forms');
      prefetchWorkspace('redactor');
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(warmCore, { timeout: 2500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(warmCore, 1200);
    return () => window.clearTimeout(timer);
  }, [vault.showLockScreen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const t = getCopy(lang);

  const handleLockWithMenuClose = useCallback(() => {
    setMobileMenuOpen(false);
    vault.handleLockNow();
  }, [vault]);

  const mainNavItems: Array<{
    id: WorkspaceTab;
    label: string;
    channel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', label: t.nav.overview, channel: '#start', icon: Home },
    { id: 'vault', label: t.nav.vault, channel: '#vault', icon: Shield },
    { id: 'forms', label: t.nav.forms, channel: '#forms', icon: FileSpreadsheet },
    { id: 'redactor', label: t.nav.redactor, channel: '#redactor', icon: ScanEye },
    { id: 'pdf', label: t.nav.pdf, channel: '#pdf', icon: FileText },
    { id: 'chat', label: t.nav.chat, channel: '#chat', icon: MessageSquareLock },
  ];

  const advancedNavItems: Array<{
    id: WorkspaceTab;
    label: string;
    channel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'proxy', label: t.nav.proxy, channel: '#proxy', icon: Waypoints },
    { id: 'export', label: t.nav.export, channel: '#export', icon: FileCode2 },
  ];

  const helpNavItem: (typeof mainNavItems)[number] = {
    id: 'help',
    label: t.nav.help,
    channel: '#hilfe',
    icon: HelpCircle,
  };

  const allNavItems = [...mainNavItems, ...advancedNavItems, helpNavItem];
  const activeNavLabel = allNavItems.find((n) => n.id === activeTab)?.label ?? '';

  const logoutLabel = lang === 'de' ? 'Abmelden' : 'Sign out';
  const signOut = async () => {
    if (await vault.flushPendingSave()) onLogout();
  };

  const selectTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
    mainRef.current?.scrollTo({ top: 0 });
    if (window.scrollY > 0) {
      window.scrollTo({ top: 0 });
    }
  };

  const renderNavButton = (item: (typeof allNavItems)[number]) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => selectTab(item.id)}
        onMouseEnter={() => prefetchWorkspace(item.id)}
        onFocus={() => prefetchWorkspace(item.id)}
        className={`min-h-[38px] flex items-center justify-between gap-2 px-3 py-1.5 text-xs rounded-[2px] border transition-colors whitespace-nowrap shrink-0 ${
          active
            ? 'bg-[var(--bc-surface)] text-[var(--bc-accent)] border-[var(--bc-accent)] font-semibold'
            : 'text-[var(--bc-muted)] hover:text-[var(--bc-ink)] hover:bg-[var(--bc-surface)] border-transparent'
        }`}
      >
        <span className="flex items-center gap-2.5">
          <Icon className="w-3.5 h-3.5 shrink-0" />
          <span>{item.label}</span>
        </span>
        <span className="hidden lg:inline font-mono text-[10px] opacity-65">{item.channel}</span>
      </button>
    );
  };

  if (vault.showLockScreen) {
    const lockMode: LockScreenMode =
      vault.vaultState === 'uninitialized'
        ? 'setup'
        : vault.vaultState === 'legacy_pin_v1'
          ? 'migrate'
          : vault.vaultState === 'v3_corrupt' || vault.vaultState === 'legacy_v2_orphaned'
            ? 'corrupt'
            : 'unlock';
    return (
      <PasscodeLockScreen
        key={lockMode}
        mode={lockMode}
        lang={lang}
        theme={theme}
        corruptError={vault.corruptError}
        onChangeLang={setLang}
        onToggleTheme={toggleTheme}
        onVerifyUnlock={vault.handleVerifyUnlock}
        onCompleteSetup={vault.handleCompletePasscodeSetup}
        onCompleteMigration={vault.handleCompleteMigration}
        onSkipSetup={vault.handleSkipPasscodeSetup}
        onFactoryReset={vault.handleFactoryReset}
        onLockoutTriggered={vault.handleLockoutTriggered}
      />
    );
  }

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-[var(--bc-bg)] text-[var(--bc-ink)] transition-colors duration-150 overflow-x-clip">
      {/* Compact Scrolled Mobile Burger Bar (< lg when scrolled down) */}
      <div
        className={`lg:hidden fixed top-0 inset-x-0 z-40 no-print transition-all duration-150 ${
          isScrolledMobile
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 -translate-y-full pointer-events-none'
        }`}
      >
        <div className="h-12 px-3 border-b border-[var(--bc-border)] bg-[var(--bc-bg)]/95 backdrop-blur-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => selectTab('overview')}
              className="font-mono text-xs font-bold tracking-tight text-[var(--bc-accent)] whitespace-nowrap shrink-0"
            >
              {t.brand}
            </button>
            <span className="text-[var(--bc-muted)] font-mono text-xs" aria-hidden="true">
              /
            </span>
            <span className="text-xs font-mono text-[var(--bc-ink)] truncate">
              {activeNavLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-burger-drawer"
            aria-label={mobileMenuOpen ? t.nav.menuClose : t.nav.menuOpen}
            className="min-h-[36px] px-2.5 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] transition-colors whitespace-nowrap shrink-0"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            <span>{mobileMenuOpen ? t.nav.menuClose : t.nav.menuOpen}</span>
          </button>
        </div>

        {mobileMenuOpen && (
          <div
            id="mobile-burger-drawer"
            className="border-b border-[var(--bc-border)] bg-[var(--bc-bg)] max-h-[calc(100dvh-3rem)] overflow-y-auto p-3 flex flex-col gap-3"
          >
            <div className="flex flex-wrap gap-1.5">{allNavItems.map(renderNavButton)}</div>

            <button
              type="button"
              onClick={() => selectTab('vault')}
              className="w-full text-left p-2.5 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] flex items-center justify-between gap-3"
            >
              <span className="text-[11px] font-mono text-[var(--bc-muted)] truncate">
                {t.topbar.profileLabel}:{' '}
                <strong className="text-[var(--bc-ink)] font-medium">
                  {vault.activeProfile.name}
                </strong>
              </span>
              <span className="flex items-center gap-2 text-[11px] font-mono tabular-nums shrink-0">
                <span className="text-emerald-700 dark:text-[#00E676]">
                  {vault.parsedVault.counts.auto} auto
                </span>
                <span className="text-amber-700 dark:text-amber-400">
                  {vault.parsedVault.counts.ask} ask
                </span>
                <span className="text-rose-700 dark:text-rose-400">
                  {vault.parsedVault.counts.never} never
                </span>
              </span>
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--bc-border)]">
              <div className="flex items-center gap-1.5">
                <div className="flex items-center border border-[var(--bc-border)] bg-[var(--bc-surface)] rounded-[2px]">
                  <button
                    type="button"
                    onClick={() => setLang('de')}
                    className={`px-2 py-1 text-[11px] font-mono ${
                      lang === 'de'
                        ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] font-semibold'
                        : 'text-[var(--bc-muted)]'
                    }`}
                  >
                    DE
                  </button>
                  <button
                    type="button"
                    onClick={() => setLang('en')}
                    className={`px-2 py-1 text-[11px] font-mono ${
                      lang === 'en'
                        ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] font-semibold'
                        : 'text-[var(--bc-muted)]'
                    }`}
                  >
                    EN
                  </button>
                </div>

                <button
                  type="button"
                  onClick={toggleTheme}
                  className="h-7 px-2 inline-flex items-center gap-1.5 text-[11px] font-mono border border-[var(--bc-border)] bg-[var(--bc-surface)] text-[var(--bc-ink)] rounded-[2px] whitespace-nowrap"
                >
                  {theme === 'dark' ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
                  <span>{theme === 'dark' ? t.topbar.themeLight : t.topbar.themeDark}</span>
                </button>

                {vault.passcodeEnabled && (
                  <button
                    type="button"
                    onClick={handleLockWithMenuClose}
                    aria-label={t.topbar.lockApp}
                    className="h-7 px-2 inline-flex items-center gap-1.5 text-[11px] font-mono border border-[var(--bc-border)] bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] rounded-[2px] whitespace-nowrap"
                  >
                    <Lock className="w-3 h-3" />
                    <span>{t.topbar.lockApp}</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={signOut}
                aria-label={logoutLabel}
                className="h-7 px-2 inline-flex items-center gap-1.5 text-[11px] font-mono border border-[var(--bc-border)] rounded-[2px] hover:border-[var(--bc-accent)]"
              >
                <LogOut className="w-3 h-3" />
                <span className="hidden sm:inline">{logoutLabel}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {mobileMenuOpen && isScrolledMobile && (
        <div
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden fixed inset-0 top-12 z-30 bg-black/50 no-print"
        />
      )}

      {/* 3-Zone Top Bar */}
      <header className="min-h-[52px] py-2 px-3 sm:px-5 border-b border-[var(--bc-border)] bg-[var(--bc-bg)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-6 shrink-0 no-print">
        <button
          type="button"
          onClick={() => selectTab('overview')}
          className="font-mono text-sm font-bold tracking-tight text-[var(--bc-accent)] whitespace-nowrap shrink-0 hover:opacity-90"
        >
          {t.brand}
        </button>

        <div className="hidden lg:flex items-center gap-2 text-xs font-mono text-[var(--bc-muted)] truncate">
          <span className="text-[var(--bc-ink)] whitespace-nowrap">{activeNavLabel}</span>
          <span aria-hidden="true">/</span>
          <span className="truncate">{vault.activeProfile.name}</span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
          <div className="flex items-center border border-[var(--bc-border)] bg-[var(--bc-surface)] rounded-[2px] shrink-0">
            <button
              type="button"
              onClick={() => setLang('de')}
              className={`px-2 py-1 text-[11px] font-mono transition-colors whitespace-nowrap shrink-0 ${
                lang === 'de'
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] font-semibold'
                  : 'text-[var(--bc-muted)] hover:text-[var(--bc-ink)]'
              }`}
            >
              DE
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-2 py-1 text-[11px] font-mono transition-colors whitespace-nowrap shrink-0 ${
                lang === 'en'
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] font-semibold'
                  : 'text-[var(--bc-muted)] hover:text-[var(--bc-ink)]'
              }`}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle Light/Dark Theme"
            className="h-7 px-2 sm:px-2.5 inline-flex items-center gap-1.5 text-[11px] font-mono border border-[var(--bc-border)] bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] rounded-[2px] transition-colors whitespace-nowrap shrink-0"
          >
            {theme === 'dark' ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
            <span>{theme === 'dark' ? t.topbar.themeLight : t.topbar.themeDark}</span>
          </button>

          {vault.passcodeEnabled && (
            <button
              type="button"
              onClick={handleLockWithMenuClose}
              title={t.topbar.lockApp}
              aria-label={t.topbar.lockApp}
              className="h-7 px-2 sm:px-2.5 inline-flex items-center gap-1.5 text-[11px] font-mono border border-[var(--bc-border)] bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] hover:text-[var(--bc-accent)] text-[var(--bc-ink)] rounded-[2px] transition-colors whitespace-nowrap shrink-0"
            >
              <Lock className="w-3 h-3" />
              <span className="hidden sm:inline">{t.topbar.lockApp}</span>
            </button>
          )}

          <button
            type="button"
            onClick={signOut}
            aria-label={logoutLabel}
            className="h-7 px-2 inline-flex items-center gap-1.5 text-[11px] font-mono border border-[var(--bc-border)] rounded-[2px] hover:border-[var(--bc-accent)]"
          >
            <LogOut className="w-3 h-3" />
            <span className="hidden sm:inline">{logoutLabel}</span>
          </button>
        </div>
      </header>

      {/* Main TUI Body */}
      <div className="flex-1 flex flex-col lg:flex-row lg:min-h-0 lg:overflow-hidden">
        {/* Fixed Vertical Sidebar on Desktop / Single-Row Horizontal Strip on Mobile */}
        <aside className="lg:w-[252px] lg:h-full lg:overflow-y-auto border-b lg:border-b-0 lg:border-r border-[var(--bc-border)] bg-[var(--bc-bg)] shrink-0 no-print">
          <nav
            aria-label="Primary navigation"
            className="p-2 lg:p-3 flex flex-nowrap overflow-x-auto no-scrollbar lg:overflow-visible lg:flex-col gap-1.5 lg:gap-1"
          >
            <div className="hidden lg:block px-3 pt-1 pb-1 text-[11px] font-mono text-[var(--bc-muted)]">
              {t.nav.groupMain}
            </div>
            {mainNavItems.map(renderNavButton)}

            <div className="hidden lg:block px-3 pt-4 pb-1 border-t border-[var(--bc-border)] mt-2">
              <div className="text-[11px] font-mono text-[var(--bc-muted)]">
                {t.nav.groupAdvanced}
              </div>
            </div>
            {advancedNavItems.map(renderNavButton)}

            <div className="hidden lg:block border-t border-[var(--bc-border)] my-1.5" />
            {renderNavButton(helpNavItem)}
          </nav>

          {/* Compact Vault Summary */}
          <button
            type="button"
            onClick={() => selectTab('vault')}
            className="hidden lg:block w-[calc(100%-1.5rem)] text-left mx-3 mt-2 mb-3 p-3 bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] border border-[var(--bc-border)] rounded-[2px] transition-colors"
          >
            <div className="text-[11px] font-mono text-[var(--bc-muted)] mb-2 truncate">
              {t.topbar.profileLabel}:{' '}
              <span className="text-[var(--bc-ink)]">{vault.activeProfile.name}</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-center font-mono tabular-nums">
              <div className="py-1.5 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px]">
                <div className="text-xs font-semibold text-emerald-700 dark:text-[#00E676]">
                  {vault.parsedVault.counts.auto}
                </div>
                <div className="text-[10px] text-[var(--bc-muted)]">auto</div>
              </div>
              <div className="py-1.5 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px]">
                <div className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                  {vault.parsedVault.counts.ask}
                </div>
                <div className="text-[10px] text-[var(--bc-muted)]">ask</div>
              </div>
              <div className="py-1.5 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px]">
                <div className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                  {vault.parsedVault.counts.never}
                </div>
                <div className="text-[10px] text-[var(--bc-muted)]">never</div>
              </div>
            </div>
          </button>
        </aside>

        {/* Active Channel Viewport */}
        <main
          ref={mainRef}
          className="flex-1 min-w-0 p-4 sm:p-5 lg:p-6 lg:overflow-y-auto bg-[var(--bc-bg)]"
        >
          <div className="max-w-[1280px] mx-auto">
            {vault.storageError && (
              <div
                role="alert"
                className="mb-4 p-3 bg-rose-500/10 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] flex items-start justify-between gap-3 text-xs font-mono text-rose-700 dark:text-rose-300"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-words">{vault.storageError}</span>
                </div>
                <button
                  type="button"
                  onClick={vault.dismissStorageError}
                  aria-label="Dismiss storage error"
                  className="p-0.5 hover:opacity-75 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {activeTab === 'overview' && (
              <OverviewWorkspace
                lang={lang}
                activeProfile={vault.activeProfile}
                parsed={vault.parsedVault}
                onNavigate={selectTab}
              />
            )}

            <WorkspaceErrorBoundary
              key={`${activeTab}:${vault.activeProfile.id}`}
              lang={lang}
              onRecover={() => selectTab('overview')}
            >
              <Suspense
                fallback={
                  <div className="p-6 text-xs font-mono text-[var(--bc-muted)]">
                    {lang === 'de' ? 'Lade Modul...' : 'Loading module...'}
                  </div>
                }
              >
                {activeTab === 'vault' && (
                  <VaultWorkspace
                    lang={lang}
                    profiles={vault.profiles}
                    activeProfile={vault.activeProfile}
                    parsed={vault.parsedVault}
                    getSessionKey={vault.getActiveSessionKey}
                    onSelectProfile={vault.handleSelectProfile}
                    onUpdateMarkdown={vault.handleUpdateMarkdown}
                    onCreateProfile={vault.handleCreateProfile}
                    onLogAudit={(action, details) =>
                      recordTelemetryEvent('vault', {
                        action,
                        details,
                        bytesSent: 0,
                        latencyMs: 1,
                        blockedCount: 0,
                      })
                    }
                  />
                )}

                {activeTab === 'forms' && (
                  <FormFillerWorkspace
                    lang={lang}
                    vault={vault.parsedVault}
                    getSessionKey={vault.getActiveSessionKey}
                    onTelemetryEvent={(args) => recordTelemetryEvent('forms', args)}
                  />
                )}

                {activeTab === 'redactor' && (
                  <RedactorWorkspace
                    lang={lang}
                    vault={vault.parsedVault}
                    getSessionKey={vault.getActiveSessionKey}
                    onTelemetryEvent={(args) => recordTelemetryEvent('redactor', args)}
                  />
                )}

                {activeTab === 'pdf' && (
                  <PdfWorkspace lang={lang} token={sessionToken} onSessionExpired={signOut} />
                )}

                {activeTab === 'chat' && (
                  <PolicyChatWorkspace
                    lang={lang}
                    vault={vault.parsedVault}
                    messages={chatMessages}
                    approvedAskKeys={approvedAskKeys}
                    onUpdateMessages={setChatMessages}
                    onUpdateApprovedAskKeys={setApprovedAskKeys}
                    onWriteVaultEntries={vault.handleWriteVaultEntries}
                    onSwitchChannel={selectTab}
                    onTelemetryEvent={(args) => recordTelemetryEvent('chat', args)}
                  />
                )}

                {activeTab === 'proxy' && (
                  <CloudProxyWorkspace lang={lang} vault={vault.parsedVault} />
                )}

                {activeTab === 'export' && (
                  <ExportAuditWorkspace
                    lang={lang}
                    parsedVault={vault.parsedVault}
                    auditLog={auditLog}
                    onClearAudit={() => setAuditLog([])}
                  />
                )}

                {activeTab === 'help' && (
                  <HelpWorkspace
                    lang={lang}
                    onNavigate={selectTab}
                    passcodeEnabled={vault.passcodeEnabled}
                    onUpdatePasscode={vault.handleUpdatePasscode}
                    onDisablePasscode={vault.handleDisablePasscode}
                    onLockNow={handleLockWithMenuClose}
                    onOpenTutorial={() => setTutorialOpen(true)}
                  />
                )}
              </Suspense>
            </WorkspaceErrorBoundary>
          </div>
        </main>
      </div>

      <OnboardingTutorialModal
        open={tutorialOpen}
        lang={lang}
        onClose={handleCloseTutorial}
        onFinishAndNavigate={selectTab}
      />

      {/* Real Measured Privacy Proof Strip */}
      <footer className="px-4 sm:px-5 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] border-t border-[var(--bc-border)] bg-[var(--bc-bg)] text-[11px] font-mono text-[var(--bc-muted)] flex flex-wrap items-center justify-between gap-2 sm:gap-3 no-print">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[var(--bc-accent)] font-semibold">{t.proofBar.modeOffline}</span>
          <span aria-hidden="true">·</span>
          <span>{t.proofBar.engineLocal}</span>
          {!isOnline && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-700 dark:text-[#00E676] font-semibold">
                {lang === 'de' ? 'Browser offline (lokal bereit)' : 'Browser offline (local ready)'}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 tabular-nums">
          <span>
            {t.proofBar.lastLatency}:{' '}
            <strong className="text-[var(--bc-ink)] font-medium">
              {telemetry.lastLatencyMs !== null ? `${telemetry.lastLatencyMs} ms` : '—'}
            </strong>
          </span>
          <span>
            {t.proofBar.cloudSent}:{' '}
            <strong
              className={`font-medium ${
                telemetry.cloudBytesSent === 0
                  ? 'text-[var(--bc-accent)]'
                  : 'text-[var(--bc-ink)]'
              }`}
            >
              {telemetry.cloudBytesSent} B
            </strong>
          </span>
          <span>
            {t.proofBar.blocked}:{' '}
            <strong className="text-rose-700 dark:text-rose-400 font-medium">
              {telemetry.blockedCount}
            </strong>
          </span>
        </div>
      </footer>
    </div>
  );
}
