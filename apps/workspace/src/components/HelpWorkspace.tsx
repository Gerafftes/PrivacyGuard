import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  HelpCircle,
  KeyRound,
  Lock,
  Play,
  Search,
  ShieldOff,
  X,
} from 'lucide-react';
import type { Language, WorkspaceTab } from '../types/privacy';
import { getHelpCopy } from '../lib/helpContent';
import { getCopy } from '../lib/i18n';
import {
  evaluatePassphraseStrength,
  formatLockoutDuration,
  getRemainingLockoutSeconds,
  isValidPassphrase,
  loadLockoutState,
  recordFailedPasscodeAttempt,
  resetPasscodeLockout,
} from '../lib/passcode';
import { PolicyBadge } from './PolicyBadge';

type HelpFilter = 'all' | 'chrome' | 'everyday' | 'advanced';

interface HelpWorkspaceProps {
  lang: Language;
  onNavigate: (tab: WorkspaceTab) => void;
  passcodeEnabled: boolean;
  onUpdatePasscode: (
    currentSecret: string | null,
    newSecret: string
  ) => Promise<{ ok: boolean; wrongCurrent?: boolean; error?: string }>;
  onDisablePasscode: (currentSecret: string) => Promise<{ ok: boolean; wrongCurrent?: boolean; error?: string }>;
  onLockNow: () => void;
  onOpenTutorial: () => void;
}

