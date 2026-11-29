import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  Lock,
  Plus,
  Printer,
  Upload,
} from 'lucide-react';
import type {
  Language,
  ParsedVault,
  RedactionCategory,
  RedactionSpan,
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
  detectStage1Spans,
  renderRedactedText,
} from '../lib/guardEngine';
import { getCopy } from '../lib/i18n';
import type { VaultSessionKey } from '../lib/vaultCrypto';
import { FilePassphrasePrompt } from './FilePassphrasePrompt';

const MAX_CUSTOM_WORDS = 100;

interface RedactorWorkspaceProps {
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

const CATEGORY_COLORS: Record<RedactionCategory, string> = {
  NAME: 'bg-sky-500/20 text-sky-900 dark:text-sky-200 border-b border-sky-600 dark:border-sky-400',
  ADDRESS: 'bg-amber-500/20 text-amber-900 dark:text-amber-200 border-b border-amber-600 dark:border-amber-400',
  IBAN: 'bg-rose-500/25 text-rose-900 dark:text-rose-200 border-b border-rose-600 dark:border-rose-400',
  TAX_ID: 'bg-rose-500/25 text-rose-900 dark:text-rose-200 border-b border-rose-600 dark:border-rose-400',
  PHONE: 'bg-indigo-500/20 text-indigo-900 dark:text-indigo-200 border-b border-indigo-600 dark:border-indigo-400',
  EMAIL: 'bg-teal-500/20 text-teal-900 dark:text-teal-200 border-b border-teal-600 dark:border-teal-400',
  SECRET: 'bg-rose-500/30 text-rose-900 dark:text-rose-200 border-b border-rose-600 dark:border-rose-400',
  IP_ADDR: 'bg-purple-500/20 text-purple-900 dark:text-purple-200 border-b border-purple-600 dark:border-purple-400',
  FOREIGN_PII: 'bg-orange-500/20 text-orange-900 dark:text-orange-200 border-b border-orange-600 dark:border-orange-400',
  CUSTOM: 'bg-zinc-500/20 text-[var(--bc-ink)] border-b border-[var(--bc-ink)]',
};

export function RedactorWorkspace({
  lang,
  vault,
  getSessionKey,
  onTelemetryEvent,
}: RedactorWorkspaceProps) {
  const t = getCopy(lang).redactor;
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [sourceText, setSourceText] = useState('');
  const [redactionMode, setRedactionMode] = useState<'irreversible' | 'reversible'>('irreversible');
  const [irreversibleStyle, setIrreversibleStyle] = useState<'blocks' | 'tokens'>('blocks');
  const [customWords, setCustomWords] = useState<string[]>([]);
  const [customInput, setCustomInput] = useState('');
  const [inactive, setInactive] = useState<Set<string>>(() => new Set());
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [blurPreview, setBlurPreview] = useState(true);
  const [pendingCrypto, setPendingCrypto] = useState<
    | { mode: 'decrypt'; file: File }
    | { mode: 'encrypt'; text: string }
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

  const spans = useMemo(
    () => detectStage1Spans(sourceText, vault, customWords).map((span) => ({
      ...span,
      active: span.locked || !inactive.has(span.id),
    })),
    [sourceText, vault, customWords, inactive]
  );

  const updateSource = (text: string) => {
    setSourceText(text);
    setInactive(new Set());
  };

  const sanitizedOutput = useMemo(
    () => renderRedactedText(sourceText, spans, redactionMode, irreversibleStyle),
    [sourceText, spans, redactionMode, irreversibleStyle]
  );

  const activeCount = spans.filter((span) => span.active).length;

  const loadRedactorFile = async (file: File, passphrase?: string) => {
    setUploadError(null);
    setCryptoError(null);
    try {
      const loaded = await loadDocumentFile(file, {
        sessionKey: getSessionKey?.() ?? null,
        passphrase,
      });
      if (!loaded.text.trim()) {
        setUploadError(
          lang === 'de'
            ? `Keine auslesbare Textschicht in "${file.name}" gefunden (bei Scan-PDF bitte im Tab PDF & AcroForm prüfen).`
            : `No extractable text found in "${file.name}" (for scanned PDFs please use the PDF & AcroForm tab).`
        );
        return;
      }
      updateSource(loaded.text);
      setPendingCrypto(null);
      onTelemetryEvent({
        action: 'Document Loaded (Local)',
        details: `${loaded.filename} (.${loaded.detectedFormat}) · ${loaded.text.length} chars · 0 B cloud`,
        bytesSent: 0,
        latencyMs: 1,
        blockedCount: 0,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'ENCRYPTED_FILE_NEEDS_PASSPHRASE') {
        setPendingCrypto({ mode: 'decrypt', file });
        if (passphrase) {
          setCryptoError(lang === 'de' ? 'Falsche Passphrase.' : 'Wrong passphrase.');
        }
        return;
      }
      setUploadError(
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
    await loadRedactorFile(file);
  };

  const handleAddCustomWord = (e: React.FormEvent) => {
    e.preventDefault();
    const w = customInput.trim();
    if (!w || customWords.includes(w) || customWords.length >= MAX_CUSTOM_WORDS) return;
    setInactive(new Set());
    setCustomWords((prev) => [...prev, w]);
    setCustomInput('');
  };

  const toggleSpan = (span: RedactionSpan) => {
    if (span.locked) return;
    setInactive((previous) => {
      const next = new Set(previous);
      if (next.has(span.id)) next.delete(span.id);
      else next.add(span.id);
      return next;
    });
  };

  const handleCopy = async () => {
    const text = sanitizedOutput;
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    onTelemetryEvent({
      action: 'Safe Share Copy',
      details: `Copied ${redactionMode} output (${activeCount} spans redacted)`,
      bytesSent: 0,
      latencyMs: 1,
      blockedCount: 0,
    });
  };

  const handleDownload = (ext: 'txt' | 'md') => {
    const text = sanitizedOutput;
    downloadTextFile(
      text,
      `redacted-document.${ext}`,
      ext === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8'
    );
  };

  const handleSaveEncrypted = async (passphrase?: string, prebuiltText?: string) => {
    const text = prebuiltText ?? sanitizedOutput;
    const sessionKey = getSessionKey?.() ?? null;
    if (!sessionKey && !passphrase) {
      setCryptoError(null);
      setPendingCrypto({ mode: 'encrypt', text });
      return;
    }
    try {
      const bytes = new TextEncoder().encode(text);
      const encrypted = sessionKey
        ? await encryptFileBytesWithSessionKey(
            bytes,
            'redacted-document.txt',
            'text/plain;charset=utf-8',
            sessionKey,
            'document'
          )
        : await encryptFileBytesWithPassphrase(
            bytes,
            'redacted-document.txt',
            'text/plain;charset=utf-8',
            passphrase ?? '',
            'document'
          );
      await saveEncryptedFileToNormalFolder(encrypted, 'redacted-document.txt.pgenc');
      setPendingCrypto(null);
    } catch (err) {
      setCryptoError(err instanceof Error ? err.message : 'Encryption failed.');
    }
  };

  const handleCleanPrint = () => {
    window.print();
    onTelemetryEvent({
      action: 'Safe Share Print',
      details: 'Opened print/PDF view for sanitized text only',
      bytesSent: 0,
      latencyMs: 1,
      blockedCount: 0,
    });
  };

  const highlightedParts = useMemo(() => {
    const sorted = [...spans].sort((a, b) => a.start - b.start);
    const parts: React.ReactNode[] = [];
    let cursor = 0;

    sorted.forEach((span) => {
      if (span.start > cursor) {
        parts.push(<span key={`txt-${cursor}`}>{sourceText.slice(cursor, span.start)}</span>);
      }
      parts.push(
        <button
          key={span.id}
          type="button"
          onClick={() => toggleSpan(span)}
          disabled={span.locked}
          aria-pressed={span.active}
          title={`${span.category} · ${span.reason ?? ''}`}
          className={`inline px-0.5 rounded-[1px] font-mono transition-all ${
            span.active
              ? `${CATEGORY_COLORS[span.category]} ${blurPreview ? 'blur-[4px] hover:blur-[1px]' : ''}`
              : 'bg-[var(--bc-surface)] text-[var(--bc-muted)] line-through opacity-60'
          }`}
        >
          {span.locked ? '█'.repeat(span.text.length) : span.text}
        </button>
      );
      cursor = span.end;
    });

    if (cursor < sourceText.length) {
      parts.push(<span key="txt-end">{sourceText.slice(cursor)}</span>);
    }
    return parts;
  }, [sourceText, spans, blurPreview]);

  const activeMappings = useMemo(() => {
    const map = new Map<string, RedactionSpan>();
    spans
      .filter((s) => s.active && !s.locked)
      .forEach((s) => {
        if (!map.has(s.placeholder)) map.set(s.placeholder, s);
      });
    return Array.from(map.values());
  }, [spans]);


  return (
    <>
      <div className="flex flex-col gap-5 no-print">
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
              className="min-h-[38px] px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              {t.uploadLabel}
            </button>

          </div>
        </div>

        {/* Mode Controls Row */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center border border-[var(--bc-border)] bg-[var(--bc-surface)] rounded-[2px]">
            <button
              type="button"
              onClick={() => setRedactionMode('irreversible')}
              className={`px-2.5 py-1 text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
                redactionMode === 'irreversible'
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] font-semibold'
                  : 'text-[var(--bc-muted)] hover:text-[var(--bc-ink)]'
              }`}
            >
              {t.modeIrreversible}
            </button>
            <button
              type="button"
              onClick={() => setRedactionMode('reversible')}
              className={`px-2.5 py-1 text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
                redactionMode === 'reversible'
                  ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] font-semibold'
                  : 'text-[var(--bc-muted)] hover:text-[var(--bc-ink)]'
              }`}
            >
              {t.modeReversible}
            </button>
          </div>

          {redactionMode === 'irreversible' && (
            <div className="flex items-center border border-[var(--bc-border)] bg-[var(--bc-surface)] rounded-[2px]">
              <button
                type="button"
                onClick={() => setIrreversibleStyle('blocks')}
                className={`px-2.5 py-1 text-xs font-mono whitespace-nowrap shrink-0 ${
                  irreversibleStyle === 'blocks'
                    ? 'bg-[var(--bc-bg)] text-[var(--bc-ink)] font-semibold'
                    : 'text-[var(--bc-muted)]'
                }`}
              >
                {t.styleBlocks}
              </button>
              <button
                type="button"
                onClick={() => setIrreversibleStyle('tokens')}
                className={`px-2.5 py-1 text-xs font-mono whitespace-nowrap shrink-0 ${
                  irreversibleStyle === 'tokens'
                    ? 'bg-[var(--bc-bg)] text-[var(--bc-ink)] font-semibold'
                    : 'text-[var(--bc-muted)]'
                }`}
              >
                {t.styleTokens}
              </button>
            </div>
          )}
        </div>

        {/* Custom Blocklist Bar */}
        <form onSubmit={handleAddCustomWord} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            placeholder={t.addCustomPlaceholder}
            className="flex-1 min-w-[240px] h-10 px-3 text-xs font-mono bg-[var(--bc-surface)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
          />
          <button
            type="submit"
            className="h-10 px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            {t.addCustomBtn}
          </button>
          {customWords.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => {
                setInactive(new Set());
                setCustomWords((prev) => prev.filter((word) => word !== w));
              }}
              className="h-10 px-2.5 text-xs font-mono bg-[var(--bc-surface)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] hover:border-rose-500"
            >
              {w} ×
            </button>
          ))}
        </form>


        {pendingCrypto && (
          <FilePassphrasePrompt
            lang={lang}
            mode={pendingCrypto.mode}
            error={cryptoError}
            title={
              pendingCrypto.mode === 'decrypt'
                ? lang === 'de'
                  ? 'Verschlüsseltes Dokument entsperren'
                  : 'Unlock encrypted document'
                : lang === 'de'
                  ? 'Geschwärzten Text verschlüsselt speichern (.pgenc)'
                  : 'Save redacted text encrypted (.pgenc)'
            }
            onSubmit={async (pw) => {
              if (pendingCrypto.mode === 'decrypt') {
                await loadRedactorFile(pendingCrypto.file, pw);
              } else {
                await handleSaveEncrypted(pw, pendingCrypto.text);
              }
            }}
            onCancel={() => {
              setPendingCrypto(null);
              setCryptoError(null);
            }}
          />
        )}

        {uploadError && (
          <div className="p-3 bg-rose-500/10 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] text-xs font-mono text-rose-700 dark:text-rose-300">
            {uploadError}
          </div>
        )}

        {/* Side-by-Side Workbench */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-stretch">
          <div className="flex flex-col bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--bc-border)]">
              <span className="text-xs font-mono font-medium text-[var(--bc-ink)]">
                {t.originalHeader}
              </span>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--bc-ink)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={blurPreview}
                    onChange={(e) => setBlurPreview(e.target.checked)}
                    className="accent-[var(--bc-accent)]"
                  />
                  <Eye className="w-3 h-3 text-[var(--bc-accent)]" />
                  <span>Gaussian Blur</span>
                </label>
                <span className="text-xs font-mono text-[var(--bc-muted)] tabular-nums">
                  {spans.filter((s) => s.active).length} / {spans.length} {t.detectedSpans}
                </span>
              </div>
            </div>

            <div className="p-4 bg-[var(--bc-surface-alt)] font-mono text-[12.5px] leading-6 text-[var(--bc-ink)] whitespace-pre-wrap border-b border-[var(--bc-border)] min-h-[160px]">
              {highlightedParts}
            </div>

            <textarea
              value={sourceText}
              onChange={(e) => updateSource(e.target.value)}
              spellCheck={false}
              aria-label="Source document text"
              className="w-full min-h-[130px] flex-1 p-4 bg-[var(--bc-bg)] text-[var(--bc-ink)] font-mono text-[12px] leading-5 resize-y focus:outline-none"
            />
          </div>

          <div className="flex flex-col bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--bc-border)]">
              <span className="text-xs font-mono font-medium text-[var(--bc-ink)]">
                {t.redactedHeader}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  {copied ? (
                    <Check className="w-3 h-3 text-emerald-600 dark:text-[#00E676]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  {t.copyOutput}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload('txt')}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <Download className="w-3 h-3" />
                  {t.downloadTxt}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload('md')}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <Download className="w-3 h-3" />
                  {t.downloadMd}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveEncrypted()}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-accent)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <Lock className="w-3 h-3" />
                  .pgenc
                </button>
                <button
                  type="button"
                  onClick={handleCleanPrint}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3 h-3" />
                  {t.printCleanPdf}
                </button>
              </div>
            </div>

            <pre className="flex-1 p-4 bg-[var(--bc-surface-alt)] font-mono text-[12.5px] leading-6 text-emerald-800 dark:text-[#00E676] whitespace-pre-wrap overflow-y-auto min-h-[260px]">
              {sanitizedOutput}
            </pre>

            {redactionMode === 'reversible' && activeMappings.length > 0 && (
              <div className="p-3 border-t border-[var(--bc-border)] bg-[var(--bc-surface)]">
                <div className="text-[11px] font-mono font-medium text-[var(--bc-ink)] mb-2">
                  {t.mappingTitle}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[120px] overflow-y-auto">
                  {activeMappings.map((m) => (
                    <div
                      key={m.placeholder}
                      className="flex items-center justify-between gap-2 px-2 py-1 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px] text-[11px] font-mono"
                    >
                      <span className="text-[var(--bc-accent)]">{m.placeholder}</span>
                      <span className="text-[var(--bc-muted)] truncate">{m.text}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="hidden print:block p-8 font-mono text-xs leading-6 whitespace-pre-wrap text-black bg-white">
        {sanitizedOutput}
      </div>
    </>
  );
}
