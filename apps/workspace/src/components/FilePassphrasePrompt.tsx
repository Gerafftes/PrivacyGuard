import React, { useState } from 'react';
import { Eye, EyeOff, Lock, X } from 'lucide-react';
import type { Language } from '../types/privacy';
import { isValidPassphrase } from '../lib/passcode';

interface FilePassphrasePromptProps {
  lang: Language;
  mode: 'encrypt' | 'decrypt';
  title: string;
  subtitle?: string;
  busy?: boolean;
  error?: string | null;
  onSubmit: (passphrase: string) => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Compact inline passphrase bar used when:
 * - Encrypting files/folders while the Vault is in RAM-only mode (no active VaultSessionKey)
 * - Decrypting a .pgenc / .pgvault file encrypted with a different passphrase
 */
export function FilePassphrasePrompt({
  lang,
  mode,
  title,
  subtitle,
  busy = false,
  error,
  onSubmit,
  onCancel,
}: FilePassphrasePromptProps) {
  const [passphrase, setPassphrase] = useState('');
  const [show, setShow] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = passphrase;
    if (!trimmed) {
      setLocalError(
        lang === 'de' ? 'Bitte eine Passphrase eingeben.' : 'Please enter a passphrase.'
      );
      return;
    }
    if (mode === 'encrypt' && !isValidPassphrase(trimmed)) {
      setLocalError(
        lang === 'de'
          ? 'Mindestens 10 Zeichen mit 2 Zeichentypen (oder 14+ Zeichen).'
          : 'At least 10 characters with 2 character types (or 14+ characters).'
      );
      return;
    }
    setLocalError(null);
    void onSubmit(trimmed);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="p-3.5 bg-[var(--bc-surface)] border border-[var(--bc-accent)] rounded-[2px] flex flex-col gap-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <Lock className="w-4 h-4 text-[var(--bc-accent)] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-xs font-mono font-semibold text-[var(--bc-ink)]">{title}</div>
            {subtitle && <div className="text-[11px] text-[var(--bc-muted)] mt-0.5">{subtitle}</div>}
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label={lang === 'de' ? 'Schließen' : 'Close'}
          className="p-1 text-[var(--bc-muted)] hover:text-[var(--bc-ink)] shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[200px] flex items-center gap-1.5">
          <input
            type={show ? 'text' : 'password'}
            value={passphrase}
            onChange={(e) => {
              setPassphrase(e.target.value);
              if (localError) setLocalError(null);
            }}
            autoComplete="off"
            autoFocus
            placeholder={
              mode === 'encrypt'
                ? lang === 'de'
                  ? 'Starke Passphrase für AES-256-GCM...'
                  : 'Strong passphrase for AES-256-GCM...'
                : lang === 'de'
                  ? 'Datei-Passphrase zum Entschlüsseln...'
                  : 'File passphrase to decrypt...'
            }
            className="flex-1 h-9 px-3 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            aria-label={show ? 'Hide passphrase' : 'Show passphrase'}
            className="h-9 w-9 inline-flex items-center justify-center bg-[var(--bc-bg)] border border-[var(--bc-border)] text-[var(--bc-muted)] hover:text-[var(--bc-ink)] rounded-[2px] shrink-0"
          >
            {show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="h-9 px-3.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] disabled:opacity-50 rounded-[2px] hover:opacity-90 whitespace-nowrap shrink-0"
        >
          {busy
            ? lang === 'de'
              ? 'Verarbeite...'
              : 'Processing...'
            : mode === 'encrypt'
              ? lang === 'de'
                ? 'Verschlüsseln'
                : 'Encrypt'
              : lang === 'de'
                ? 'Entschlüsseln'
                : 'Decrypt'}
        </button>
      </div>

      {(localError || error) && (
        <div className="text-xs font-mono text-rose-700 dark:text-rose-300">
          {localError || error}
        </div>
      )}
    </form>
  );
}
