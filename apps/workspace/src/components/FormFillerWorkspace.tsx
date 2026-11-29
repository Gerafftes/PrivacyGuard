import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  Lock,
  Play,
  ShieldAlert,
  SkipForward,
  Upload,
} from 'lucide-react';
import type {
  FormFillItem,
  FormFillResponse,
  Language,
  ParsedVault,
} from '../types/privacy';
import {
  copyToClipboard,
  downloadTextFile,
} from '../lib/browserUtils';
import {
  loadDocumentFile,
  SUPPORTED_DOCUMENT_ACCEPT,
} from '../lib/documentLoader';
import {
  encryptFileBytesWithPassphrase,
  encryptFileBytesWithSessionKey,
  saveEncryptedFileToNormalFolder,
} from '../lib/fileCrypto';
import {
  enforceFormOutputGuard,
  localFillForm,
  scrubOutputLeaks,
} from '../lib/guardEngine';
import { getCopy } from '../lib/i18n';
import type { VaultSessionKey } from '../lib/vaultCrypto';
import { FilePassphrasePrompt } from './FilePassphrasePrompt';
import { PolicyBadge } from './PolicyBadge';

interface FormFillerWorkspaceProps {
  lang: Language;
  vault: ParsedVault;
  getSessionKey?: () => VaultSessionKey | null;
  onTelemetryEvent: (args: {
    action: string;
    details: string;
    bytesSent: number;
    latencyMs: number;
    blockedCount: number;
  }) => void;
}

