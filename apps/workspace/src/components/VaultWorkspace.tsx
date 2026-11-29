import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Code2,
  Eye,
  EyeOff,
  FileKey2,
  FilePlus2,
  FolderLock,
  FolderOpen,
  LayoutList,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import type { Language, ParsedVault, PolicyLevel, VaultProfile } from '../types/privacy';
import { downloadBinaryFile } from '../lib/browserUtils';
import {
  loadDocumentFile,
  SUPPORTED_DOCUMENT_ACCEPT,
} from '../lib/documentLoader';
import {
  decryptFileBytes,
  decryptNormalFolderInPlace,
  encryptFileBytesWithPassphrase,
  encryptFileBytesWithSessionKey,
  encryptNormalFolderInPlace,
  isFolderEncryptionSupported,
  MAX_ENCRYPT_FILE_BYTES,
  saveEncryptedFileToNormalFolder,
} from '../lib/fileCrypto';
import { getCopy } from '../lib/i18n';
import type { VaultSessionKey } from '../lib/vaultCrypto';
import {
  addFieldToSection,
  applyNeverOverrideToLine,
  deleteFieldAtLine,
  updateFieldAtLine,
  updateSectionPolicyAtLine,
} from '../lib/vaultParser';
import { FilePassphrasePrompt } from './FilePassphrasePrompt';
import { PolicyBadge } from './PolicyBadge';

interface VaultWorkspaceProps {
  lang: Language;
  profiles: VaultProfile[];
  activeProfile: VaultProfile;
  parsed: ParsedVault;
  getSessionKey?: () => VaultSessionKey | null;
  onSelectProfile: (id: string) => void;
  onUpdateMarkdown: (markdown: string) => void;
  onCreateProfile: (name: string) => void;
  onLogAudit: (action: string, details: string) => void;
}

/**
 * Controlled input that preserves trailing spaces while the user is typing multi-word values
 * (fixes the bug where parseAgentMarkdown().trim() swallowed spacebar presses on every keystroke).
 */
function VaultFieldValueInput({
  value,
  type,
  placeholder,
  ariaLabel,
  onCommit,
}: {
  value: string;
  type: 'text' | 'password';
  placeholder: string;
  ariaLabel: string;
  onCommit: (nextValue: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current || draft.trim() !== value.trim()) {
      setDraft(value);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <input
      type={type}
      value={draft}
      autoComplete="off"
      onFocus={() => {
        focusedRef.current = true;
      }}
      onBlur={() => {
        focusedRef.current = false;
        const trimmed = draft.trim();
        setDraft(trimmed);
        if (trimmed !== value) {
          onCommit(trimmed);
        }
      }}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        onCommit(next);
      }}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className="flex-1 h-9 px-3 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
    />
  );
}

type PendingCryptoAction =
  | { kind: 'import-vault'; file: File }
  | { kind: 'export-vault' }
  | { kind: 'encrypt-files'; files: File[] }
  | { kind: 'decrypt-files'; files: File[] }
  | { kind: 'encrypt-folder' }
  | { kind: 'decrypt-folder' };