export function HelpWorkspace({
  lang,
  onNavigate,
  passcodeEnabled,
  onUpdatePasscode,
  onDisablePasscode,
  onLockNow,
  onOpenTutorial,
}: HelpWorkspaceProps) {
  const copy = getCopy(lang);
  const t = getHelpCopy(lang);
  const vaultCopy = copy.vault;
  const pinCopy = copy.passcode;

  const [filter, setFilter] = useState<HelpFilter>('all');
  const [query, setQuery] = useState('');

  // 4-Digit Passcode management state
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);
  const [pinSaving, setPinSaving] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<number | null>(() => {
    const saved = loadLockoutState();
    return getRemainingLockoutSeconds(saved) > 0 ? saved.lockedUntil : null;
  });
  const [cooldownSec, setCooldownSec] = useState<number>(() =>
    getRemainingLockoutSeconds(loadLockoutState())
  );

  useEffect(() => {
    if (!lockedUntil) {
      setCooldownSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
      setCooldownSec(rem);
      if (rem === 0) {
        setLockedUntil(null);
      }
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [lockedUntil]);

  const newStrength = evaluatePassphraseStrength(newPin);

  const handleFailedCurrentPin = () => {
    const res = recordFailedPasscodeAttempt();
    setCurrentPin('');
    if (res.lockedSeconds > 0 && res.state.lockedUntil) {
      setLockedUntil(res.state.lockedUntil);
      setCooldownSec(res.lockedSeconds);
      setPinError(
        pinCopy.cooldownError.replace('{time}', formatLockoutDuration(res.lockedSeconds))
      );
    } else {
      setPinError(
        pinCopy.wrongPinAttemptsLeft.replace('{count}', String(res.remainingAttempts))
      );
    }
  };

  const handlePasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cooldownSec > 0) return;
    setPinError(null);
    setPinSuccess(null);

    if (passcodeEnabled && !currentPin) {
      setPinError(pinCopy.wrongCurrentError);
      return;
    }

    if (!isValidPassphrase(newPin)) {
      setPinError(pinCopy.invalidFormatError);
      return;
    }

    if (newPin !== confirmPin) {
      setPinError(pinCopy.mismatchError);
      return;
    }

    setPinSaving(true);
    try {
      const wasEnabled = passcodeEnabled;
      const res = await onUpdatePasscode(wasEnabled ? currentPin : null, newPin);
      if (!res.ok) {
        if (res.wrongCurrent) {
          handleFailedCurrentPin();
        } else {
          setPinError(res.error || 'Failed to save encrypted vault.');
        }
        return;
      }
      resetPasscodeLockout();
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setPinSuccess(wasEnabled ? pinCopy.savedSuccess : pinCopy.enabledSuccess);
    } finally {
      setPinSaving(false);
    }
  };

  const handleDisablePasscode = async () => {
    if (cooldownSec > 0) return;
    setPinError(null);
    setPinSuccess(null);

    if (!currentPin) {
      setPinError(pinCopy.disableHint);
      return;
    }

    setPinSaving(true);
    try {
      const res = await onDisablePasscode(currentPin);
      if (!res.ok) {
        if (res.wrongCurrent) {
          handleFailedCurrentPin();
        } else {
          setPinError(res.error || 'Failed to disable passphrase.');
        }
        return;
      }
      resetPasscodeLockout();
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setPinSuccess(pinCopy.disabledSuccess);
    } finally {
      setPinSaving(false);
    }
  };

  const filterOptions: Array<{ id: HelpFilter; label: string }> = [
    { id: 'all', label: t.filters.all },
    { id: 'chrome', label: t.filters.chrome },
    { id: 'everyday', label: t.filters.everyday },
    { id: 'advanced', label: t.filters.advanced },
  ];

  const normalizedQuery = query.trim().toLowerCase();

  const filteredSections = useMemo(() => {
    const byGroup =
      filter === 'all'
        ? t.sections
        : t.sections.filter((section) => section.group === filter);

    if (!normalizedQuery) return byGroup;

    return byGroup
      .map((section) => {
        const sectionMatches =
          section.title.toLowerCase().includes(normalizedQuery) ||
          section.summary.toLowerCase().includes(normalizedQuery) ||
          section.example.toLowerCase().includes(normalizedQuery) ||
          section.channel.toLowerCase().includes(normalizedQuery);

        const matchingControls = section.controls.filter(
          (ctrl) =>
            ctrl.label.toLowerCase().includes(normalizedQuery) ||
            ctrl.desc.toLowerCase().includes(normalizedQuery)
        );

        if (sectionMatches) return section;
        if (matchingControls.length > 0) {
          return { ...section, controls: matchingControls };
        }
        return null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [filter, normalizedQuery, t.sections]);

  const showRedactorVsPdf = useMemo(() => {
    if (filter !== 'all' && filter !== 'everyday') return false;
    if (!normalizedQuery) return true;
    const cmp = t.redactorVsPdf;
    const haystack = [
      cmp.title,
      cmp.subtitle,
      cmp.ruleText,
      ...cmp.rows.flatMap((r) => [r.topic, r.redactor, r.pdf]),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  }, [filter, normalizedQuery, t.redactorVsPdf]);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(`help-section-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header + Live Search */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[var(--bc-border)]">
        <div className="max-w-3xl">
          <h1 className="text-lg sm:text-xl font-semibold text-[var(--bc-ink)] tracking-tight text-balance">
            {t.title}
          </h1>
          <p className="mt-1 text-sm text-[var(--bc-muted)] leading-relaxed">
            {t.subtitle}
          </p>
        </div>

        <div className="w-full lg:w-80 shrink-0 relative flex items-center">
          <Search className="w-3.5 h-3.5 text-[var(--bc-muted)] absolute left-3 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchPlaceholder}
            className="w-full h-10 sm:h-9 pl-9 pr-8 text-xs font-mono bg-[var(--bc-surface)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t.clearSearch}
              className="absolute right-2 p-1 text-[var(--bc-muted)] hover:text-[var(--bc-ink)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Tutorial & 3-Step Quick Overview */}
      <section className="bg-[var(--bc-surface)] border border-[var(--bc-accent)]/50 rounded-[2px] overflow-hidden">
        <div className="px-4 py-3.5 border-b border-[var(--bc-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <BookOpen className="w-4 h-4 text-[var(--bc-accent)] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h2 className="text-sm font-mono font-semibold text-[var(--bc-ink)]">
                {t.tutorialCardTitle}
              </h2>
              <p className="text-xs text-[var(--bc-muted)] mt-0.5 leading-relaxed">
                {t.tutorialCardDesc}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenTutorial}
            className="min-h-[38px] px-4 inline-flex items-center justify-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] rounded-[2px] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{t.tutorialStartBtn}</span>
          </button>
        </div>

        <div className="p-4 bg-[var(--bc-surface-alt)] grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {t.quickSteps.map((step) => (
            <div
              key={step.num}
              className="p-3 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px] flex flex-col gap-1"
            >
              <div className="text-xs font-mono font-semibold text-[var(--bc-accent)]">
                {step.num}. {step.title}
              </div>
              <p className="text-xs text-[var(--bc-muted)] leading-relaxed">{step.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Vault Passphrase Security Settings Card */}
      <section className="bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--bc-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <KeyRound className="w-4 h-4 text-[var(--bc-accent)] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-mono font-semibold text-[var(--bc-ink)]">
                  {pinCopy.sectionTitle}
                </h2>
                <span
                  className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono border rounded-[2px] whitespace-nowrap ${
                    passcodeEnabled
                      ? 'text-emerald-700 dark:text-[#00E676] border-emerald-600/40 dark:border-[#00E676]/40 bg-emerald-500/10'
                      : 'text-amber-700 dark:text-amber-400 border-amber-600/40 dark:border-amber-400/40 bg-amber-500/10'
                  }`}
                >
                  {passcodeEnabled ? pinCopy.statusEnabled : pinCopy.statusDisabled}
                </span>
              </div>
              <p className="text-xs text-[var(--bc-muted)] mt-0.5 leading-relaxed">
                {pinCopy.sectionSubtitle}
              </p>
            </div>
          </div>

          {passcodeEnabled && (
            <button
              type="button"
              onClick={onLockNow}
              className="min-h-[36px] px-3 inline-flex items-center justify-center gap-1.5 text-xs font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] hover:text-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] transition-colors whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{pinCopy.lockNowBtn}</span>
            </button>
          )}
        </div>

        <form onSubmit={handlePasscodeSubmit} className="p-4 bg-[var(--bc-surface-alt)] flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {passcodeEnabled && (
              <div>
                <label
                  htmlFor="pg-current-pin"
                  className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1"
                >
                  {pinCopy.currentLabel}
                </label>
                <input
                  id="pg-current-pin"
                  type="password"
                  autoComplete="current-password"
                  value={currentPin}
                  onChange={(e) => {
                    setCurrentPin(e.target.value);
                    setPinError(null);
                    setPinSuccess(null);
                  }}
                  placeholder={pinCopy.placeholderPin}
                  className="w-full h-9 px-3 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="pg-new-pin"
                className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1"
              >
                {pinCopy.newLabel}
              </label>
              <input
                id="pg-new-pin"
                type="password"
                autoComplete="new-password"
                value={newPin}
                onChange={(e) => {
                  setNewPin(e.target.value);
                  setPinError(null);
                  setPinSuccess(null);
                }}
                placeholder={pinCopy.placeholderPin}
                className="w-full h-9 px-3 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
              />
              {newPin.length > 0 && (
                <div
                  className={`mt-1 text-[10px] font-mono ${
                    newStrength === 'strong'
                      ? 'text-emerald-700 dark:text-[#00E676]'
                      : newStrength === 'fair'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {newStrength === 'strong'
                    ? lang === 'de'
                      ? 'Stark'
                      : 'Strong'
                    : newStrength === 'fair'
                      ? lang === 'de'
                        ? 'Ausreichend'
                        : 'Acceptable'
                      : lang === 'de'
                        ? 'Zu schwach'
                        : 'Too weak'}
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="pg-confirm-pin"
                className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1"
              >
                {pinCopy.confirmLabel}
              </label>
              <input
                id="pg-confirm-pin"
                type="password"
                autoComplete="new-password"
                value={confirmPin}
                onChange={(e) => {
                  setConfirmPin(e.target.value);
                  setPinError(null);
                  setPinSuccess(null);
                }}
                placeholder={pinCopy.placeholderPin}
                className="w-full h-9 px-3 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
              />
            </div>
          </div>

          {cooldownSec > 0 && (
            <div className="p-2.5 bg-amber-500/10 border border-amber-600/40 dark:border-amber-400/40 rounded-[2px] flex items-center gap-2 text-xs font-mono text-amber-800 dark:text-amber-300 tabular-nums">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>
                {pinCopy.cooldownActive.replace('{time}', formatLockoutDuration(cooldownSec))}
              </span>
            </div>
          )}

          {pinError && cooldownSec === 0 && (
            <div className="p-2.5 bg-rose-500/10 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] text-xs font-mono text-rose-700 dark:text-rose-300">
              {pinError}
            </div>
          )}

          {pinSuccess && (
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-600/40 dark:border-[#00E676]/40 rounded-[2px] flex items-center gap-2 text-xs font-mono text-emerald-700 dark:text-[#00E676]">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{pinSuccess}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={pinSaving || cooldownSec > 0}
                className="min-h-[36px] px-4 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] disabled:opacity-50 rounded-[2px] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{passcodeEnabled ? pinCopy.saveBtn : pinCopy.enableBtn}</span>
              </button>

              {passcodeEnabled && (
                <button
                  type="button"
                  disabled={pinSaving || cooldownSec > 0}
                  onClick={handleDisablePasscode}
                  className="min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-bg)] hover:border-rose-500 text-[var(--bc-muted)] hover:text-rose-700 dark:hover:text-rose-400 border border-[var(--bc-border)] disabled:opacity-50 rounded-[2px] transition-colors whitespace-nowrap shrink-0"
                >
                  <ShieldOff className="w-3.5 h-3.5" />
                  <span>{pinCopy.disableBtn}</span>
                </button>
              )}
            </div>

            {passcodeEnabled && (
              <span className="text-[11px] text-[var(--bc-muted)]">{pinCopy.disableHint}</span>
            )}
          </div>
        </form>
      </section>

      {/* Segmented Area Filter Strip */}
      <div className="flex flex-wrap items-center gap-2">
        {filterOptions.map((opt) => {
          const active = filter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id)}
              className={`min-h-[40px] sm:min-h-[34px] px-3.5 py-1.5 text-xs font-mono rounded-[2px] border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--bc-accent)] ${
                active
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] border-[var(--bc-accent)] font-semibold'
                  : 'bg-[var(--bc-surface)] text-[var(--bc-muted)] hover:text-[var(--bc-ink)] hover:border-[var(--bc-muted)] border-[var(--bc-border)]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Responsive PC Split (Sticky Directory + Sections) / Mobile Single Column */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* Left Sticky Sidebar: Area Directory (Desktop) + 3 Protection Rules */}
        <div className="lg:col-span-4 lg:sticky lg:top-4 flex flex-col gap-4 min-w-0">
          {/* Desktop Quick-Jump Directory */}
          {filteredSections.length > 0 && (
            <div className="hidden lg:block bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[var(--bc-border)] flex items-center justify-between">
                <span className="text-xs font-mono font-semibold text-[var(--bc-ink)]">
                  {t.directoryTitle}
                </span>
                <span className="text-[11px] font-mono text-[var(--bc-muted)] tabular-nums">
                  {filteredSections.length}
                </span>
              </div>
              <div className="divide-y divide-[var(--bc-border)] bg-[var(--bc-surface-alt)]">
                {filteredSections.map((section) => (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => scrollToSection(section.id)}
                    className="w-full px-4 py-2.5 text-left flex items-center justify-between gap-2 hover:bg-[var(--bc-surface)] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--bc-ink)] truncate">
                        {section.title}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--bc-muted)] truncate">
                        {section.channel}
                      </div>
                    </div>
                    <span className="text-[11px] font-mono text-[var(--bc-muted)] tabular-nums shrink-0">
                      {section.controls.length} {t.controlsCountLabel}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 3-Level Policy Legend */}
          <div className="bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--bc-border)] text-xs font-mono font-semibold text-[var(--bc-ink)]">
              {t.legendTitle}
            </div>
            <div className="divide-y divide-[var(--bc-border)] bg-[var(--bc-surface-alt)] text-xs">
              <div className="px-4 py-2.5 flex items-start gap-2.5">
                <PolicyBadge policy="auto" />
                <div className="min-w-0">
                  <div className="font-semibold text-emerald-700 dark:text-[#00E676]">
                    {vaultCopy.policyAutoLabel}
                  </div>
                  <p className="text-[var(--bc-muted)] mt-0.5 leading-relaxed">
                    {vaultCopy.policyAutoDesc}
                  </p>
                </div>
              </div>
              <div className="px-4 py-2.5 flex items-start gap-2.5">
                <PolicyBadge policy="ask" />
                <div className="min-w-0">
                  <div className="font-semibold text-amber-700 dark:text-amber-400">
                    {vaultCopy.policyAskLabel}
                  </div>
                  <p className="text-[var(--bc-muted)] mt-0.5 leading-relaxed">
                    {vaultCopy.policyAskDesc}
                  </p>
                </div>
              </div>
              <div className="px-4 py-2.5 flex items-start gap-2.5">
                <PolicyBadge policy="never" />
                <div className="min-w-0">
                  <div className="font-semibold text-rose-700 dark:text-rose-400">
                    {vaultCopy.policyNeverLabel}
                  </div>
                  <p className="text-[var(--bc-muted)] mt-0.5 leading-relaxed">
                    {vaultCopy.policyNeverDesc}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Reference Stream (Standard Block Stack - Zero Flex Squashing) */}
        <div className="lg:col-span-8 space-y-5 min-w-0">
          {filteredSections.length === 0 && !showRedactorVsPdf ? (
            <div className="p-8 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] flex flex-col items-center justify-center text-center gap-2">
              <HelpCircle className="w-6 h-6 text-[var(--bc-muted)]" />
              <div className="text-sm font-mono font-semibold text-[var(--bc-ink)]">
                {t.noResultsTitle}
              </div>
              <p className="text-xs text-[var(--bc-muted)] max-w-md">{t.noResultsDesc}</p>
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setQuery('');
                }}
                className="mt-2 min-h-[38px] px-4 text-xs font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] transition-colors"
              >
                {t.clearSearch}
              </button>
            </div>
          ) : (
            <>
              {showRedactorVsPdf && (
                <section
                  id="help-section-redactor-vs-pdf"
                  className="bg-[var(--bc-surface)] border border-[var(--bc-accent)]/50 rounded-[2px] overflow-hidden scroll-mt-4"
                >
                  <div className="px-4 py-3.5 border-b border-[var(--bc-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-sm font-mono font-semibold text-[var(--bc-ink)]">
                        {t.redactorVsPdf.title}
                      </h2>
                      <p className="mt-1 text-xs text-[var(--bc-muted)] leading-relaxed">
                        {t.redactorVsPdf.subtitle}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onNavigate('redactor')}
                        className="min-h-[34px] px-3 inline-flex items-center gap-1 text-xs font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] hover:text-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap"
                      >
                        <span>#redactor</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('pdf')}
                        className="min-h-[34px] px-3 inline-flex items-center gap-1 text-xs font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] hover:text-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap"
                      >
                        <span>#pdf</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto bg-[var(--bc-surface-alt)]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[var(--bc-border)] bg-[var(--bc-surface)] font-mono text-[11px] text-[var(--bc-muted)]">
                          <th className="py-2.5 px-4 font-medium w-36">{t.redactorVsPdf.colTopic}</th>
                          <th className="py-2.5 px-4 font-medium text-[var(--bc-accent)]">
                            {t.redactorVsPdf.colRedactor}
                          </th>
                          <th className="py-2.5 px-4 font-medium text-[var(--bc-accent)]">
                            {t.redactorVsPdf.colPdf}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--bc-border)]">
                        {t.redactorVsPdf.rows.map((row) => (
                          <tr key={row.topic} className="align-top">
                            <td className="py-2.5 px-4 font-mono font-semibold text-[var(--bc-ink)] whitespace-nowrap">
                              {row.topic}
                            </td>
                            <td className="py-2.5 px-4 text-[var(--bc-ink)] leading-relaxed">
                              {row.redactor}
                            </td>
                            <td className="py-2.5 px-4 text-[var(--bc-ink)] leading-relaxed">
                              {row.pdf}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="px-4 py-2.5 bg-[var(--bc-bg)] border-t border-[var(--bc-border)] text-xs leading-relaxed">
                    <span className="font-mono font-semibold text-[var(--bc-accent)] mr-1.5">
                      {t.redactorVsPdf.ruleLabel}:
                    </span>
                    <span className="text-[var(--bc-muted)]">{t.redactorVsPdf.ruleText}</span>
                  </div>
                </section>
              )}

              {filteredSections.map((section) => {
              const targetTab = 'targetTab' in section ? section.targetTab : undefined;
              return (
                <section
                  id={`help-section-${section.id}`}
                  key={section.id}
                  className="bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden scroll-mt-4"
                >
                  <div className="px-4 py-3.5 border-b border-[var(--bc-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <h2 className="text-sm font-semibold text-[var(--bc-ink)]">
                          {section.title}
                        </h2>
                        <span className="text-[11px] font-mono text-[var(--bc-muted)]">
                          · {section.channel}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[var(--bc-muted)] leading-relaxed">
                        {section.summary}
                      </p>
                    </div>

                    {targetTab && (
                      <button
                        type="button"
                        onClick={() => onNavigate(targetTab)}
                        className="min-h-[40px] sm:min-h-[34px] w-full sm:w-auto px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-mono font-medium bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] hover:text-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] transition-colors whitespace-nowrap shrink-0"
                      >
                        <span>{t.jumpBtn}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="px-4 py-2.5 bg-[var(--bc-bg)] border-b border-[var(--bc-border)] text-xs text-[var(--bc-ink)] leading-relaxed">
                    <span className="font-mono font-semibold text-[var(--bc-accent)] mr-1.5">
                      {t.exampleLabel}:
                    </span>
                    <span className="text-[var(--bc-muted)]">{section.example}</span>
                  </div>

                  <div className="divide-y divide-[var(--bc-border)] bg-[var(--bc-surface-alt)]">
                    {section.controls.map((ctrl) => (
                      <div
                        key={ctrl.label}
                        className="px-4 py-3 flex flex-col md:grid md:grid-cols-12 gap-1 md:gap-4 md:items-baseline"
                      >
                        <div className="md:col-span-4 text-xs font-mono font-semibold text-[var(--bc-accent)] break-words">
                          {ctrl.label}
                        </div>
                        <div className="md:col-span-8 text-xs sm:text-[13px] text-[var(--bc-ink)] leading-relaxed break-words">
                          {ctrl.desc}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
