import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type { Language } from '../types/privacy';
import { getCopy } from '../lib/i18n';
import {
  evaluatePassphraseStrength,
  formatLockoutDuration,
  getRemainingLockoutSeconds,
  isValidPasscode,
  isValidPassphrase,
  loadLockoutState,
  recordFailedPasscodeAttempt,
  resetPasscodeLockout,
} from '../lib/passcode';

export type LockScreenMode = 'setup' | 'unlock' | 'migrate' | 'corrupt';

interface PasscodeLockScreenProps {
  mode: LockScreenMode;
  lang: Language;
  theme: 'dark' | 'light';
  corruptError?: string | null;
  onChangeLang: (lang: Language) => void;
  onToggleTheme: () => void;
  onVerifyUnlock: (passphrase: string) => Promise<{ ok: boolean; corruptError?: string }>;
  onCompleteSetup: (passphrase: string) => Promise<{ ok: boolean; error?: string }>;
  onCompleteMigration: (
    legacyPin: string,
    newPassphrase: string
  ) => Promise<{ ok: boolean; wrongPin?: boolean; error?: string }>;
  onSkipSetup: () => void;
  onFactoryReset: () => void;
  onLockoutTriggered?: (seconds: number, level: number) => void;
}

export function PasscodeLockScreen({
  mode,
  lang,
  theme,
  corruptError,
  onChangeLang,
  onToggleTheme,
  onVerifyUnlock,
  onCompleteSetup,
  onCompleteMigration,
  onSkipSetup,
  onFactoryReset,
  onLockoutTriggered,
}: PasscodeLockScreenProps) {
  const copy = getCopy(lang);
  const t = copy.passcode;

  const [secret, setSecret] = useState('');
  const [confirmSecret, setConfirmSecret] = useState('');
  const [legacyPin, setLegacyPin] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(corruptError ?? null);
  const [busy, setBusy] = useState(false);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const [lockedUntil, setLockedUntil] = useState<number | null>(() => {
    if (mode !== 'unlock' && mode !== 'migrate') return null;
    const saved = loadLockoutState();
    return getRemainingLockoutSeconds(saved) > 0 ? saved.lockedUntil : null;
  });
  const [cooldownSec, setCooldownSec] = useState<number>(() => {
    if (mode !== 'unlock' && mode !== 'migrate') return 0;
    return getRemainingLockoutSeconds(loadLockoutState());
  });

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
        setErrorMsg(null);
      }
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [lockedUntil]);

  const strength = evaluatePassphraseStrength(secret);

  const recordFailure = () => {
    const res = recordFailedPasscodeAttempt();
    if (res.lockedSeconds > 0 && res.state.lockedUntil) {
      setLockedUntil(res.state.lockedUntil);
      setCooldownSec(res.lockedSeconds);
      setErrorMsg(
        t.cooldownError.replace('{time}', formatLockoutDuration(res.lockedSeconds))
      );
      onLockoutTriggered?.(res.lockedSeconds, res.state.lockoutLevel);
    } else {
      setErrorMsg(
        t.wrongPinAttemptsLeft.replace('{count}', String(res.remainingAttempts))
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || cooldownSec > 0 || mode === 'corrupt') return;
    setErrorMsg(null);

    if (mode === 'setup') {
      if (!isValidPassphrase(secret)) {
        setErrorMsg(t.invalidFormatError);
        return;
      }
      if (secret !== confirmSecret) {
        setErrorMsg(t.mismatchError);
        return;
      }
      setBusy(true);
      try {
        const res = await onCompleteSetup(secret);
        if (!res.ok) {
          setErrorMsg(res.error || 'Storage error');
        } else {
          resetPasscodeLockout();
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (mode === 'migrate') {
      if (!isValidPasscode(legacyPin)) {
        setErrorMsg(
          lang === 'de'
            ? 'Bitte deinen bisherigen 4-stelligen PIN eingeben.'
            : 'Please enter your previous 4-digit PIN.'
        );
        return;
      }
      if (!isValidPassphrase(secret)) {
        setErrorMsg(t.invalidFormatError);
        return;
      }
      if (secret !== confirmSecret) {
        setErrorMsg(t.mismatchError);
        return;
      }
      setBusy(true);
      try {
        const res = await onCompleteMigration(legacyPin, secret);
        if (res.ok) {
          resetPasscodeLockout();
          return;
        }
        if (res.wrongPin) {
          setLegacyPin('');
          recordFailure();
        } else {
          setErrorMsg(res.error || 'Migration failed; previous encrypted vault preserved.');
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    // Unlock mode (v3 strong passphrase — verified via PBKDF2-SHA256 310k + AES-256-GCM)
    if (!secret) return;
    setBusy(true);
    try {
      const res = await onVerifyUnlock(secret);
      if (res.ok) {
        resetPasscodeLockout();
        setLockedUntil(null);
        setCooldownSec(0);
        return;
      }
      setSecret('');
      if (res.corruptError) {
        setErrorMsg(res.corruptError);
        return;
      }
      recordFailure();
    } finally {
      setBusy(false);
    }
  };

  const heading =
    mode === 'setup'
      ? t.setupTitle
      : mode === 'migrate'
        ? lang === 'de'
          ? 'Tresor auf starke Passphrase migrieren'
          : 'Migrate Vault to Strong Passphrase'
        : mode === 'corrupt'
          ? lang === 'de'
            ? 'Gespeicherter Tresor nicht lesbar'
            : 'Stored Vault Unreadable'
          : t.lockTitle;

  const subheading =
    mode === 'setup'
      ? t.setupSubtitle
      : mode === 'migrate'
        ? lang === 'de'
          ? 'Ein bestehender 4-stelliger PIN-Tresor wurde gefunden. Entsperre ihn einmalig mit deinem alten PIN und wähle eine starke Passphrase (mind. 10 Zeichen). Bei einem Fehler bleibt der alte Tresor unverändert erhalten.'
          : 'An existing 4-digit PIN vault was detected. Enter your legacy PIN and choose a strong passphrase (10+ chars) to migrate losslessly. If migration fails, your previous vault remains untouched.'
        : mode === 'corrupt'
          ? lang === 'de'
            ? 'Ein vorhandener verschlüsselter Tresor konnte nicht gelesen werden und wurde zum Schutz vor Datenverlust nicht überschrieben.'
            : 'An existing encrypted vault could not be read and was protected from automatic overwriting.'
          : t.lockSubtitle;

  const strengthLabel =
    strength === 'strong'
      ? lang === 'de'
        ? 'Stark'
        : 'Strong'
      : strength === 'fair'
        ? lang === 'de'
          ? 'Ausreichend'
          : 'Acceptable'
        : lang === 'de'
          ? 'Zu schwach (mind. 10 Zeichen + 2 Zeichentypen oder 14+ Zeichen)'
          : 'Too weak (10+ chars with 2 character types, or 14+ chars)';

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bc-bg)] text-[var(--bc-ink)] transition-colors duration-150">
      {/* Minimal Top Utility Bar */}
      <header className="h-[52px] px-4 sm:px-6 border-b border-[var(--bc-border)] flex items-center justify-between gap-3">
        <div className="font-mono text-sm font-bold tracking-tight text-[var(--bc-accent)]">
          {copy.brand}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center border border-[var(--bc-border)] bg-[var(--bc-surface)] rounded-[2px]">
            <button
              type="button"
              onClick={() => onChangeLang('de')}
              className={`px-2 py-1 text-[11px] font-mono ${
                lang === 'de'
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] font-semibold'
                  : 'text-[var(--bc-muted)] hover:text-[var(--bc-ink)]'
              }`}
            >
              DE
            </button>
            <button
              type="button"
              onClick={() => onChangeLang('en')}
              className={`px-2 py-1 text-[11px] font-mono ${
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
            onClick={onToggleTheme}
            aria-label="Toggle Light/Dark Theme"
            className="h-7 px-2 inline-flex items-center gap-1.5 text-[11px] font-mono border border-[var(--bc-border)] bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] rounded-[2px]"
          >
            {theme === 'dark' ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
            <span>{theme === 'dark' ? copy.topbar.themeLight : copy.topbar.themeDark}</span>
          </button>
        </div>
      </header>

      {/* Centered Passphrase Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] p-6 flex flex-col gap-5">
          <div className="flex flex-col items-center text-center gap-2">
            <div className="w-11 h-11 rounded-[2px] bg-[var(--bc-bg)] border border-[var(--bc-border)] flex items-center justify-center text-[var(--bc-accent)]">
              {mode === 'setup' ? (
                <ShieldCheck className="w-5 h-5" />
              ) : mode === 'migrate' ? (
                <KeyRound className="w-5 h-5" />
              ) : mode === 'corrupt' ? (
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <h1 className="text-base font-mono font-semibold text-[var(--bc-ink)]">
              {heading}
            </h1>
            <p className="text-xs text-[var(--bc-muted)] leading-relaxed">{subheading}</p>
          </div>

          {cooldownSec > 0 && (
            <div className="p-3 bg-amber-500/10 border border-amber-600/40 dark:border-amber-400/40 rounded-[2px] flex flex-col gap-1 text-center">
              <div className="inline-flex items-center justify-center gap-1.5 text-xs font-mono font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {t.cooldownActive.replace('{time}', formatLockoutDuration(cooldownSec))}
                </span>
              </div>
              <span className="text-[11px] text-[var(--bc-muted)] leading-snug">
                {t.cooldownPersistenceHint}
              </span>
            </div>
          )}

          {errorMsg && cooldownSec === 0 && (
            <div className="p-2.5 bg-rose-500/10 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] text-xs font-mono text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {mode !== 'corrupt' && (
            <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
              {mode === 'migrate' && (
                <div>
                  <label
                    htmlFor="pg-legacy-pin"
                    className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1"
                  >
                    {lang === 'de' ? 'Bisheriger 4-stelliger PIN' : 'Legacy 4-Digit PIN'}
                  </label>
                  <input
                    id="pg-legacy-pin"
                    type={showSecret ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={4}
                    autoComplete="off"
                    disabled={busy || cooldownSec > 0}
                    value={legacyPin}
                    onChange={(e) => {
                      setLegacyPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                      setErrorMsg(null);
                    }}
                    placeholder="••••"
                    className="w-full h-10 px-3 text-sm font-mono tracking-[0.3em] bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)] disabled:opacity-50"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="pg-vault-secret"
                  className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1"
                >
                  {mode === 'unlock'
                    ? lang === 'de'
                      ? 'Tresor-Passphrase'
                      : 'Vault Passphrase'
                    : t.newLabel}
                </label>
                <div className="relative flex items-center">
                  <input
                    id="pg-vault-secret"
                    type={showSecret ? 'text' : 'password'}
                    autoComplete={mode === 'unlock' ? 'current-password' : 'new-password'}
                    disabled={busy || cooldownSec > 0}
                    value={secret}
                    onChange={(e) => {
                      setSecret(e.target.value);
                      setErrorMsg(null);
                    }}
                    placeholder={t.placeholderPin}
                    className="w-full h-10 pl-3 pr-10 text-sm font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)] disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret((v) => !v)}
                    aria-label={showSecret ? 'Hide passphrase' : 'Show passphrase'}
                    className="absolute right-2 p-1.5 text-[var(--bc-muted)] hover:text-[var(--bc-ink)]"
                  >
                    {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {(mode === 'setup' || mode === 'migrate') && secret.length > 0 && (
                  <div
                    className={`mt-1.5 text-[11px] font-mono ${
                      strength === 'strong'
                        ? 'text-emerald-700 dark:text-[#00E676]'
                        : strength === 'fair'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {strengthLabel}
                  </div>
                )}
              </div>

              {(mode === 'setup' || mode === 'migrate') && (
                <div>
                  <label
                    htmlFor="pg-vault-confirm"
                    className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1"
                  >
                    {t.confirmLabel}
                  </label>
                  <input
                    id="pg-vault-confirm"
                    type={showSecret ? 'text' : 'password'}
                    autoComplete="new-password"
                    disabled={busy || cooldownSec > 0}
                    value={confirmSecret}
                    onChange={(e) => {
                      setConfirmSecret(e.target.value);
                      setErrorMsg(null);
                    }}
                    placeholder={t.placeholderPin}
                    className="w-full h-10 px-3 text-sm font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)] disabled:opacity-50"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={busy || cooldownSec > 0 || !secret}
                className="min-h-[42px] w-full px-4 inline-flex items-center justify-center gap-2 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] disabled:opacity-40 rounded-[2px] hover:opacity-90 transition-opacity"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>
                  {busy
                    ? lang === 'de'
                      ? 'Prüfe Schlüssel (PBKDF2)...'
                      : 'Deriving key (PBKDF2)...'
                    : mode === 'setup'
                      ? t.enableBtn
                      : mode === 'migrate'
                        ? lang === 'de'
                          ? 'Tresor verlustfrei migrieren'
                          : 'Migrate Vault Losslessly'
                        : lang === 'de'
                          ? 'Tresor entsperren'
                          : 'Unlock Vault'}
                </span>
              </button>
            </form>
          )}

          {/* Secondary Actions */}
          {mode === 'setup' ? (
            <div className="w-full pt-3 border-t border-[var(--bc-border)] flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onSkipSetup}
                className="text-xs font-mono text-[var(--bc-muted)] hover:text-[var(--bc-ink)]"
              >
                {t.skipSetupBtn}
              </button>
            </div>
          ) : (
            <div className="w-full pt-3 border-t border-[var(--bc-border)] flex flex-col items-center gap-2">
              {!confirmingReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmingReset(true)}
                  className="text-xs font-mono text-[var(--bc-muted)] hover:text-rose-700 dark:hover:text-rose-400 transition-colors"
                >
                  {t.forgotBtn}
                </button>
              ) : (
                <div className="w-full p-3 bg-rose-500/10 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] flex flex-col gap-2 text-center">
                  <p className="text-[11px] text-rose-700 dark:text-rose-300 leading-relaxed">
                    {t.forgotWarning}
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={onFactoryReset}
                      className="h-8 px-3 inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold bg-rose-600 text-white rounded-[2px] hover:opacity-90"
                    >
                      <RotateCcw className="w-3 h-3" />
                      {t.forgotConfirmBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingReset(false)}
                      className="h-8 px-3 text-[11px] font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px]"
                    >
                      {t.cancelBtn}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
