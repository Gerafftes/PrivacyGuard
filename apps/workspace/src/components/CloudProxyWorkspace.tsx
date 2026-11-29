import { useState } from 'react';
import { ArrowRight, Copy, RefreshCw } from 'lucide-react';
import type { Language, ParsedVault } from '../types/privacy';
import { copyToClipboard } from '../lib/browserUtils';
import { PROXY_DEMO_CONTRACT } from '../lib/demoData';
import { pseudonymizeText, restorePlaceholders } from '../lib/guardEngine';

export function CloudProxyWorkspace({ lang, vault }: { lang: Language; vault: ParsedVault }) {
  const german = lang === 'de';
  const [source, setSource] = useState('');
  const [preview, setPreview] = useState<ReturnType<typeof pseudonymizeText> | null>(null);
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const inputClass = 'w-full min-h-48 p-3 resize-y text-xs font-mono bg-[var(--bc-surface-alt)] border border-[var(--bc-border)] rounded-[2px]';
  const buttonClass = 'min-h-9 px-3 inline-flex items-center justify-center gap-2 text-xs font-mono bg-[var(--bc-surface)] hover:border-[var(--bc-accent)] border border-[var(--bc-border)] rounded-[2px] disabled:opacity-50';

  function changeSource(text: string) {
    setSource(text);
    setPreview(null);
    setDraft('');
    setCopied(false);
  }

  function createPreview() {
    const next = pseudonymizeText(source, vault);
    setPreview(next);
    setDraft(next.pseudonymizedText);
    setCopied(false);
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap gap-4 items-end justify-between pb-4 border-b border-[var(--bc-border)]">
        <div>
          <h1 className="text-lg font-semibold">{german ? 'Platzhalter-Werkstatt' : 'Placeholder workspace'}</h1>
          <p className="mt-1 text-sm text-[var(--bc-muted)]">
            {german ? 'Ersetze erkannte Daten durch Platzhalter und bearbeite den Text lokal. Gesperrte Treffer bleiben bei der Wiederherstellung geschwärzt.' : 'Replace detected data with placeholders and edit the text locally. Locked matches stay redacted when restoring values.'}
          </p>
        </div>
        <button type="button" onClick={() => changeSource(PROXY_DEMO_CONTRACT.text)} className={buttonClass}>
          <RefreshCw className="w-3.5 h-3.5" /> {german ? 'Synthetisches Beispiel' : 'Synthetic example'}
        </button>
      </header>

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="flex flex-col gap-2 min-w-0">
          <label htmlFor="proxy-source" className="text-xs font-semibold">{german ? 'Ausgangstext' : 'Source text'}</label>
          <textarea id="proxy-source" className={inputClass} spellCheck={false} value={source} onChange={(event) => changeSource(event.target.value)} />
          <button type="button" disabled={!source.trim()} onClick={createPreview} className={buttonClass}>
            <ArrowRight className="w-3.5 h-3.5" /> {german ? 'Platzhalter einsetzen' : 'Insert placeholders'}
          </button>
        </section>

        <section className="flex flex-col gap-2 min-w-0">
          <label htmlFor="proxy-draft" className="text-xs font-semibold">{german ? 'Text mit Platzhaltern' : 'Text with placeholders'}</label>
          <textarea id="proxy-draft" className={inputClass} disabled={!preview} spellCheck={false} value={draft} onChange={(event) => { setDraft(event.target.value); setCopied(false); }} />
          <button type="button" disabled={!preview?.pseudonymizedText} onClick={async () => setCopied(await copyToClipboard(preview?.pseudonymizedText ?? ''))} className={buttonClass}>
            <Copy className="w-3.5 h-3.5" /> {copied ? (german ? 'Kopiert' : 'Copied') : (german ? 'Platzhalter-Vorschau kopieren' : 'Copy placeholder preview')}
          </button>
        </section>

        <section className="flex flex-col gap-2 min-w-0">
          <h2 className="text-xs font-semibold">{german ? 'Lokal wiederhergestellter Text' : 'Locally restored text'}</h2>
          <pre className="min-h-48 p-3 text-xs whitespace-pre-wrap wrap-anywhere bg-[var(--bc-surface-alt)] border border-[var(--bc-border)] rounded-[2px]">{preview && restorePlaceholders(draft, preview.mappings)}</pre>
        </section>
      </div>
    </div>
  );
}