export function VaultWorkspace({
  lang,
  profiles,
  activeProfile,
  parsed,
  getSessionKey,
  onSelectProfile,
  onUpdateMarkdown,
  onCreateProfile,
  onLogAudit,
}: VaultWorkspaceProps) {
  const t = getCopy(lang).vault;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const encryptFilesInputRef = useRef<HTMLInputElement>(null);
  const decryptFilesInputRef = useRef<HTMLInputElement>(null);

  const [viewMode, setViewMode] = useState<'form' | 'code'>('form');
  const [creatingName, setCreatingName] = useState(false);
  const [newName, setNewName] = useState('');
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSuccess, setStatusSuccess] = useState<string | null>(null);
  const [folderPanelOpen, setFolderPanelOpen] = useState(false);
  const [removePlaintextAfterVerify, setRemovePlaintextAfterVerify] = useState(false);
  const [cryptoBusy, setCryptoBusy] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingCryptoAction | null>(null);
  const [promptError, setPromptError] = useState<string | null>(null);
  const [newFieldDrafts, setNewFieldDrafts] = useState<
    Record<string, { key: string; value: string; policy: PolicyLevel }>
  >({});

  const folderApiSupported = isFolderEncryptionSupported();

  // Re-mask secrets whenever the user switches to a different profile
  useEffect(() => {
    setRevealedIds({});
    setStatusError(null);
    setStatusSuccess(null);
  }, [activeProfile.id]);

  const runImportVault = async (file: File, passphrase?: string) => {
    setStatusError(null);
    setStatusSuccess(null);
    setPromptError(null);
    setCryptoBusy(true);
    try {
      const loaded = await loadDocumentFile(file, {
        sessionKey: getSessionKey?.() ?? null,
        passphrase,
      });
      if (!loaded.text.trim()) {
        setStatusError(
          lang === 'de'
            ? `Keine auslesbare Textschicht in "${file.name}" gefunden.`
            : `No extractable text found in "${file.name}".`
        );
        return;
      }
      onUpdateMarkdown(loaded.text);
      setPendingAction(null);
      setStatusSuccess(
        lang === 'de'
          ? `Importiert: ${loaded.filename} (.${loaded.detectedFormat})`
          : `Imported: ${loaded.filename} (.${loaded.detectedFormat})`
      );
      onLogAudit('Vault Import', 'Imported local document');
    } catch (err) {
      if (err instanceof Error && err.message === 'ENCRYPTED_FILE_NEEDS_PASSPHRASE') {
        setPendingAction({ kind: 'import-vault', file });
        if (passphrase) {
          setPromptError(
            lang === 'de' ? 'Falsche Passphrase für diese Datei.' : 'Wrong passphrase for this file.'
          );
        }
        return;
      }
      setStatusError(
        err instanceof Error
          ? err.message
          : lang === 'de'
            ? 'Datei konnte nicht gelesen werden.'
            : 'Failed to read selected file.'
      );
    } finally {
      setCryptoBusy(false);
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await runImportVault(file);
  };

  const runEncryptedVaultExport = async (passphrase?: string) => {
    const sessionKey = getSessionKey?.() ?? null;
    if (!sessionKey && !passphrase) {
      setPromptError(null);
      setPendingAction({ kind: 'export-vault' });
      return;
    }

    setStatusError(null);
    setStatusSuccess(null);
    setCryptoBusy(true);
    try {
      const rawBytes = new TextEncoder().encode(activeProfile.markdown);
      const baseName =
        activeProfile.name.replace(/[\\/:"*?<>|\0]+/g, '_').replace(/\.md$/i, '') || 'agent';
      const encrypted = sessionKey
        ? await encryptFileBytesWithSessionKey(
            rawBytes,
            `${baseName}.md`,
            'text/markdown;charset=utf-8',
            sessionKey,
            'vault'
          )
        : await encryptFileBytesWithPassphrase(
            rawBytes,
            `${baseName}.md`,
            'text/markdown;charset=utf-8',
            passphrase ?? '',
            'vault'
          );

      const savedVia = await saveEncryptedFileToNormalFolder(encrypted, `${baseName}.pgvault`);
      setPendingAction(null);
      if (savedVia !== 'cancelled') {
        setStatusSuccess(
          lang === 'de'
            ? `Tresor verschlüsselt als ${baseName}.pgvault gespeichert (AES-256-GCM).`
            : `Vault saved encrypted as ${baseName}.pgvault (AES-256-GCM).`
        );
        onLogAudit(
          'Encrypted Vault Save',
          `Saved ${baseName}.pgvault (${encrypted.byteLength} B, AES-256-GCM)`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Encryption failed.';
      if (passphrase) {
        setPromptError(msg);
      } else {
        setStatusError(msg);
      }
    } finally {
      setCryptoBusy(false);
    }
  };

  const runEncryptFiles = async (files: File[], passphrase?: string) => {
    const sessionKey = getSessionKey?.() ?? null;
    if (!sessionKey && !passphrase) {
      setPromptError(null);
      setPendingAction({ kind: 'encrypt-files', files });
      return;
    }

    setStatusError(null);
    setStatusSuccess(null);
    setCryptoBusy(true);
    let okCount = 0;
    const errors: string[] = [];

    try {
      for (const file of files) {
        if (file.size > MAX_ENCRYPT_FILE_BYTES) {
          errors.push(`${file.name}: > 25 MB`);
          continue;
        }
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        const encrypted = sessionKey
          ? await encryptFileBytesWithSessionKey(
              rawBytes,
              file.name,
              file.type || 'application/octet-stream',
              sessionKey,
              'document'
            )
          : await encryptFileBytesWithPassphrase(
              rawBytes,
              file.name,
              file.type || 'application/octet-stream',
              passphrase ?? '',
              'document'
            );

        if (files.length === 1) {
          const saved = await saveEncryptedFileToNormalFolder(encrypted, `${file.name}.pgenc`);
          if (saved !== 'cancelled') okCount += 1;
        } else {
          downloadBinaryFile(encrypted, `${file.name}.pgenc`, 'application/octet-stream');
          okCount += 1;
        }
      }

      setPendingAction(null);
      if (okCount > 0) {
        setStatusSuccess(
          lang === 'de'
            ? `${okCount} Datei(en) mit AES-256-GCM als .pgenc verschlüsselt.`
            : `Encrypted ${okCount} file(s) with AES-256-GCM (.pgenc).`
        );
        onLogAudit('Files Encrypted', `Encrypted ${okCount} local file(s) to .pgenc`);
      }
      if (errors.length > 0) {
        setStatusError(errors.join(' · '));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'File encryption failed.';
      if (passphrase) setPromptError(msg);
      else setStatusError(msg);
    } finally {
      setCryptoBusy(false);
    }
  };

  const runDecryptFiles = async (files: File[], passphrase?: string) => {
    setStatusError(null);
    setStatusSuccess(null);
    setPromptError(null);
    setCryptoBusy(true);
    let okCount = 0;
    const errors: string[] = [];

    try {
      for (const file of files) {
        const rawBytes = new Uint8Array(await file.arrayBuffer());
        const res = await decryptFileBytes(rawBytes, {
          sessionKey: getSessionKey?.() ?? null,
          passphrase,
        });
        if (!res.ok) {
          if (res.reason === 'wrong_secret' && !passphrase) {
            setPendingAction({ kind: 'decrypt-files', files });
            setCryptoBusy(false);
            return;
          }
          if (res.reason === 'wrong_secret' && passphrase) {
            setPromptError(
              lang === 'de' ? 'Falsche Passphrase.' : 'Wrong passphrase.'
            );
            setCryptoBusy(false);
            return;
          }
          errors.push(`${file.name}: ${res.error}`);
          continue;
        }
        const safeName =
          res.file.filename.replace(/[\\/:"*?<>|\0]+/g, '_').trim() ||
          file.name.replace(/\.(?:pgenc|pgvault)$/i, '');
        downloadBinaryFile(res.file.bytes, safeName, res.file.mimeType);
        okCount += 1;
      }

      setPendingAction(null);
      if (okCount > 0) {
        setStatusSuccess(
          lang === 'de'
            ? `${okCount} Datei(en) wiederhergestellt.`
            : `Decrypted ${okCount} file(s).`
        );
        onLogAudit('Files Decrypted', `Restored ${okCount} encrypted file(s) locally`);
      }
      if (errors.length > 0) {
        setStatusError(errors.join(' · '));
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Decryption failed.');
    } finally {
      setCryptoBusy(false);
    }
  };

  const runEncryptFolder = async (passphrase?: string) => {
    const sessionKey = getSessionKey?.() ?? null;
    if (!sessionKey && !passphrase) {
      setPromptError(null);
      setPendingAction({ kind: 'encrypt-folder' });
      return;
    }

    setStatusError(null);
    setStatusSuccess(null);
    setCryptoBusy(true);
    try {
      const res = await encryptNormalFolderInPlace({
        sessionKey,
        passphrase,
        removePlaintextAfterVerify,
      });
      setPendingAction(null);
      setStatusSuccess(
        lang === 'de'
          ? `Ordner „${res.folderName}“: ${res.encryptedCount} Datei(en) verschlüsselt, ${res.skippedCount} übersprungen.`
          : `Folder "${res.folderName}": ${res.encryptedCount} file(s) encrypted, ${res.skippedCount} skipped.`
      );
      if (res.errors.length > 0) {
        setStatusError(res.errors.join(' · '));
      }
      onLogAudit(
        'Folder Encrypted',
        `Folder "${res.folderName}": ${res.encryptedCount} encrypted (${
          removePlaintextAfterVerify ? 'verified plaintext removed' : 'plaintext kept'
        })`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setPendingAction(null);
      } else {
        setStatusError(err instanceof Error ? err.message : 'Folder encryption failed.');
      }
    } finally {
      setCryptoBusy(false);
    }
  };

  const runDecryptFolder = async (passphrase?: string) => {
    const sessionKey = getSessionKey?.() ?? null;
    if (!sessionKey && !passphrase) {
      setPromptError(null);
      setPendingAction({ kind: 'decrypt-folder' });
      return;
    }

    setStatusError(null);
    setStatusSuccess(null);
    setCryptoBusy(true);
    try {
      const res = await decryptNormalFolderInPlace({
        sessionKey,
        passphrase,
        removeEncryptedAfterDecrypt: false,
      });
      setPendingAction(null);
      setStatusSuccess(
        lang === 'de'
          ? `Ordner „${res.folderName}“: ${res.decryptedCount} Datei(en) entschlüsselt, ${res.skippedCount} übersprungen.`
          : `Folder "${res.folderName}": ${res.decryptedCount} file(s) decrypted, ${res.skippedCount} skipped.`
      );
      if (res.errors.length > 0) {
        setStatusError(res.errors.join(' · '));
      }
      onLogAudit(
        'Folder Decrypted',
        `Folder "${res.folderName}": ${res.decryptedCount} restored`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setPendingAction(null);
      } else {
        setStatusError(err instanceof Error ? err.message : 'Folder decryption failed.');
      }
    } finally {
      setCryptoBusy(false);
    }
  };

  const handlePassphraseSubmit = async (passphrase: string) => {
    if (!pendingAction) return;
    if (pendingAction.kind === 'import-vault') {
      await runImportVault(pendingAction.file, passphrase);
    } else if (pendingAction.kind === 'export-vault') {
      await runEncryptedVaultExport(passphrase);
    } else if (pendingAction.kind === 'encrypt-files') {
      await runEncryptFiles(pendingAction.files, passphrase);
    } else if (pendingAction.kind === 'decrypt-files') {
      await runDecryptFiles(pendingAction.files, passphrase);
    } else if (pendingAction.kind === 'encrypt-folder') {
      await runEncryptFolder(passphrase);
    } else if (pendingAction.kind === 'decrypt-folder') {
      await runDecryptFolder(passphrase);
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    onCreateProfile(newName.trim());
    setNewName('');
    setCreatingName(false);
  };

  const handleFixWarning = (lineNumber: number) => {
    const updated = applyNeverOverrideToLine(activeProfile.markdown, lineNumber);
    onUpdateMarkdown(updated);
    onLogAudit('Policy Hardened', 'Set a field to [never]');
  };

  const toggleReveal = (id: string) => {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const getDraftForSection = (sectionKey: string, defaultPolicy: PolicyLevel) =>
    newFieldDrafts[sectionKey] ?? { key: '', value: '', policy: defaultPolicy };

  const handleAddField = (sectionTitle: string, sectionPolicy: PolicyLevel, sectionKey: string) => {
    const draft = getDraftForSection(sectionKey, sectionPolicy);
    if (!draft.key.trim()) return;
    const updated = addFieldToSection(
      activeProfile.markdown,
      sectionTitle,
      sectionPolicy,
      draft.key,
      draft.value,
      draft.policy
    );
    onUpdateMarkdown(updated);
    setNewFieldDrafts((prev) => ({
      ...prev,
      [sectionKey]: { key: '', value: '', policy: sectionPolicy },
    }));
    onLogAudit('Field Added', `Added field with [${draft.policy}]`);
  };

  const policyShortLabel = (p: PolicyLevel) => {
    if (lang === 'de') {
      return p === 'auto' ? 'Immer' : p === 'ask' ? 'Fragen' : 'Nie';
    }
    return p === 'auto' ? 'Always' : p === 'ask' ? 'Ask' : 'Never';
  };

  const promptMode: 'encrypt' | 'decrypt' =
    pendingAction &&
    (pendingAction.kind === 'import-vault' ||
      pendingAction.kind === 'decrypt-files' ||
      pendingAction.kind === 'decrypt-folder')
      ? 'decrypt'
      : 'encrypt';

  return (
    <div className="flex flex-col gap-5">
      {/* Header + Toolbar */}
      <div className="flex flex-col gap-3 pb-4 border-b border-[var(--bc-border)]">
        <h1 className="text-lg sm:text-xl font-semibold text-[var(--bc-ink)] tracking-tight">
          {t.title}
        </h1>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <select
              aria-label="Profile selector"
              value={activeProfile.id}
              onChange={(e) => onSelectProfile(e.target.value)}
              className="h-9 px-3 max-w-full sm:max-w-[280px] text-xs font-mono bg-[var(--bc-surface)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setCreatingName((v) => !v)}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] transition-colors whitespace-nowrap shrink-0"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              {t.newProfile}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={SUPPORTED_DOCUMENT_ACCEPT}
              onChange={handleImport}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              {t.importMd}
            </button>

            <button
              type="button"
              disabled={cryptoBusy}
              onClick={() => void runEncryptedVaultExport()}
              className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] disabled:opacity-50 rounded-[2px] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5" />
              {lang === 'de' ? 'Verschlüsselt (.pgvault)' : 'Save Encrypted (.pgvault)'}
            </button>

            <button
              type="button"
              onClick={() => setFolderPanelOpen((v) => !v)}
              aria-expanded={folderPanelOpen}
              className={`h-9 px-3 inline-flex items-center gap-1.5 text-xs font-mono border rounded-[2px] transition-colors whitespace-nowrap shrink-0 ${
                folderPanelOpen
                  ? 'bg-[var(--bc-surface)] border-[var(--bc-accent)] text-[var(--bc-accent)] font-semibold'
                  : 'bg-[var(--bc-surface)] border-[var(--bc-border)] text-[var(--bc-ink)] hover:border-[var(--bc-accent)]'
              }`}
            >
              <FolderLock className="w-3.5 h-3.5" />
              <span>{lang === 'de' ? 'Ordner & Dateien (.pgenc)' : 'Folder & Files (.pgenc)'}</span>
              {folderPanelOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Inline Passphrase Prompt when needed */}
      {pendingAction && (
        <FilePassphrasePrompt
          lang={lang}
          mode={promptMode}
          busy={cryptoBusy}
          error={promptError}
          title={
            promptMode === 'decrypt'
              ? lang === 'de'
                ? 'Passphrase zum Entschlüsseln erforderlich'
                : 'Passphrase required to decrypt'
              : lang === 'de'
                ? 'Passphrase für AES-256-GCM Datei-Verschlüsselung'
                : 'Passphrase for AES-256-GCM file encryption'
          }
          onSubmit={handlePassphraseSubmit}
          onCancel={() => {
            setPendingAction(null);
            setPromptError(null);
          }}
        />
      )}

      {/* Compact Normal-Folder & Local File Encryption Bar */}
      {folderPanelOpen && (
        <div className="p-4 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono font-semibold text-[var(--bc-ink)]">
              <FileKey2 className="w-4 h-4 text-[var(--bc-accent)] shrink-0" />
              <span>
                {lang === 'de'
                  ? 'AES-256-GCM Datei- & Ordner-Verschlüsselung'
                  : 'AES-256-GCM File & Normal-Folder Encryption'}
              </span>
            </div>
            <span className="text-[11px] font-mono text-[var(--bc-muted)]">
              {getSessionKey?.()
                ? lang === 'de'
                  ? 'Nutzt aktiven Tresor-Schlüssel'
                  : 'Uses active vault key'
                : lang === 'de'
                  ? 'Fragt nach Datei-Passphrase'
                  : 'Prompts for file passphrase'}
            </span>
          </div>

          <input
            ref={encryptFilesInputRef}
            type="file"
            multiple
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (selected.length > 0) void runEncryptFiles(selected);
            }}
            className="hidden"
          />
          <input
            ref={decryptFilesInputRef}
            type="file"
            multiple
            accept=".pgenc,.pgvault"
            onChange={(e) => {
              const selected = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (selected.length > 0) void runDecryptFiles(selected);
            }}
            className="hidden"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={cryptoBusy}
              onClick={() => encryptFilesInputRef.current?.click()}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] disabled:opacity-50 rounded-[2px] hover:opacity-90 whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{lang === 'de' ? 'Dateien verschlüsseln (.pgenc)' : 'Encrypt files (.pgenc)'}</span>
            </button>

            <button
              type="button"
              disabled={cryptoBusy}
              onClick={() => decryptFilesInputRef.current?.click()}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] disabled:opacity-50 rounded-[2px] whitespace-nowrap shrink-0"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>{lang === 'de' ? 'Dateien entschlüsseln' : 'Decrypt files'}</span>
            </button>

            {folderApiSupported && (
              <>
                <button
                  type="button"
                  disabled={cryptoBusy}
                  onClick={() => void runEncryptFolder()}
                  className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] disabled:opacity-50 rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <FolderLock className="w-3.5 h-3.5 text-[var(--bc-accent)]" />
                  <span>{lang === 'de' ? 'Normalen Ordner verschlüsseln' : 'Encrypt normal folder'}</span>
                </button>

                <button
                  type="button"
                  disabled={cryptoBusy}
                  onClick={() => void runDecryptFolder()}
                  className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-mono bg-[var(--bc-bg)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] disabled:opacity-50 rounded-[2px] whitespace-nowrap shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>{lang === 'de' ? 'Ordner entschlüsseln' : 'Decrypt folder'}</span>
                </button>
              </>
            )}
          </div>

          {folderApiSupported && (
            <label className="inline-flex items-center gap-2 text-xs font-mono text-[var(--bc-muted)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={removePlaintextAfterVerify}
                onChange={(e) => setRemovePlaintextAfterVerify(e.target.checked)}
                className="accent-[var(--bc-accent)]"
              />
              <span>
                {lang === 'de'
                  ? 'Klartext-Originale im gewählten Ordner nach erfolgreicher Prüf-Entschlüsselung entfernen'
                  : 'Remove plaintext originals in chosen folder after verified read-back decryption'}
              </span>
            </label>
          )}
        </div>
      )}

      {statusError && (
        <div className="p-3 bg-rose-500/10 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] text-xs font-mono text-rose-700 dark:text-rose-300">
          {statusError}
        </div>
      )}

      {statusSuccess && (
        <div className="p-3 bg-emerald-500/10 border border-emerald-600/40 dark:border-[#00E676]/40 rounded-[2px] text-xs font-mono text-emerald-700 dark:text-[#00E676]">
          {statusSuccess}
        </div>
      )}

      {creatingName && (
        <form
          onSubmit={handleCreateSubmit}
          className="flex items-center gap-2 p-3 bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px]"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={lang === 'de' ? 'Profilname, z. B. privat.md' : 'Profile name, e.g. personal.md'}
            className="flex-1 h-9 px-3 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
          />
          <button
            type="submit"
            className="h-9 px-4 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] rounded-[2px] hover:opacity-90 whitespace-nowrap shrink-0"
          >
            {lang === 'de' ? 'Anlegen' : 'Create'}
          </button>
          <button
            type="button"
            onClick={() => setCreatingName(false)}
            className="h-9 px-3 text-xs font-mono text-[var(--bc-muted)] hover:text-[var(--bc-ink)] whitespace-nowrap shrink-0"
          >
            {lang === 'de' ? 'Abbrechen' : 'Cancel'}
          </button>
        </form>
      )}

      {/* View Switcher */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex items-center border border-[var(--bc-border)] bg-[var(--bc-surface)] rounded-[2px] self-start">
          <button
            type="button"
            onClick={() => setViewMode('form')}
            className={`min-h-[36px] px-3.5 inline-flex items-center gap-1.5 text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'form'
                ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] font-semibold'
                : 'text-[var(--bc-muted)] hover:text-[var(--bc-ink)]'
            }`}
          >
            <LayoutList className="w-3.5 h-3.5" />
            <span>{t.viewForm}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('code')}
            className={`min-h-[36px] px-3.5 inline-flex items-center gap-1.5 text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'code'
                ? 'bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] font-semibold'
                : 'text-[var(--bc-muted)] hover:text-[var(--bc-ink)]'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>{t.viewCode}</span>
          </button>
        </div>
      </div>

      {/* Secret Warnings Panel (visible in both views) */}
      <div className="bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px]">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--bc-border)]">
          <span className="text-xs font-mono font-semibold text-[var(--bc-ink)]">
            {t.warningsTitle}
          </span>
          <span className="text-xs font-mono tabular-nums text-[var(--bc-muted)]">
            {parsed.warnings.length}
          </span>
        </div>

        {parsed.warnings.length === 0 ? (
          <div className="px-4 py-3 flex items-center gap-2.5 text-xs font-mono text-emerald-700 dark:text-[#00E676]">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{t.noWarnings}</span>
          </div>
        ) : (
          <div className="divide-y divide-[var(--bc-border)]">
            {parsed.warnings.map((w) => (
              <div
                key={w.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-amber-500/5"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-mono text-[var(--bc-ink)]">
                      {w.fieldKey}{' '}
                      <span className="text-amber-700 dark:text-amber-400">
                        [{w.currentPolicy}]
                      </span>
                    </div>
                    <div className="text-xs text-[var(--bc-muted)] mt-0.5">
                      {lang === 'de' ? w.reasonDe : w.reasonEn}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleFixWarning(w.lineNumber)}
                  className="min-h-[34px] px-3 text-xs font-mono font-medium bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-400 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] transition-colors whitespace-nowrap shrink-0"
                >
                  {t.autoFixNever}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* FORM VIEW (Default Beginner-Friendly Editor) */}
      {viewMode === 'form' ? (
        <div className="flex flex-col gap-4">
          {parsed.sections.map((section) => {
            const sectionKey = `${section.lineNumber}-${section.title}`;
            const draft = getDraftForSection(sectionKey, section.policy);

            return (
              <div
                key={sectionKey}
                className="bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden"
              >
                {/* Section Header */}
                <div className="px-4 py-3 border-b border-[var(--bc-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="text-sm font-semibold text-[var(--bc-ink)]">
                      {section.title}
                    </span>
                    <span className="text-xs font-mono text-[var(--bc-muted)] tabular-nums">
                      ({section.fields.length})
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono text-[var(--bc-muted)]">
                      {t.sectionDefaultLabel}
                    </span>
                    <select
                      aria-label={`Default rule for ${section.title}`}
                      value={section.policy}
                      onChange={(e) =>
                        onUpdateMarkdown(
                          updateSectionPolicyAtLine(
                            activeProfile.markdown,
                            section.lineNumber,
                            e.target.value as PolicyLevel
                          )
                        )
                      }
                      className="h-7 px-2 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
                    >
                      <option value="auto">{t.policyAutoLabel} [auto]</option>
                      <option value="ask">{t.policyAskLabel} [ask]</option>
                      <option value="never">{t.policyNeverLabel} [never]</option>
                    </select>
                  </div>
                </div>

                {/* Editable Field Rows */}
                <div className="divide-y divide-[var(--bc-border)] bg-[var(--bc-surface-alt)]">
                  {section.fields.map((field) => {
                    const isNever = field.effectivePolicy === 'never';
                    const isRevealed = Boolean(revealedIds[field.id]);

                    return (
                      <div
                        key={field.id}
                        className="px-4 py-3 flex flex-col lg:flex-row lg:items-center gap-3"
                      >
                        <div className="lg:w-48 shrink-0 flex items-center gap-2">
                          <span className="text-xs font-mono font-medium text-[var(--bc-ink)]">
                            {field.key}
                          </span>
                        </div>

                        <div className="flex-1 flex items-center gap-2 min-w-0">
                          <VaultFieldValueInput
                            type={isNever && !isRevealed ? 'password' : 'text'}
                            value={field.value}
                            placeholder={lang === 'de' ? 'Wert eingeben...' : 'Enter value...'}
                            ariaLabel={field.key}
                            onCommit={(nextVal) =>
                              onUpdateMarkdown(
                                updateFieldAtLine(activeProfile.markdown, field.lineNumber, {
                                  value: nextVal,
                                  policy: field.effectivePolicy,
                                  sectionPolicy: section.policy,
                                })
                              )
                            }
                          />
                          {isNever && (
                            <button
                              type="button"
                              onClick={() => toggleReveal(field.id)}
                              title={isRevealed ? t.hideSecret : t.showSecret}
                              aria-label={isRevealed ? t.hideSecret : t.showSecret}
                              className="h-9 w-9 inline-flex items-center justify-center bg-[var(--bc-bg)] border border-[var(--bc-border)] hover:border-[var(--bc-accent)] text-[var(--bc-muted)] hover:text-[var(--bc-ink)] rounded-[2px] shrink-0"
                            >
                              {isRevealed ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>

                        {/* 3-Way Protection Switcher */}
                        <div className="flex items-center justify-between lg:justify-end gap-2 shrink-0">
                          <div className="inline-flex items-center border border-[var(--bc-border)] bg-[var(--bc-bg)] rounded-[2px]">
                            {(['auto', 'ask', 'never'] as PolicyLevel[]).map((lvl) => {
                              const active = field.effectivePolicy === lvl;
                              const activeClass =
                                lvl === 'auto'
                                  ? 'bg-emerald-600 dark:bg-[#00E676] text-white dark:text-black font-semibold'
                                  : lvl === 'ask'
                                    ? 'bg-amber-600 dark:bg-amber-400 text-white dark:text-black font-semibold'
                                    : 'bg-rose-600 dark:bg-rose-500 text-white font-semibold';
                              return (
                                <button
                                  key={lvl}
                                  type="button"
                                  onClick={() =>
                                    onUpdateMarkdown(
                                      updateFieldAtLine(activeProfile.markdown, field.lineNumber, {
                                        policy: lvl,
                                        sectionPolicy: section.policy,
                                      })
                                    )
                                  }
                                  className={`h-8 px-2.5 text-[11px] font-mono transition-colors whitespace-nowrap ${
                                    active
                                      ? activeClass
                                      : 'text-[var(--bc-muted)] hover:text-[var(--bc-ink)]'
                                  }`}
                                >
                                  {policyShortLabel(lvl)}
                                </button>
                              );
                            })}
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              onUpdateMarkdown(
                                deleteFieldAtLine(activeProfile.markdown, field.lineNumber)
                              )
                            }
                            title={t.deleteField}
                            aria-label={`${t.deleteField}: ${field.key}`}
                            className="h-8 w-8 inline-flex items-center justify-center text-[var(--bc-muted)] hover:text-rose-700 dark:hover:text-rose-400 border border-transparent hover:border-[var(--bc-border)] rounded-[2px]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {/* Add Field Inline Row */}
                  <div className="px-4 py-3 flex flex-col lg:flex-row lg:items-center gap-2 bg-[var(--bc-bg)]/50">
                    <input
                      type="text"
                      value={draft.key}
                      autoComplete="off"
                      onChange={(e) =>
                        setNewFieldDrafts((prev) => ({
                          ...prev,
                          [sectionKey]: { ...draft, key: e.target.value },
                        }))
                      }
                      placeholder={t.addFieldKeyPlaceholder}
                      className="lg:w-48 h-8 px-2.5 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
                    />
                    <input
                      type="text"
                      value={draft.value}
                      autoComplete="off"
                      onChange={(e) =>
                        setNewFieldDrafts((prev) => ({
                          ...prev,
                          [sectionKey]: { ...draft, value: e.target.value },
                        }))
                      }
                      placeholder={t.addFieldValPlaceholder}
                      className="flex-1 h-8 px-2.5 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
                    />
                    <select
                      aria-label={`Rule for new field in ${section.title}`}
                      value={draft.policy}
                      onChange={(e) =>
                        setNewFieldDrafts((prev) => ({
                          ...prev,
                          [sectionKey]: { ...draft, policy: e.target.value as PolicyLevel },
                        }))
                      }
                      className="h-8 px-2 text-xs font-mono bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px]"
                    >
                      <option value="auto">{t.policyAutoLabel} [auto]</option>
                      <option value="ask">{t.policyAskLabel} [ask]</option>
                      <option value="never">{t.policyNeverLabel} [never]</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleAddField(section.title, section.policy, sectionKey)}
                      disabled={!draft.key.trim()}
                      className="h-8 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] disabled:opacity-40 rounded-[2px] whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t.addFieldBtn}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* CODE VIEW (Markdown Editor + Live Policy Breakdown) */
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
          <div className="xl:col-span-6 flex flex-col bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--bc-border)]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono font-medium text-[var(--bc-ink)]">
                  {t.editorHeader}
                </span>
                <div className="flex items-center gap-3 text-[11px] font-mono text-[var(--bc-muted)] tabular-nums">
                  <span>{activeProfile.markdown.split(/\r?\n/).length} lines</span>
                  <span aria-hidden="true">·</span>
                  <span>{parsed.fields.length} fields</span>
                </div>
              </div>
            </div>

            <textarea
              value={activeProfile.markdown}
              onChange={(e) => onUpdateMarkdown(e.target.value)}
              spellCheck={false}
              aria-label="agent.md markdown editor"
              className="w-full min-h-[480px] flex-1 p-4 bg-[var(--bc-surface-alt)] text-[var(--bc-ink)] font-mono text-[13px] leading-6 resize-y focus:outline-none"
            />
          </div>

          <div className="xl:col-span-6 flex flex-col bg-[var(--bc-surface)] border border-[var(--bc-border)] rounded-[2px]">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--bc-border)]">
              <span className="text-xs font-mono font-semibold text-[var(--bc-ink)]">
                {t.parsedHeader}
              </span>
              <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
                <span className="text-emerald-700 dark:text-[#00E676]">
                  {parsed.counts.auto} auto
                </span>
                <span className="text-[var(--bc-border)]" aria-hidden="true">
                  /
                </span>
                <span className="text-amber-700 dark:text-amber-400">
                  {parsed.counts.ask} ask
                </span>
                <span className="text-[var(--bc-border)]" aria-hidden="true">
                  /
                </span>
                <span className="text-rose-700 dark:text-rose-400">
                  {parsed.counts.never} never
                </span>
              </div>
            </div>

            <div className="p-4 flex flex-col gap-4 overflow-y-auto max-h-[540px] bg-[var(--bc-surface-alt)]">
              {parsed.sections.map((section) => (
                <div key={`${section.lineNumber}-${section.title}`} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between pb-1 border-b border-[var(--bc-border)]">
                    <span className="text-xs font-mono font-semibold text-[var(--bc-ink)]">
                      {section.title}
                    </span>
                    <PolicyBadge policy={section.policy} lang={lang} showFriendly />
                  </div>

                  {section.fields.length > 0 && (
                    <div className="divide-y divide-[var(--bc-border)]/60">
                      {section.fields.map((field) => (
                        <div
                          key={field.id}
                          className="py-1.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-[var(--bc-muted)] shrink-0">
                              {field.key}:
                            </span>
                            <span
                              className={`font-mono truncate ${
                                field.effectivePolicy === 'never'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-[var(--bc-ink)]'
                              }`}
                            >
                              {field.effectivePolicy === 'never'
                                ? '••••••••••••'
                                : field.value || '—'}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {field.overridden && (
                              <span className="text-[10px] font-mono text-[var(--bc-muted)]">
                                {t.overrideTag}
                              </span>
                            )}
                            <PolicyBadge policy={field.effectivePolicy} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {section.notes.length > 0 && (
                    <div className="mt-1 text-xs text-[var(--bc-muted)] font-mono">
                      {t.sectionNotes}: {section.notes.join(' ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
