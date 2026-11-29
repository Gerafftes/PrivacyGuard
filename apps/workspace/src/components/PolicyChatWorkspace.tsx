import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Flame,
  Send,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  ChatMessage,
  Language,
  ParsedVault,
  PolicyLevel,
  WorkspaceTab,
} from '../types/privacy';
import { detectLocalPromptInjection, scrubOutputLeaks } from '../lib/guardEngine';
import { getCopy } from '../lib/i18n';
import type { VaultEntryUpdate } from '../lib/vaultParser';
import { PolicyBadge } from './PolicyBadge';

interface PolicyChatWorkspaceProps {
  lang: Language;
  vault: ParsedVault;
  messages: ChatMessage[];
  approvedAskKeys: string[];
  onUpdateMessages: (next: ChatMessage[]) => void;
  onUpdateApprovedAskKeys: (next: string[]) => void;
  onWriteVaultEntries: (entries: VaultEntryUpdate[]) => void;
  onSwitchChannel: (tab: WorkspaceTab) => void;
  onTelemetryEvent: (args: {
    action: string;
    details: string;
    bytesSent: number;
    latencyMs: number;
    blockedCount: number;
  }) => void;
}

interface SetupDraftField {
  key: string;
  sectionTitle: string;
  defaultPolicy: PolicyLevel;
  policy: PolicyLevel;
  value: string;
  labelDe: string;
  labelEn: string;
  placeholder: string;
}

const INITIAL_SETUP_FIELDS: SetupDraftField[] = [
  {
    key: 'Full Name',
    sectionTitle: 'Identity',
    defaultPolicy: 'auto',
    policy: 'auto',
    value: '',
    labelDe: 'Vollständiger Name',
    labelEn: 'Full Name',
    placeholder: 'Max Mustermann',
  },
  {
    key: 'Email',
    sectionTitle: 'Identity',
    defaultPolicy: 'auto',
    policy: 'auto',
    value: '',
    labelDe: 'E-Mail-Adresse',
    labelEn: 'Email Address',
    placeholder: 'max.mustermann@example.com',
  },
  {
    key: 'Street',
    sectionTitle: 'Contact & Household',
    defaultPolicy: 'ask',
    policy: 'ask',
    value: '',
    labelDe: 'Straße & Hausnummer',
    labelEn: 'Street Address',
    placeholder: 'Torstraße 123',
  },
  {
    key: 'Phone',
    sectionTitle: 'Contact & Household',
    defaultPolicy: 'ask',
    policy: 'ask',
    value: '',
    labelDe: 'Telefonnummer',
    labelEn: 'Phone Number',
    placeholder: '+49 170 1234567',
  },
  {
    key: 'IBAN',
    sectionTitle: 'Sensitive Secrets',
    defaultPolicy: 'never',
    policy: 'never',
    value: '',
    labelDe: 'IBAN (Bankverbindung)',
    labelEn: 'IBAN (Bank Account)',
    placeholder: 'DE89 3704 0044 0532 0130 00',
  },
  {
    key: 'Tax ID',
    sectionTitle: 'Sensitive Secrets',
    defaultPolicy: 'never',
    policy: 'never',
    value: '',
    labelDe: 'Steuer-ID',
    labelEn: 'Tax ID',
    placeholder: '12 345 678 901',
  },
];