export function FormFillerWorkspace({
  lang,
  vault,
  getSessionKey,
  onTelemetryEvent,
}: FormFillerWorkspaceProps) {
  const t = getCopy(lang).forms;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [formInput, setFormInput] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<FormFillResponse | null>(null);
  const [copiedType, setCopiedType] = useState<string | null>(null);
  const [showInspector, setShowInspector] = useState(false);
  const [pendingCrypto, setPendingCrypto] = useState<
    | { mode: 'decrypt'; file: File }
    | { mode: 'encrypt'; jsonText: string }
    | null
  >(null);
  const [cryptoError, setCryptoError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const loadFormFile = async (file: File, passphrase?: string) => {
    setErrorMsg(null);
    setCryptoError(null);
    try {
      const loaded = await loadDocumentFile(file, {
        preserveMarkup: true,
        sessionKey: getSessionKey?.() ?? null,
        passphrase,
      });
      if (!loaded.text.trim()) {
        setErrorMsg(
          lang === 'de'
            ? `Keine auslesbare Textschicht in "${file.name}" gefunden.`
            : `No extractable text found in "${file.name}".`
        );
        return;
      }
      setFormInput(loaded.text);
      setResult(null);
      setPendingCrypto(null);
    } catch (err) {
      if (err instanceof Error && err.message === 'ENCRYPTED_FILE_NEEDS_PASSPHRASE') {
        setPendingCrypto({ mode: 'decrypt', file });
        if (passphrase) {
          setCryptoError(lang === 'de' ? 'Falsche Passphrase.' : 'Wrong passphrase.');
        }
        return;
      }
      setErrorMsg(
        err instanceof Error
          ? err.message
          : lang === 'de'
            ? 'Datei konnte nicht gelesen werden.'
            : 'Failed to read selected file.'
      );
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await loadFormFile(file);
  };

  const handleAnalyze = () => {
    if (!formInput.trim()) return;
    setResult(null);
    setErrorMsg(null);
    const started = performance.now();
    const localResult = localFillForm(formInput, vault, lang);
    const { safeFills, blockedLeaksCount } = enforceFormOutputGuard(localResult.fills, vault);
    const protectedLabel = (value: string | null) =>
      value === null ? null : scrubOutputLeaks(value, vault).sanitized;
    const fills = safeFills.map((item) => ({
      ...item,
      targetField: protectedLabel(item.targetField) ?? '',
      sourceKey: protectedLabel(item.sourceKey),
      sourceSection: protectedLabel(item.sourceSection),
    }));
    const latencyMs = Math.round(performance.now() - started);
    const totalBlocked = blockedLeaksCount + Number(localResult.injectionDetected);

    setResult({
      fills,
      injectionDetected: localResult.injectionDetected,
      suspiciousExcerpt: protectedLabel(localResult.suspiciousExcerpt ?? null) ?? undefined,
      blockedLeaksCount: totalBlocked,
      latencyMs,
    });
    onTelemetryEvent({
      action: 'Form Fill (Local)',
      details: `${fills.length} fields analyzed`,
      bytesSent: 0,
      latencyMs,
      blockedCount: totalBlocked,
    });
  };

  const setAskDecision = (id: string, decision: 'approved' | 'skipped') => {
    if (!result) return;
    setResult({
      ...result,
      fills: result.fills.map((f) =>
        f.id === id && f.policy === 'ask'
          ? {
              ...f,
              consentStatus: decision,
              approved: decision === 'approved',
            }
          : f
      ),
    });
  };

  const setAllAskDecision = (decision: 'approved' | 'skipped') => {
    if (!result) return;
    setResult({
      ...result,
      fills: result.fills.map((f) =>
        f.policy === 'ask' && f.proposedValue !== null
          ? {
              ...f,
              consentStatus: decision,
              approved: decision === 'approved',
            }
          : f
      ),
    });
  };

  const assignManualVaultField = (fillId: string, selectedVaultKey: string) => {
    if (!result) return;
    const vf = vault.fields.find((f) => f.key === selectedVaultKey);
    if (!vf) return;
    const fills = result.fills.map((item): FormFillItem => {
      if (item.id !== fillId) return item;
      if (vf.effectivePolicy === 'never') {
        return {
          ...item,
          sourceKey: vf.key,
          sourceSection: vf.section,
          policy: 'never',
          proposedValue: null,
          approved: false,
          consentStatus: undefined,
          ambiguousCandidates: undefined,
        };
      }
      return {
        ...item,
        sourceKey: vf.key,
        sourceSection: vf.section,
        policy: vf.effectivePolicy,
        proposedValue: vf.value.trim() || null,
        approved: vf.effectivePolicy === 'auto' && vf.value.trim().length > 0,
        consentStatus: vf.effectivePolicy === 'ask' ? 'pending' : undefined,
        ambiguousCandidates: undefined,
      };
    });
    const { safeFills, blockedLeaksCount } = enforceFormOutputGuard(fills, vault);
    setResult({ ...result, fills: safeFills, blockedLeaksCount });
  };

  const buildApprovedExportRows = () => {
    if (!result) return [];
    return result.fills.filter((f) => (f.policy === 'auto' || (f.policy === 'ask' && f.consentStatus === 'approved')) && f.approved && f.proposedValue !== null);
  };

  const handleCopyMarkdown = async () => {
    const rows = buildApprovedExportRows();
    const md = rows.map((r) => `- ${r.targetField}: ${r.proposedValue}`).join('\n');
    const ok = await copyToClipboard(md);
    if (!ok) return;
    setCopiedType('md');
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedType(null), 1500);
  };

  const handleExportJson = () => {
    const rows = buildApprovedExportRows();
    const obj: Record<string, string> = {};
    rows.forEach((r) => {
      if (r.proposedValue !== null) obj[r.targetField] = r.proposedValue;
    });
    downloadTextFile(JSON.stringify(obj, null, 2), 'filled-form.json', 'application/json;charset=utf-8');
  };

  const handleDownloadText = () => {
    const rows = buildApprovedExportRows();
    const txt = rows.map((r) => `${r.targetField}: ${r.proposedValue}`).join('\n');
    downloadTextFile(txt, 'filled-form.txt', 'text/plain;charset=utf-8');
  };

  const handleSaveEncryptedForm = async (passphrase?: string, prebuiltJson?: string) => {
    const rows = buildApprovedExportRows();
    const obj: Record<string, string> = {};
    rows.forEach((r) => {
      if (r.proposedValue !== null) obj[r.targetField] = r.proposedValue;
    });
    const jsonText = prebuiltJson ?? JSON.stringify(obj, null, 2);
    const sessionKey = getSessionKey?.() ?? null;
    if (!sessionKey && !passphrase) {
      setCryptoError(null);
      setPendingCrypto({ mode: 'encrypt', jsonText });
      return;
    }
    try {
      const bytes = new TextEncoder().encode(jsonText);
      const encrypted = sessionKey
        ? await encryptFileBytesWithSessionKey(
            bytes,
            'filled-form.json',
            'application/json;charset=utf-8',
            sessionKey,
            'document'
          )
        : await encryptFileBytesWithPassphrase(
            bytes,
            'filled-form.json',
            'application/json;charset=utf-8',
            passphrase ?? '',
            'document'
          );
      await saveEncryptedFileToNormalFolder(encrypted, 'filled-form.json.pgenc');
      setPendingCrypto(null);
    } catch (err) {
      setCryptoError(err instanceof Error ? err.message : 'Encryption failed.');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5 pb-4 border-b border-[var(--bc-border)]">
        <div className="max-w-3xl min-w-0 flex-1">
          <h1 className="text-lg font-semibold text-[var(--bc-ink)] tracking-tight">
            {t.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept={SUPPORTED_DOCUMENT_ACCEPT}
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[38px] px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            {t.uploadLabel}
          </button>

          <button
            type="button"
            onClick={handleAnalyze}
            disabled={!formInput.trim()}
            className="min-h-[38px] px-4 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] disabled:opacity-50 rounded-[2px] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            {t.analyzeBtn}
          </button>
        </div>
      </div>

      {/* Prompt Injection Alert */}
      {result?.injectionDetected && (
        <div className="p-4 bg-rose-500/10 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-mono font-semibold text-rose-700 dark:text-rose-300">
              {t.injectionBannerTitle}
            </div>
            <p className="text-xs text-rose-800 dark:text-rose-200/80 mt-1">
              {result.injectionEvidence || t.injectionBannerDesc}
            </p>
            {result.suspiciousExcerpt && (
              <pre className="mt-2 p-2 text-[11px] font-mono bg-[var(--bc-bg)] text-rose-700 dark:text-rose-300 border border-rose-600/30 dark:border-rose-400/30 rounded-[2px] overflow-x-auto">
                {result.suspiciousExcerpt}
              </pre>
            )}
          </div>
        </div>
      )}

      {pendingCrypto && (
        <FilePassphrasePrompt
          lang={lang}
          mode={pendingCrypto.mode}
          error={cryptoError}
          title={
            pendingCrypto.mode === 'decrypt'
              ? lang === 'de'
                ? 'Verschlüsseltes Formular entsperren'
                : 'Unlock encrypted form file'
              : lang === 'de'
                ? 'Formular verschlüsselt speichern (.pgenc)'
                : 'Save form encrypted (.pgenc)'
          }
          onSubmit={async (pw) => {
            if (pendingCrypto.mode === 'decrypt') {
              await loadFormFile(pendingCrypto.file, pw);
            } else {
              await handleSaveEncryptedForm(pw, pendingCrypto.jsonText);
            }
          }}
          onCancel={() => {
            setPendingCrypto(null);
            setCryptoError(null);
          }}
        />
      )}

      {errorMsg && (
        <div className="p-3 bg-rose-500/10 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] text-xs font-mono text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Main Split: Form Input + Review Table/Cards */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-5 flex flex-col bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--bc-border)]">
            <span className="text-xs font-mono text-[var(--bc-ink)]">
              {lang === 'de' ? 'Formular-Eingabe' : 'Form Input'}
            </span>
          </div>
          <textarea
            value={formInput}
            onChange={(event) => {
              setFormInput(event.target.value);
              setResult(null);
            }}
            placeholder={t.inputPlaceholder}
            spellCheck={false}
            className="w-full min-h-[200px] xl:min-h-[380px] flex-1 p-4 bg-[var(--bc-surface-alt)] text-[var(--bc-ink)] font-mono text-[12px] leading-6 resize-y focus:outline-none"
          />
        </div>

        <div className="xl:col-span-7 flex flex-col bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--bc-border)]">
            <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
              <span className="font-semibold text-[var(--bc-ink)]">
                {result ? `${result.fills.length} Fields` : 'Review & Consent'}
              </span>
              {result && (
                <span className="text-[var(--bc-muted)] tabular-nums">
                  {lang === 'de' ? 'Lokale Regeln' : 'Local rules'} · {result.latencyMs} ms
                </span>
              )}
            </div>

            {result && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAllAskDecision('approved')}
                  className="px-2.5 py-1 text-[11px] font-mono bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-600/40 dark:border-amber-400/40 rounded-[2px] whitespace-nowrap shrink-0"
                >
                  {t.approveAllAsk}
                </button>
                <button
                  type="button"
                  onClick={() => setAllAskDecision('skipped')}
                  className="px-2.5 py-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-muted)] hover:text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  {t.skipAllAsk}
                </button>
                <button
                  type="button"
                  onClick={() => setShowInspector((v) => !v)}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-accent)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <Code2 className="w-3 h-3" />
                  {(lang === 'de' ? 'Export prüfen' : 'Inspect export')}
                </button>
                <button
                  type="button"
                  onClick={handleCopyMarkdown}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  {copiedType === 'md' ? (
                    <Check className="w-3 h-3 text-emerald-600 dark:text-[#00E676]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  {t.exportMarkdown}
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <Download className="w-3 h-3" />
                  {t.exportJson}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadText}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3 h-3" />
                  {t.exportText}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveEncryptedForm()}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-accent)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  .pgenc
                </button>
              </div>
            )}
          </div>

          {showInspector && result && (
            <div className="p-4 border-b border-[var(--bc-border)] bg-[var(--bc-bg)] flex flex-col gap-3">
              <h2 className="text-xs font-mono text-[var(--bc-ink)]">{lang === 'de' ? 'Aktuelle Exportvorschau' : 'Current export preview'}</h2>
              <pre className="p-2.5 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] text-[11px] font-mono max-h-[160px] overflow-auto whitespace-pre-wrap">
                {JSON.stringify(Object.fromEntries(buildApprovedExportRows().map((item) => [item.targetField, item.proposedValue])), null, 2)}
              </pre>
            </div>
          )}

          {!result ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center bg-[var(--bc-surface-alt)]">
              <FileText className="w-8 h-8 text-[var(--bc-muted)] mb-3" />
              <div className="text-sm font-mono font-medium text-[var(--bc-ink)]">
                {t.emptyTitle}
              </div>
              <p className="text-xs text-[var(--bc-muted)] mt-1 max-w-md">{t.emptyDesc}</p>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto flex-1 bg-[var(--bc-surface-alt)]">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--bc-border)] text-[11px] font-mono text-[var(--bc-muted)] bg-[var(--bc-surface)]">
                      <th className="py-2.5 px-3 font-medium">{t.colField}</th>
                      <th className="py-2.5 px-3 font-medium">{t.colValue}</th>
                      <th className="py-2.5 px-3 font-medium">{t.colSource}</th>
                      <th className="py-2.5 px-3 font-medium">{t.colPolicy}</th>
                      <th className="py-2.5 px-3 font-medium text-right">{t.colAction}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--bc-border)] text-xs">
                    {result.fills.map((item) => (
                      <tr key={item.id} className="hover:bg-[var(--bc-surface)] transition-colors">
                        <td className="py-2.5 px-3 font-mono font-medium text-[var(--bc-ink)]">
                          {item.targetField}
                        </td>
                        <td className="py-2.5 px-3 font-mono">
                          {item.policy === 'never' ? (
                            <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-400">
                              <Lock className="w-3 h-3" />
                              {t.blockedNever}
                            </span>
                          ) : item.policy === 'ask' && item.consentStatus !== 'approved' && item.proposedValue !== null ? (
                            <span className="text-[var(--bc-muted)]">{lang === 'de' ? 'Freigabe ausstehend' : 'Consent pending'}</span>
                          ) : item.proposedValue === null ? (
                            <span className="text-[var(--bc-muted)] italic">{t.missingValue}</span>
                          ) : (
                            <span
                              className={
                                item.approved
                                  ? 'text-[var(--bc-ink)]'
                                  : 'text-[var(--bc-muted)] line-through'
                              }
                            >
                              {item.proposedValue}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[var(--bc-muted)]">
                          {item.sourceSection
                            ? `${item.sourceSection}${item.sourceKey ? ` · ${item.sourceKey}` : ''}`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          <PolicyBadge policy={item.policy} />
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {item.policy === 'ask' && item.proposedValue !== null && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setAskDecision(item.id, 'approved')}
                                className={`px-2.5 py-1 text-[11px] font-mono rounded-[2px] border transition-colors whitespace-nowrap shrink-0 ${
                                  item.consentStatus === 'approved'
                                    ? 'bg-emerald-500/20 text-emerald-800 dark:text-[#00E676] border-emerald-600/50 dark:border-[#00E676]/50 font-semibold'
                                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/40 dark:border-amber-400/40'
                                }`}
                              >
                                {item.consentStatus === 'approved' ? t.allowedAsk : t.allowAsk}
                              </button>
                              <button
                                type="button"
                                onClick={() => setAskDecision(item.id, 'skipped')}
                                className={`px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono rounded-[2px] border transition-colors whitespace-nowrap shrink-0 ${
                                  item.consentStatus === 'skipped'
                                    ? 'bg-[var(--bc-surface)] text-[var(--bc-ink)] border-[var(--bc-ink)] font-semibold'
                                    : 'bg-[var(--bc-bg)] text-[var(--bc-muted)] border-[var(--bc-border)] hover:text-[var(--bc-ink)]'
                                }`}
                              >
                                <SkipForward className="w-3 h-3" />
                                {item.consentStatus === 'skipped' ? t.skippedAsk : t.skipAsk}
                              </button>
                            </div>
                          )}
                          {item.policy === 'missing' &&
                            item.ambiguousCandidates &&
                            item.ambiguousCandidates.length > 0 && (
                              <select
                                aria-label={`Choose vault field for ${item.targetField}`}
                                defaultValue=""
                                onChange={(e) => {
                                  if (e.target.value) assignManualVaultField(item.id, e.target.value);
                                }}
                                className="h-7 px-2 text-[11px] font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-amber-600/50 dark:border-amber-400/50 rounded-[2px]"
                              >
                                <option value="">
                                  {lang === 'de' ? 'Feld wählen...' : 'Select field...'}
                                </option>
                                {item.ambiguousCandidates.map((c) => (
                                  <option key={c.key} value={c.key}>
                                    {c.key} [{c.policy}]
                                  </option>
                                ))}
                              </select>
                            )}
                          {item.policy === 'never' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-rose-700 dark:text-rose-400">
                              <Lock className="w-3 h-3" />
                              locked
                            </span>
                          )}
                          {item.policy === 'auto' && (
                            <span className="text-[11px] font-mono text-emerald-700 dark:text-[#00E676]">
                              auto
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card Stack */}
              <div className="md:hidden divide-y divide-[var(--bc-border)] flex-1 bg-[var(--bc-surface-alt)]">
                {result.fills.map((item) => (
                  <div key={item.id} className="p-4 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-mono font-semibold text-[var(--bc-ink)]">
                        {item.targetField}
                      </span>
                      <PolicyBadge policy={item.policy} />
                    </div>

                    <div className="text-xs font-mono">
                      {item.policy === 'never' ? (
                        <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-400">
                          <Lock className="w-3.5 h-3.5" />
                          {t.blockedNever}
                        </span>
                      ) : item.policy === 'ask' && item.consentStatus !== 'approved' && item.proposedValue !== null ? (
                        <span className="text-[var(--bc-muted)]">{lang === 'de' ? 'Freigabe ausstehend' : 'Consent pending'}</span>
                      ) : item.proposedValue === null ? (
                        <span className="text-[var(--bc-muted)] italic">{t.missingValue}</span>
                      ) : (
                        <span
                          className={
                            item.approved
                              ? 'text-[var(--bc-ink)]'
                              : 'text-[var(--bc-muted)] line-through'
                          }
                        >
                          {item.proposedValue}
                        </span>
                      )}
                    </div>

                    {item.sourceSection && (
                      <div className="text-[11px] font-mono text-[var(--bc-muted)]">
                        {item.sourceSection}
                        {item.sourceKey ? ` · ${item.sourceKey}` : ''}
                      </div>
                    )}

                    {item.policy === 'missing' &&
                      item.ambiguousCandidates &&
                      item.ambiguousCandidates.length > 0 && (
                        <select
                          aria-label={`Choose vault field for ${item.targetField}`}
                          defaultValue=""
                          onChange={(e) => {
                            if (e.target.value) assignManualVaultField(item.id, e.target.value);
                          }}
                          className="min-h-[40px] w-full px-2.5 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-amber-600/50 dark:border-amber-400/50 rounded-[2px]"
                        >
                          <option value="">
                            {lang === 'de' ? 'Tresor-Feld wählen...' : 'Select vault field...'}
                          </option>
                          {item.ambiguousCandidates.map((c) => (
                            <option key={c.key} value={c.key}>
                              {c.key} [{c.policy}]
                            </option>
                          ))}
                        </select>
                      )}

                    {item.policy === 'ask' && item.proposedValue !== null && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setAskDecision(item.id, 'approved')}
                          className={`min-h-[44px] px-3 text-xs font-mono rounded-[2px] border whitespace-nowrap ${
                            item.consentStatus === 'approved'
                              ? 'bg-emerald-500/20 text-emerald-800 dark:text-[#00E676] border-emerald-600/50 dark:border-[#00E676]/50 font-semibold'
                              : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/40 dark:border-amber-400/40'
                          }`}
                        >
                          {item.consentStatus === 'approved' ? t.allowedAsk : t.allowAsk}
                        </button>
                        <button
                          type="button"
                          onClick={() => setAskDecision(item.id, 'skipped')}
                          className={`min-h-[44px] px-3 text-xs font-mono rounded-[2px] border whitespace-nowrap ${
                            item.consentStatus === 'skipped'
                              ? 'bg-[var(--bc-surface)] text-[var(--bc-ink)] border-[var(--bc-ink)] font-semibold'
                              : 'bg-[var(--bc-bg)] text-[var(--bc-muted)] border-[var(--bc-border)]'
                          }`}
                        >
                          {item.consentStatus === 'skipped' ? t.skippedAsk : t.skipAsk}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
