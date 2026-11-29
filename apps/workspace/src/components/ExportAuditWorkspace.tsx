import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  AikidoChecklistState,
  AuditEntry,
  Language,
  ParsedVault,
} from '../types/privacy';
import { copyToClipboard, downloadTextFile } from '../lib/browserUtils';
import { detectStage1Spans } from '../lib/guardEngine';
import { getCopy } from '../lib/i18n';
import { generateCompanionScaffolds } from '../lib/scaffoldGenerator';

type ScannerStatus = AikidoChecklistState['sastStatus'];

interface ExportAuditWorkspaceProps {
  lang: Language;
  parsedVault: ParsedVault;
  auditLog: AuditEntry[];
  onClearAudit: () => void;

}

export function ExportAuditWorkspace({
  lang,
  parsedVault,
  auditLog,
  onClearAudit,
}: ExportAuditWorkspaceProps) {
  const t = getCopy(lang).exportStudio;
  const files = useMemo(
    () => generateCompanionScaffolds(parsedVault),
    [parsedVault]
  );

  const [selectedId, setSelectedId] = useState(files[0].id);
  const [copied, setCopied] = useState(false);
  const [copiedHandoff, setCopiedHandoff] = useState(false);
  const copyFileTimerRef = useRef<number | null>(null);
  const copyHandoffTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyFileTimerRef.current !== null) window.clearTimeout(copyFileTimerRef.current);
      if (copyHandoffTimerRef.current !== null) window.clearTimeout(copyHandoffTimerRef.current);
    };
  }, []);

  const [aikidoState, setAikidoState] = useState<AikidoChecklistState>({
    chatAndVaultVerified: false,
    formApproveSkipVerified: false,
    redactionExactSpanVerified: false,
    aikidoLocalScanRun: false,
    llamaServerVerified: false,
    usedNoSnippetsFlag: false,
    sastStatus: 'not-run',
    secretsStatus: 'not-run',
    scaStatus: 'not-run',
    sanitizedFixCount: 0,
    sanitizedNote: '',
  });

  const activeFile = files.find((f) => f.id === selectedId) ?? files[0];

  const handoffMarkdown = useMemo(() => {
    const chk = (ok: boolean) => (ok ? '[x]' : '[ ]');
    const trimmedNote = aikidoState.sanitizedNote.trim();

    if (lang === 'en') {
      const noteLine = trimmedNote ? `\n- Sanitized note: ${trimmedNote}` : '';
      return `### Manual handoff (App & Aikido)

#### Acceptance Checklist
- ${chk(aikidoState.chatAndVaultVerified)} Chat & Vault: Guided setup writes field rules to \`agent.md\`, Vault editing verified
- ${chk(aikidoState.formApproveSkipVerified)} Form: \`[auto]\` applied, \`[ask]\` (Approve & Skip) tested, \`- IBAN [never]\` strictly locked
- ${chk(aikidoState.redactionExactSpanVerified)} Redaction: Preview verified on exact verbatim spans
- ${chk(aikidoState.aikidoLocalScanRun)} Aikido local: Project folder scanned locally (${aikidoState.usedNoSnippetsFlag ? '`--no-snippets` enabled' : 'without `--no-snippets`'})
- ${chk(aikidoState.llamaServerVerified)} Local model: Integration with \`llama-server\` (\`127.0.0.1:8080\`) verified

#### Aikido Scan Status (sanitized, no raw findings)
- SAST: \`${aikidoState.sastStatus}\`
- Secrets: \`${aikidoState.secretsStatus}\`
- Dependencies (SCA): \`${aikidoState.scaStatus}\`
- Sanitized fixes applied: ${aikidoState.sanitizedFixCount}${noteLine}

_This checklist records manually entered results. Keep personal data, tokens, raw findings, and test documents local._`;
    }

    const noteLine = trimmedNote ? `\n- Bereinigte Anmerkung: ${trimmedNote}` : '';
    return `### Manuelle Übergabe (App & Aikido)

#### Abnahme-Checkliste
- ${chk(aikidoState.chatAndVaultVerified)} Chat & Tresor: Geführtes Setup schreibt Feldregeln in \`agent.md\`, Bearbeitung im Tresor geprüft
- ${chk(aikidoState.formApproveSkipVerified)} Formular: \`[auto]\` übernommen, \`[ask]\` (Freigeben & Überspringen) getestet, \`- IBAN [never]\` strikt gesperrt
- ${chk(aikidoState.redactionExactSpanVerified)} Schwärzung: Vorschau auf exakte Fundstellen geprüft
- ${chk(aikidoState.aikidoLocalScanRun)} Aikido lokal: Projektordner lokal gescannt (${aikidoState.usedNoSnippetsFlag ? '`--no-snippets` aktiv' : 'ohne `--no-snippets`'})
- ${chk(aikidoState.llamaServerVerified)} Lokales Modell: Integration mit \`llama-server\` (\`127.0.0.1:8080\`) geprüft

#### Aikido Scan-Status (bereinigt, ohne Roh-Findings)
- SAST: \`${aikidoState.sastStatus}\`
- Secrets: \`${aikidoState.secretsStatus}\`
- Dependencies (SCA): \`${aikidoState.scaStatus}\`
- Bereinigte Korrekturpunkte: ${aikidoState.sanitizedFixCount}${noteLine}

_Diese Checkliste enthält manuell eingetragene Ergebnisse. Halte persönliche Daten, Tokens, Roh-Findings und Testdokumente lokal._`;
  }, [aikidoState, lang]);

  const detectedLeaksInHandoff = useMemo(
    () => detectStage1Spans(handoffMarkdown, parsedVault),
    [handoffMarkdown, parsedVault]
  );

  const handoffHasPii = detectedLeaksInHandoff.length > 0;

  const handleCopyHandoff = async () => {
    if (handoffHasPii) return;
    const ok = await copyToClipboard(handoffMarkdown);
    if (!ok) return;
    setCopiedHandoff(true);
    if (copyHandoffTimerRef.current !== null) window.clearTimeout(copyHandoffTimerRef.current);
    copyHandoffTimerRef.current = window.setTimeout(() => setCopiedHandoff(false), 1800);
  };

  const handleCopy = async () => {
    const ok = await copyToClipboard(activeFile.content);
    if (!ok) return;
    setCopied(true);
    if (copyFileTimerRef.current !== null) window.clearTimeout(copyFileTimerRef.current);
    copyFileTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    downloadTextFile(
      activeFile.content,
      activeFile.filename.split('/').pop() || 'export.txt',
      'text/plain;charset=utf-8'
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="pb-4 border-b border-[var(--bc-border)]">
        <h1 className="text-lg font-semibold text-[var(--bc-ink)] tracking-tight">
          {t.title}
        </h1>
      </div>

      {/* Issue #1 Acceptance & Aikido Sanitized Handoff Generator */}
      <div className="bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 border-b border-[var(--bc-border)]">
          <div className="text-sm font-mono font-semibold text-[var(--bc-ink)]">
            {t.handoffTitle}
          </div>
          <button
            type="button"
            onClick={handleCopyHandoff}
            disabled={handoffHasPii}
            className="min-h-[38px] px-3.5 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] disabled:opacity-40 rounded-[2px] hover:opacity-90 whitespace-nowrap shrink-0"
          >
            {copiedHandoff ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedHandoff ? t.copied : t.copyHandoff}
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 xl:grid-cols-12 gap-5 bg-[var(--bc-surface-alt)]">
          <div className="xl:col-span-6 flex flex-col gap-4">
            <div className="flex flex-col gap-2 text-xs font-mono text-[var(--bc-ink)]">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aikidoState.chatAndVaultVerified}
                  onChange={(e) =>
                    setAikidoState((s) => ({ ...s, chatAndVaultVerified: e.target.checked }))
                  }
                  className="accent-[var(--bc-accent)]"
                />
                <span>
                  {lang === 'de'
                    ? 'Chat & Tresor: Setup-Dialog schreibt Regeln in agent.md'
                    : 'Chat & Vault: Guided setup writes rules into agent.md'}
                </span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aikidoState.formApproveSkipVerified}
                  onChange={(e) =>
                    setAikidoState((s) => ({ ...s, formApproveSkipVerified: e.target.checked }))
                  }
                  className="accent-[var(--bc-accent)]"
                />
                <span>
                  {lang === 'de'
                    ? 'Formular: Freigeben & Überspringen getestet, - IBAN [never] gesperrt'
                    : 'Form: Approve & Skip tested, - IBAN [never] locked'}
                </span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aikidoState.redactionExactSpanVerified}
                  onChange={(e) =>
                    setAikidoState((s) => ({ ...s, redactionExactSpanVerified: e.target.checked }))
                  }
                  className="accent-[var(--bc-accent)]"
                />
                <span>
                  {lang === 'de'
                    ? 'Schwärzung: Vorschau & exakte Fundstellen geprüft'
                    : 'Redaction: Preview & exact spans verified'}
                </span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aikidoState.aikidoLocalScanRun}
                  onChange={(e) =>
                    setAikidoState((s) => ({ ...s, aikidoLocalScanRun: e.target.checked }))
                  }
                  className="accent-[var(--bc-accent)]"
                />
                <span>
                  {lang === 'de'
                    ? 'Aikido lokal ausgeführt (CLI-Scanner mit --no-snippets)'
                    : 'Aikido local scan run (CLI scanner with --no-snippets)'}
                </span>
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aikidoState.llamaServerVerified}
                  onChange={(e) =>
                    setAikidoState((s) => ({ ...s, llamaServerVerified: e.target.checked }))
                  }
                  className="accent-[var(--bc-accent)]"
                />
                <span>
                  {lang === 'de'
                    ? 'Lokales Modell: llama-server (127.0.0.1:8080) getestet'
                    : 'Local model: llama-server (127.0.0.1:8080) verified'}
                </span>
              </label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--bc-border)]">
              <div>
                <label className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1">
                  SAST
                </label>
                <select
                  value={aikidoState.sastStatus}
                  onChange={(e) =>
                    setAikidoState((s) => ({
                      ...s,
                      sastStatus: e.target.value as ScannerStatus,
                    }))
                  }
                  className="w-full h-8 px-2 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px]"
                >
                  <option value="not-run">not-run</option>
                  <option value="pass">pass</option>
                  <option value="findings">findings</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1">
                  Secrets
                </label>
                <select
                  value={aikidoState.secretsStatus}
                  onChange={(e) =>
                    setAikidoState((s) => ({
                      ...s,
                      secretsStatus: e.target.value as ScannerStatus,
                    }))
                  }
                  className="w-full h-8 px-2 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px]"
                >
                  <option value="not-run">not-run</option>
                  <option value="pass">pass</option>
                  <option value="findings">findings</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1">
                  SCA
                </label>
                <select
                  value={aikidoState.scaStatus}
                  onChange={(e) =>
                    setAikidoState((s) => ({
                      ...s,
                      scaStatus: e.target.value as ScannerStatus,
                    }))
                  }
                  className="w-full h-8 px-2 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px]"
                >
                  <option value="not-run">not-run</option>
                  <option value="pass">pass</option>
                  <option value="findings">findings</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1">
                  Fixes
                </label>
                <input
                  type="number"
                  min={0}
                  value={aikidoState.sanitizedFixCount}
                  onChange={(e) =>
                    setAikidoState((s) => ({
                      ...s,
                      sanitizedFixCount: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="w-full h-8 px-2 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-mono text-[var(--bc-muted)] mb-1">
                {lang === 'de'
                  ? 'Bereinigte Statusnotiz (wird vor Kopieren auf PII geprüft)'
                  : 'Sanitized note (PII-checked before copying)'}
              </label>
              <input
                type="text"
                value={aikidoState.sanitizedNote}
                onChange={(e) =>
                  setAikidoState((s) => ({ ...s, sanitizedNote: e.target.value }))
                }
                placeholder={
                  lang === 'de'
                    ? 'z. B. Alle lokalen Scanner ohne kritische Findings abgeschlossen.'
                    : 'e.g. All local scanners completed with zero critical findings.'
                }
                className="w-full h-9 px-3 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
              />
            </div>
          </div>

          <div className="xl:col-span-6 flex flex-col gap-2.5">
            <div
              className={`px-3 py-2 rounded-[2px] border flex items-center gap-2 text-xs font-mono ${
                handoffHasPii
                  ? 'bg-rose-500/10 border-rose-600/40 dark:border-rose-400/40 text-rose-700 dark:text-rose-300'
                  : 'bg-emerald-500/10 border-emerald-600/40 dark:border-[#00E676]/40 text-emerald-700 dark:text-[#00E676]'
              }`}
            >
              {handoffHasPii ? (
                <>
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>
                    {t.handoffBlocked} ({detectedLeaksInHandoff.map((d) => d.category).join(', ')})
                  </span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>{t.handoffSafe}</span>
                </>
              )}
            </div>

            <pre className="flex-1 p-3.5 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px] font-mono text-[11.5px] leading-5 text-[var(--bc-ink)] whitespace-pre-wrap overflow-auto max-h-[260px]">
              {handoffMarkdown}
            </pre>
          </div>
        </div>
      </div>

      {/* Companion Scaffolds */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-4 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 border-b border-[var(--bc-border)]">
            <div className="text-xs font-mono font-semibold text-[var(--bc-ink)]">
              {t.artifactsTitle}
            </div>
          </div>
          <div className="divide-y divide-[var(--bc-border)] bg-[var(--bc-surface-alt)] flex-1">
            {files.map((file) => {
              const active = file.id === activeFile.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setSelectedId(file.id)}
                  className={`w-full text-left px-4 py-3 transition-colors ${
                    active ? 'bg-[var(--bc-surface)]' : 'hover:bg-[var(--bc-surface)]'
                  }`}
                >
                  <div
                    className={`text-xs font-mono font-medium ${
                      active ? 'text-[var(--bc-accent)]' : 'text-[var(--bc-ink)]'
                    }`}
                  >
                    {file.filename}
                  </div>
                  <div className="text-[11px] text-[var(--bc-muted)] mt-0.5">
                    {lang === 'de' ? file.descriptionDe : file.descriptionEn}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="xl:col-span-8 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden flex flex-col">
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--bc-border)]">
            <span className="text-xs font-mono text-[var(--bc-ink)]">{activeFile.filename}</span>
            <div className="flex items-center gap-2">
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
                {copied ? t.copied : t.copyFile}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] rounded-[2px] hover:opacity-90 whitespace-nowrap shrink-0"
              >
                <Download className="w-3 h-3" />
                {t.downloadFile}
              </button>
            </div>
          </div>

          <pre className="flex-1 p-4 bg-[var(--bc-surface-alt)] font-mono text-[12px] leading-5 text-[var(--bc-ink)] overflow-auto max-h-[380px]">
            {activeFile.content}
          </pre>
        </div>
      </div>

      {/* Local Audit Log */}
      <div className="bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--bc-border)]">
          <div className="text-xs font-mono font-semibold text-[var(--bc-ink)]">
            {t.auditTitle}
          </div>
          {auditLog.length > 0 && (
            <button
              type="button"
              onClick={onClearAudit}
              className="px-2.5 py-1 inline-flex items-center gap-1 text-[11px] font-mono text-[var(--bc-muted)] hover:text-rose-700 dark:hover:text-rose-400 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3 h-3" />
              {t.clearAudit}
            </button>
          )}
        </div>

        {auditLog.length === 0 ? (
          <div className="p-6 text-center text-xs font-mono text-[var(--bc-muted)] bg-[var(--bc-surface-alt)]">
            {t.noAudit}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[280px] overflow-y-auto bg-[var(--bc-surface-alt)]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--bc-border)] text-[11px] font-mono text-[var(--bc-muted)] bg-[var(--bc-surface)]">
                  <th className="py-2 px-3 font-medium">Time</th>
                  <th className="py-2 px-3 font-medium">Channel</th>
                  <th className="py-2 px-3 font-medium">Action</th>
                  <th className="py-2 px-3 font-medium">Details</th>
                  <th className="py-2 px-3 font-medium text-right">Cloud</th>
                  <th className="py-2 px-3 font-medium text-right">Latency</th>
                  <th className="py-2 px-3 font-medium text-right">Blocked</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--bc-border)] text-xs font-mono">
                {auditLog.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[var(--bc-surface)]">
                    <td className="py-2 px-3 text-[var(--bc-muted)] tabular-nums whitespace-nowrap">
                      {entry.timestamp}
                    </td>
                    <td className="py-2 px-3 text-[var(--bc-accent)] whitespace-nowrap">
                      #{entry.module}
                    </td>
                    <td className="py-2 px-3 text-[var(--bc-ink)] whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="py-2 px-3 text-[var(--bc-muted)] font-sans">
                      {entry.details}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-[var(--bc-ink)] whitespace-nowrap">
                      {entry.bytesSent} B
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-[var(--bc-muted)] whitespace-nowrap">
                      {entry.latencyMs} ms
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-rose-700 dark:text-rose-400 whitespace-nowrap">
                      {entry.blockedCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