export function PolicyChatWorkspace({
  lang,
  vault,
  messages,
  approvedAskKeys,
  onUpdateMessages,
  onUpdateApprovedAskKeys,
  onWriteVaultEntries,
  onSwitchChannel,
  onTelemetryEvent,
}: PolicyChatWorkspaceProps) {
  const t = getCopy(lang).chat;
  const [input, setInput] = useState('');
  const streamEndRef = useRef<HTMLDivElement>(null);

  const [setupOpen, setSetupOpen] = useState(false);
  const [setupSaved, setSetupSaved] = useState(false);
  const [setupDrafts, setSetupDrafts] = useState<SetupDraftField[]>(() =>
    INITIAL_SETUP_FIELDS.map((df) => {
      const existing = vault.fields.find(
        (vf) => vf.key.toLowerCase() === df.key.toLowerCase()
      );
      return existing
        ? { ...df, value: existing.value, policy: existing.effectivePolicy }
        : df;
    })
  );

  useEffect(() => {
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const openSetupWizard = () => {
    setSetupDrafts(
      INITIAL_SETUP_FIELDS.map((df) => {
        const existing = vault.fields.find(
          (vf) => vf.key.toLowerCase() === df.key.toLowerCase()
        );
        return existing
          ? { ...df, value: existing.value, policy: existing.effectivePolicy }
          : df;
      })
    );
    setSetupSaved(false);
    setSetupOpen((v) => !v);
  };

  const handleSaveSetup = (e: React.FormEvent) => {
    e.preventDefault();
    const updates: VaultEntryUpdate[] = setupDrafts
      .filter((d) => d.value.trim().length > 0)
      .map((d) => ({
        sectionTitle: d.sectionTitle,
        sectionPolicy: d.defaultPolicy,
        key: d.key,
        value: d.value.trim(),
        fieldPolicy: d.policy,
      }));

    if (updates.length === 0) return;

    onWriteVaultEntries(updates);
    setSetupSaved(true);

    const summaryLines = updates.map((update) => `- ${update.key}`).join('\n');

    const confirmationMsg: ChatMessage = {
      id: `setup-${Date.now()}`,
      role: 'system',
      content: `${t.setupSavedMsg}\n${summaryLines}`,
      timestamp: new Date().toLocaleTimeString(),
      usedFields: updates.map((u) => u.key),
      bytesSent: 0,
      latencyMs: 1,
    };
    onUpdateMessages([confirmationMsg]);

    onTelemetryEvent({
      action: 'Chat Setup -> Vault',
      details: `Saved ${updates.length} field rules directly into agent.md`,
      bytesSent: 0,
      latencyMs: 1,
      blockedCount: 0,
    });
  };

  const executeTurn = (
    conversation: ChatMessage[],
    prompt: string,
    currentApprovedAsk: string[]
  ) => {
    const started = performance.now();
    const localInjection = detectLocalPromptInjection(prompt);
    const approved = new Set(currentApprovedAsk.map((key) => key.toLowerCase()));
    const query = prompt.toLowerCase();
    const eligible = vault.fields.filter((field) => field.value.trim() && field.effectivePolicy !== 'never');
    const requested = eligible.filter((field) => {
      const key = field.key.toLowerCase();
      return query.includes(key) ||
        (/vermieter|landlord/.test(query) && /occupation|employer|phone|street/.test(key)) ||
        (/bewerbung|application/.test(query) && /phone|occupation|employer/.test(key)) ||
        (/kontakt|contact/.test(query) && /phone|street|postcode|name|mail/.test(key)) ||
        (/arzt|doctor|geburtstag|geburtsdatum|birth ?date/.test(query) && /birthdate/.test(key));
    });
    const pending = localInjection.detected ? [] : requested.filter(
      (field) => field.effectivePolicy === 'ask' && !approved.has(field.key.toLowerCase())
    );
    const used = localInjection.detected ? [] : requested.filter(
      (field) => field.effectivePolicy === 'auto' || approved.has(field.key.toLowerCase())
    );
    const answer = localInjection.detected
      ? (lang === 'de' ? 'Die Anfrage wurde durch eine lokale Schutzregel blockiert.' : 'A local policy rule blocked the request.')
      : used.length > 0
        ? used.map((field) => `${field.key}: ${field.value}`).join('\n')
        : pending.length > 0
          ? (lang === 'de' ? 'Für diese Felder ist eine Freigabe nötig.' : 'These fields require consent.')
          : (lang === 'de' ? 'Keine verfügbaren Angaben für diese Anfrage. Nenne einen Feldnamen aus dem Tresor.' : 'No available data for this request. Name a field from the vault.');
    const { sanitized, blockedCount } = scrubOutputLeaks(answer, vault, approved);
    const blocked = blockedCount + Number(localInjection.detected);
    const latencyMs = Math.round(performance.now() - started);
    const safeLabel = (key: string) => scrubOutputLeaks(key, vault, approved).sanitized;

    onUpdateMessages([...conversation, {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: sanitized,
      timestamp: new Date().toLocaleTimeString(),
      usedFields: used.map((field) => safeLabel(field.key)),
      pendingAskFields: pending.map((field) => field.key),
      promptForConsent: pending.length > 0 ? prompt : undefined,
      injectionDetected: localInjection.detected,
      blockedLeaks: blocked,
      latencyMs,
    }]);
    onTelemetryEvent({
      action: 'Private Chat (Local)',
      details: 'Evaluated a local policy request',
      bytesSent: 0,
      latencyMs,
      blockedCount: blocked,
    });
  };

  const handleBurnChat = () => {
    onUpdateMessages([]);
    onUpdateApprovedAskKeys([]);
    onTelemetryEvent({
      action: 'Burn Chat',
      details: 'Wiped local IRC history & temporary [ask] approvals',
      bytesSent: 0,
      latencyMs: 1,
      blockedCount: 0,
    });
  };

  // Bitchat-style IRC Slash Command Router
  const handleSlashCommand = (rawCmd: string): boolean => {
    const cmd = rawCmd.trim().toLowerCase();
    const now = new Date().toLocaleTimeString();

    if (cmd === '/burn' || cmd === '/clear') {
      handleBurnChat();
      return true;
    }
    if (cmd === '/setup') {
      openSetupWizard();
      return true;
    }
    if (cmd === '/start' || cmd === '/overview') {
      onSwitchChannel('overview');
      return true;
    }
    if (cmd === '/vault') {
      onSwitchChannel('vault');
      return true;
    }
    if (cmd === '/forms') {
      onSwitchChannel('forms');
      return true;
    }
    if (cmd === '/redactor') {
      onSwitchChannel('redactor');
      return true;
    }
    if (cmd === '/pdf') {
      onSwitchChannel('pdf');
      return true;
    }
    if (cmd === '/proxy') {
      onSwitchChannel('proxy');
      return true;
    }
    if (cmd === '/export') {
      onSwitchChannel('export');
      return true;
    }
    if (cmd === '/hilfe') {
      onSwitchChannel('help');
      return true;
    }
    if (cmd === '/help') {
      const helpMsg: ChatMessage = {
        id: `sys-${Date.now()}`,
        role: 'system',
        timestamp: now,
        content:
          lang === 'de'
            ? 'Befehle: /setup (Tresor-Assistent) · /burn (Verlauf löschen) · /hilfe · /start · /vault · /forms · /redactor · /proxy · /export'
            : 'Commands: /setup (vault wizard) · /burn (wipe chat) · /hilfe · /start · /vault · /forms · /redactor · /proxy · /export',
      };
      onUpdateMessages([...messages, helpMsg]);
      return true;
    }
    return false;
  };

  const handleSend = (textOverride?: string) => {
    const content = (textOverride ?? input).trim();
    if (!content) return;

    if (content.startsWith('/')) {
      const handled = handleSlashCommand(content);
      if (handled) {
        if (!textOverride) setInput('');
        return;
      }
    }

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: scrubOutputLeaks(content, vault).sanitized,
      timestamp: new Date().toLocaleTimeString(),
    };

    const nextHistory = [...messages, userMsg];
    onUpdateMessages(nextHistory);
    if (!textOverride) setInput('');
    executeTurn(nextHistory, content, approvedAskKeys);
  };

  const handleConsentDecision = (
    msgId: string,
    fields: string[],
    decision: 'allowed' | 'denied'
  ) => {
    const request = messages.find((message) => message.id === msgId);
    if (!request?.promptForConsent || request.consentResolved) return;
    const updatedMessages = messages.map((m) =>
      m.id === msgId ? { ...m, consentResolved: decision, promptForConsent: undefined } : m
    );
    onUpdateMessages(updatedMessages);

    if (decision === 'allowed') {
      const nextApproved = Array.from(new Set([...approvedAskKeys, ...fields]));
      onUpdateApprovedAskKeys(nextApproved);
      executeTurn(updatedMessages, request.promptForConsent, nextApproved);
    }
  };

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[var(--bc-border)]">
        <div className="max-w-3xl">
          <h1 className="text-lg font-semibold text-[var(--bc-ink)] tracking-tight">
            {t.title}
          </h1>
          <p className="mt-1 text-sm text-[var(--bc-muted)] leading-relaxed">{t.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={openSetupWizard}
            className="min-h-[38px] px-3.5 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] rounded-[2px] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {setupOpen ? t.closeSetupBtn : t.startSetupBtn}
          </button>

          <button
            type="button"
            onClick={handleBurnChat}
            className="min-h-[38px] px-3.5 inline-flex items-center gap-1.5 text-xs font-mono bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-400 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] transition-colors whitespace-nowrap shrink-0"
          >
            <Flame className="w-3.5 h-3.5" />
            {t.burnChat}
          </button>
        </div>
      </div>

      {/* Guided Chat-to-Vault Setup Panel */}
      {setupOpen && (
        <form
          onSubmit={handleSaveSetup}
          className="bg-[var(--bc-surface)] border border-[var(--bc-accent)] rounded-[2px] p-4 flex flex-col gap-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--bc-border)]">
            <div>
              <div className="text-sm font-mono font-semibold text-[var(--bc-ink)]">
                {t.setupTitle}
              </div>
              <p className="text-xs text-[var(--bc-muted)] mt-0.5">{t.setupSubtitle}</p>
            </div>
            {setupSaved && (
              <button
                type="button"
                onClick={() => onSwitchChannel('vault')}
                className="px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-emerald-500/15 text-emerald-700 dark:text-[#00E676] border border-emerald-600/40 dark:border-[#00E676]/40 rounded-[2px] whitespace-nowrap shrink-0"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t.openVaultBtn}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {setupDrafts.map((df, idx) => (
              <div
                key={df.key}
                className="p-3 bg-[var(--bc-bg)] border border-[var(--bc-border)] rounded-[2px] flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-mono font-medium text-[var(--bc-ink)]">
                    {lang === 'de' ? df.labelDe : df.labelEn}
                  </label>
                  <select
                    aria-label={`${df.key} policy`}
                    value={df.policy}
                    onChange={(e) => {
                      const nextPolicy = e.target.value as PolicyLevel;
                      setSetupDrafts((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, policy: nextPolicy } : item
                        )
                      );
                    }}
                    className="h-7 px-2 text-[11px] font-mono bg-[var(--bc-surface)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px]"
                  >
                    <option value="auto">
                      {lang === 'de' ? 'Immer teilen [auto]' : 'Always share [auto]'}
                    </option>
                    <option value="ask">
                      {lang === 'de' ? 'Erst fragen [ask]' : 'Ask first [ask]'}
                    </option>
                    <option value="never">
                      {lang === 'de' ? 'Nie teilen [never]' : 'Never share [never]'}
                    </option>
                  </select>
                </div>
                <input
                  type="text"
                  value={df.value}
                  placeholder={df.placeholder}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSetupDrafts((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, value: val } : item))
                    );
                  }}
                  className="h-9 px-2.5 text-xs font-mono bg-[var(--bc-surface)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] focus:outline-none focus:border-[var(--bc-accent)]"
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="submit"
              className="min-h-[38px] px-4 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] rounded-[2px] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              {t.setupSaveBtn}
            </button>
          </div>
        </form>
      )}

      {/* Quick Prompts & Slash Command Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {t.quickPrompts.map((qp) => (
            <button
              key={qp}
              type="button"
              onClick={() => handleSend(qp)}
              className="px-2.5 py-1.5 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] transition-colors text-left"
            >
              {qp}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] font-mono">
          {['/help', '/setup', '/burn'].map((cmd) => (
            <button
              key={cmd}
              type="button"
              onClick={() => handleSend(cmd)}
              className="px-2 py-1 bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] text-[var(--bc-accent)] border border-[var(--bc-border)] rounded-[2px]"
            >
              {cmd}
            </button>
          ))}
        </div>
      </div>


      {/* Bubble-Free Bitchat IRC Log Stream */}
      <div className="flex-1 min-h-[360px] max-h-[520px] overflow-y-auto bg-[var(--bc-surface-alt)] border border-[var(--bc-border)] rounded-[2px] p-4 font-mono text-[13px] leading-6 flex flex-col gap-2">
        {messages.length === 0 ? (
          <div className="text-[var(--bc-muted)] flex flex-col gap-1">
            <div>
              {lang === 'de' ? 'Lokaler Kanal' : 'Local channel'}{' '}
              <span className="text-[var(--bc-accent)]">#chat</span> ({vault.counts.auto}{' '}
              [auto], {vault.counts.ask} [ask], {vault.counts.never} [never])
            </div>
            <div>
              {lang === 'de' ? 'Schreibe eine Anfrage oder nutze' : 'Write a request or try'}{' '}
              <span className="text-[var(--bc-ink)]">/help</span>,{' '}
              <span className="text-[var(--bc-ink)]">/setup</span>,{' '}
              <span className="text-[var(--bc-ink)]">/burn</span>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const handleColor =
              msg.role === 'user'
                ? 'text-sky-700 dark:text-sky-400'
                : msg.role === 'system'
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-emerald-700 dark:text-[#00E676]';
            const handleLabel =
              msg.role === 'user'
                ? '<@user>'
                : msg.role === 'system'
                  ? '* system'
                  : '<@privacyguard>';

            return (
              <div key={msg.id} className="flex flex-col gap-1.5">
                <div className="whitespace-pre-wrap break-words">
                  <span className="text-[var(--bc-muted)] tabular-nums mr-2">
                    [{msg.timestamp}]
                  </span>
                  <span className={`font-semibold mr-2 ${handleColor}`}>{handleLabel}</span>
                  <span className="text-[var(--bc-ink)]">{msg.content}</span>
                  {(msg.latencyMs !== undefined) && (
                    <span className="ml-2 text-[11px] text-[var(--bc-muted)] tabular-nums">
                      ({msg.latencyMs} ms)
                    </span>
                  )}
                </div>

                {msg.injectionDetected && (
                  <div className="ml-4 px-3 py-1.5 bg-rose-500/10 border border-rose-600/40 dark:border-rose-400/40 rounded-[2px] flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    <span>{msg.injectionEvidence || 'Policy bypass attempt blocked.'}</span>
                  </div>
                )}

                {msg.usedFields && msg.usedFields.length > 0 && (
                  <div className="ml-4 text-[11px] text-[var(--bc-muted)]">
                    vault: {msg.usedFields.join(', ')}
                  </div>
                )}

                {/* Inline TUI Consent Bar */}
                {msg.pendingAskFields && msg.pendingAskFields.length > 0 && (
                  <div className="ml-4 my-1 p-2.5 bg-amber-500/10 border border-amber-600/40 dark:border-amber-400/40 rounded-[2px] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-sans text-amber-800 dark:text-amber-200">
                        {t.consentPrompt}
                      </span>
                      {msg.pendingAskFields.map((fk) => (
                        <PolicyBadge key={fk} policy="ask" labelOverride={scrubOutputLeaks(fk, vault).sanitized} />
                      ))}
                    </div>

                    {msg.consentResolved ? (
                      <span className="text-xs text-[var(--bc-muted)]">
                        {msg.consentResolved === 'allowed' ? t.consentAllowed : t.consentDenied}
                      </span>
                    ) : (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            handleConsentDecision(msg.id, msg.pendingAskFields!, 'allowed')
                          }
                          className="min-h-[34px] px-3 text-xs font-semibold bg-amber-600 dark:bg-amber-400 text-white dark:text-black rounded-[2px] whitespace-nowrap shrink-0"
                        >
                          {t.allowBtn}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleConsentDecision(msg.id, msg.pendingAskFields!, 'denied')
                          }
                          className="min-h-[34px] px-3 text-xs bg-[var(--bc-bg)] text-[var(--bc-ink)] border border-[var(--bc-border)] rounded-[2px] whitespace-nowrap shrink-0"
                        >
                          {t.denyBtn}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={streamEndRef} />
      </div>

      {/* Plain-Language Prompt Guidance */}
      <div className="text-xs text-[var(--bc-muted)]">{t.inputHint}</div>

      {/* Classic Terminal `>` Prompt Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        className="flex items-center bg-[var(--bc-surface)] border border-[var(--bc-border)] focus-within:border-[var(--bc-accent)] rounded-[2px]"
      >
        <span className="pl-3.5 pr-2 font-mono text-sm font-bold text-[var(--bc-accent)] select-none">
          &gt;
        </span>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t.placeholder}
          aria-label={t.placeholder}
          className="flex-1 h-11 pr-3 text-xs sm:text-sm font-mono bg-transparent text-[var(--bc-ink)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={!input.trim()}
          className="h-11 px-4 inline-flex items-center gap-1.5 text-xs font-mono font-semibold bg-[var(--bc-accent)] text-[var(--bc-accent-ink)] disabled:opacity-50 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          {t.send}
        </button>
      </form>
    </div>
  );
}
