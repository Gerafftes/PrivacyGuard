import { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileText, RefreshCw, ScanLine, Upload } from 'lucide-react';
import { getCopy } from '../lib/i18n';
import type { Language } from '../types/privacy';
import PdfSourcePreview from './PdfSourcePreview';

type Mode = 'redact' | 'fill_form';
type Status = 'queued' | 'running' | 'needs_approval' | 'completed' | 'failed';
type Entry = { document_id: string; label: string; mode: Mode };
type Summary = { job_id: string; status: Status };
type Job = Summary & {
  pending: { field_id: string; label: string; context?: string }[];
  blocked: string[];
  redaction_count: number;
  error?: string;
};
type Preview = { original: string; spans: { start: number; end: number; text: string }[] };
type Output = { text: string; pdf_verified: boolean; preview?: Preview };
type Inspection = {
  sha256: string;
  local_model: boolean;
  text?: string;
  fields?: { id: string; label: string; page: number; read_only: boolean }[];
};
type Props = { lang: Language; token: string; onSessionExpired: () => void };

const panel = 'border border-[var(--bc-border)] bg-[var(--bc-surface)] rounded-[2px] p-4 space-y-3 min-w-0';
const label = 'text-xs font-mono font-semibold text-[var(--bc-ink)]';
const control = 'inline-flex min-h-10 items-center gap-2 rounded-[2px] border border-[var(--bc-border)] px-3 py-2 text-xs font-mono font-semibold text-[var(--bc-ink)] hover:border-[var(--bc-accent)] disabled:opacity-50 aria-pressed:border-[var(--bc-accent)]';
const primary = `${control} bg-[var(--bc-accent)] text-[var(--bc-accent-ink)]`;
const field = 'block w-full min-w-0 border border-[var(--bc-border)] bg-[var(--bc-bg)] p-2 text-sm rounded-[2px]';

function words(lang: Language) {
  const copy = getCopy(lang).pdfStudio;
  return lang === 'de' ? {
    title: copy.title, textTab: copy.tabRedact, formTab: copy.tabAcroForm,
    intro: 'PDF prüfen, lokal bearbeiten und geprüft exportieren.',
    import: 'PDF importieren', inspect: 'Datei prüfen', file: 'PDF-Datei', choose: 'PDF auswählen', empty: 'Keine Datei ausgewählt',
    original: 'Original anzeigen', originalText: 'Originaltext',
    terms: 'Begriffe schwärzen', termHint: 'Ein exakter Begriff pro Zeile.',
    readonly: 'Schreibgeschützt', manual: 'Bearbeitung bestätigen und registrieren',
    model: 'Für lokalen Modelllauf registrieren', registered: 'PDF registriert. Starte den Auftrag unter Dokumente.',
    docs: 'Dokumente', jobs: 'Aufträge', documentId: 'Dokument-ID', jobId: 'Auftrags-ID', start: 'Auftrag starten', refresh: 'Aktualisieren',
    noJobs: 'Aufträge erscheinen hier, sobald du einen startest.',
    approve: 'Freigeben', skip: 'Überspringen', blocked: 'Gesperrt',
    result: 'Geprüftes Ergebnis', download: 'Geprüftes PDF herunterladen',
    unverified: 'PDF-Nachprüfung fehlgeschlagen. Download gesperrt.',
    verified: 'geprüfte Fundstellen', preview: 'Vorschau', masked: 'Geschwärzt',
    status: { queued: 'Wartet', running: 'Läuft', needs_approval: 'Freigabe erforderlich', completed: 'Abgeschlossen', failed: 'Fehlgeschlagen' },
    error: {
      pdf_import_too_large: 'Die PDF-Datei darf höchstens 4 MiB groß sein.',
      pdf_unsupported: 'Die PDF-Struktur wird nicht unterstützt.',
      pdf_source_changed: 'Die Datei hat sich geändert. Prüfe sie erneut.',
      pdf_selection_invalid: 'Prüfe deine Eingaben und die ausgewählten Fundstellen.',
      pdf_verification_failed: 'PDF-Nachprüfung fehlgeschlagen. Download gesperrt.',
      model_unavailable: 'Das lokale Modell oder der Start-Tresor ist nicht verfügbar.',
      invalid_model_output: 'Die Modellantwort passt nicht zum Dokument.',
      document_instruction: 'Verdächtige Anweisung erkannt. Der Auftrag wurde gestoppt.',
      capacity_reached: 'Die maximale Anzahl lokaler Dokumente oder Aufträge ist erreicht.',
    } as Record<string, string>,
    generic: 'Lokaler Aufruf fehlgeschlagen. Aktualisiere den Stand und versuche es erneut.',
  } : {
    title: copy.title, textTab: copy.tabRedact, formTab: copy.tabAcroForm,
    intro: 'Inspect PDFs, edit them locally, and download verified exports.',
    import: 'Import PDF', inspect: 'Inspect file', file: 'PDF file', choose: 'Choose PDF', empty: 'No file selected',
    original: 'Show original', originalText: 'Original text',
    terms: 'Terms to redact', termHint: 'Enter one exact term per line.',
    readonly: 'Read only', manual: 'Confirm edits and register',
    model: 'Register for local inference', registered: 'PDF registered. Start the job under Documents.',
    docs: 'Documents', jobs: 'Jobs', documentId: 'Document ID', jobId: 'Job ID', start: 'Start job', refresh: 'Refresh',
    noJobs: 'Jobs appear here after you start one.',
    approve: 'Approve', skip: 'Skip', blocked: 'Blocked',
    result: 'Verified result', download: 'Download verified PDF',
    unverified: 'PDF verification failed. Download blocked.',
    verified: 'verified occurrences', preview: 'Preview', masked: 'Redacted',
    status: { queued: 'Queued', running: 'Running', needs_approval: 'Approval required', completed: 'Completed', failed: 'Failed' },
    error: {
      pdf_import_too_large: 'The PDF file must be 4 MiB or smaller.',
      pdf_unsupported: 'This PDF structure is unsupported.',
      pdf_source_changed: 'The file changed. Inspect it again.',
      pdf_selection_invalid: 'Check your entries and the selected occurrences.',
      pdf_verification_failed: 'PDF verification failed. Download blocked.',
      model_unavailable: 'The local model or launch vault is unavailable.',
      invalid_model_output: 'The model response does not match the document.',
      document_instruction: 'Suspicious instruction detected. The job was stopped.',
      capacity_reached: 'The limit for local documents or jobs has been reached.',
    } as Record<string, string>,
    generic: 'The local request failed. Refresh and try again.',
  };
}

function maskedParts(preview: Preview, expected: number) {
  if (preview.spans.length !== expected) return null;
  const codepoints = Array.from(preview.original);
  const parts = [];
  let cursor = 0;
  for (const { start, end, text } of preview.spans) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < cursor || end <= start || end > codepoints.length ||
        codepoints.slice(start, end).join('') !== text) return null;
    parts.push({ text: codepoints.slice(cursor, start).join(''), masked: false },
      { text: '█'.repeat(end - start), masked: true });
    cursor = end;
  }
  parts.push({ text: codepoints.slice(cursor).join(''), masked: false });
  return parts;
}

export default function PdfWorkspace({ lang, token, onSessionExpired }: Props) {
  const t = words(lang);
  const [mode, setMode] = useState<Mode>('redact');
  const [file, setFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [terms, setTerms] = useState('');
  const [values, setValues] = useState(new Map<string, string>());
  const [docs, setDocs] = useState<Entry[]>([]);
  const [jobs, setJobs] = useState<Summary[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [output, setOutput] = useState<Output | null>(null);
  const [original, showOriginal] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const expired = useRef(onSessionExpired);
  expired.current = onSessionExpired;

  function client(signal: AbortSignal) {
    async function send(path: string, body: BodyInit, contentType?: string) {
      const headers = new Headers({ Authorization: `Bearer ${token}` });
      if (contentType) headers.set('Content-Type', contentType);
      return fetch(path, {
        method: 'POST', body, headers, signal,
        credentials: 'omit', mode: 'same-origin', cache: 'no-store', redirect: 'error',
      });
    }

    async function unwrap<T>(response: Response): Promise<T> {
      if (response.status === 401) throw new Error('unauthorized');
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.ok !== true) throw new Error(data?.error ?? 'invalid_reply');
      return data.result as T;
    }

    const api = async <T,>(payload: object) =>
      unwrap<T>(await send('/api', JSON.stringify(payload), 'application/json'));

    return { send, unwrap, api, signal };
  }

  type Client = ReturnType<typeof client>;
  async function lists(request: Client) {
    const [documents, summaries] = await Promise.all([
      request.api<Entry[]>({ op: 'documents' }),
      request.api<Summary[]>({ op: 'jobs' }),
    ]);
    request.signal.throwIfAborted();
    setDocs(documents);
    setJobs(summaries);
    return documents;
  }

  function run(action: (request: Client) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    void action(client(controller.signal)).catch(reason => {
      if (controller.signal.aborted) return;
      if (reason instanceof Error && reason.message === 'unauthorized') expired.current();
      else setError(reason instanceof Error ? reason.message : 'invalid_reply');
    }).finally(() => {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    });
  }

  useEffect(() => {
    run(async request => { await lists(request); });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [token]);

  function clearInspection() {
    setInspection(null);
    setTerms('');
    setValues(new Map());
    setRegistered(false);
    setShowSource(false);
    setError('');
  }

  async function load(request: Client, id: string) {
    setJob(null);
    setOutput(null);
    showOriginal(false);
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const current = await request.api<Job>({ op: 'status', job_id: id });
      request.signal.throwIfAborted();
      if (current.job_id !== id) throw new Error('invalid_reply');
      setJob(current);
      setJobs(previous => previous.map(item => item.job_id === id ? current : item));
      if (current.status === 'completed') {
        setOutput(await request.api<Output>({ op: 'result', job_id: id }));
        return;
      }
      if (current.status !== 'queued' && current.status !== 'running') return;
      await new Promise(resolve => setTimeout(resolve, 250));
      request.signal.throwIfAborted();
    }
  }

  function inspect() {
    if (!file) return;
    run(async request => {
      clearInspection();
      const response = await request.send(`/inspect/${mode}`, file, 'application/pdf');
      setInspection(await request.unwrap<Inspection>(response));
    });
  }

  function register(model: boolean) {
    if (!file || !inspection || (model && !inspection.local_model)) return;
    run(async request => {
      const edits = model ? { mode: mode === 'redact' ? 'model_redact' : 'model_fill_form' }
        : mode === 'redact' ? { mode, terms: terms.split(/\r?\n/).filter(term => term.trim()) }
        : { mode, values: Object.fromEntries((inspection.fields ?? [])
            .filter(item => !item.read_only && values.get(item.id)?.trim())
            .map(item => [item.id, values.get(item.id)])) };
      const body = new FormData();
      body.append('pdf', file, 'document.pdf');
      body.append('review', JSON.stringify({ sha256: inspection.sha256, edits }));
      const entry = await request.unwrap<{ document_id: string }>(await request.send('/import', body));
      // Registration is a write. Clear the draft before a separate list refresh can fail.
      clearInspection();
      setFile(null);
      if (input.current) input.current.value = '';
      setRegistered(true);
      if (!(await lists(request)).some(item => item.document_id === entry.document_id)) {
        throw new Error('document_unavailable');
      }
    });
  }

  function start(entry: Entry) {
    run(async request => {
      setJob(null);
      setOutput(null);
      showOriginal(false);
      const summary = await request.api<Summary>({ op: 'start', document_id: entry.document_id, mode: entry.mode });
      setJobs(previous => previous.some(item => item.job_id === summary.job_id) ? previous : [summary, ...previous]);
      await load(request, summary.job_id);
    });
  }

  function decide(id: string, decision: 'approve' | 'skip') {
    if (!job || job.status !== 'needs_approval') return;
    const { job_id } = job;
    run(async request => {
      try {
        await request.api<Job>({ op: 'decide', job_id, field_id: id, decision });
      } finally {
        if (!request.signal.aborted) await load(request, job_id);
      }
    });
  }

  function download() {
    if (!job || job.status !== 'completed' || !output?.pdf_verified) return;
    const { job_id } = job;
    run(async request => {
      const response = await request.send('/pdf', JSON.stringify({ job_id }), 'application/json');
      if (!response.ok) await request.unwrap(response);
      if (response.headers.get('Content-Type') !== 'application/pdf') throw new Error('pdf_verification_failed');
      const blob = await response.blob();
      if (await blob.slice(0, 5).text() !== '%PDF-') throw new Error('pdf_verification_failed');
      request.signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'privacyguard.pdf';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  const parts = output?.preview && job ? maskedParts(output.preview, job.redaction_count) : null;
  const canRegister = mode === 'redact' ? Boolean(terms.trim()) :
    (inspection?.fields ?? []).some(item => !item.read_only && values.get(item.id)?.trim());

  return (
    <section className="space-y-5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--bc-border)]">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t.title}</h1>
          <p className="mt-1 text-sm text-[var(--bc-muted)]">{t.intro}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['redact', 'fill_form'] as const).map((tab) => (
            <button key={tab} type="button" className={control} disabled={busy} aria-pressed={mode === tab}
              onClick={() => { if (mode !== tab) { setMode(tab); clearInspection(); } }}>
              {tab === 'redact' ? <FileText size={16} /> : <FileSpreadsheet size={16} />}
              {tab === 'redact' ? t.textTab : t.formTab}
            </button>
          ))}
        </div>
      </div>
      {error && <p role="alert" className="rounded-[2px] border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm">{t.error[error] ?? t.generic}</p>}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className={panel}>
          <h2 className={label}>{t.import}</h2>
          {registered && <p role="status" className="text-sm">{t.registered}</p>}
          <span className="block truncate text-sm text-[var(--bc-muted)]" title={file?.name}>{file?.name ?? t.empty}</span>
          <div className="flex flex-wrap gap-2">
            <input id="workspace-pdf-file" ref={input} type="file" accept="application/pdf,.pdf" disabled={busy}
              aria-label={t.file} tabIndex={-1} className="sr-only"
              onChange={event => { clearInspection(); setFile(event.currentTarget.files?.[0] ?? null); }} />
            <button type="button" className={control} disabled={busy} onClick={() => input.current?.click()}><Upload size={16} />{t.choose}</button>
            <button type="button" className={control} disabled={busy || !file} onClick={inspect}><ScanLine size={16} />{t.inspect}</button>
          </div>
          {inspection && file && <>
            <button type="button" className={control} aria-pressed={showSource} onClick={() => setShowSource(value => !value)}>{t.original}</button>
            {showSource && <PdfSourcePreview file={file} lang={lang} />}
            {typeof inspection.text === 'string' && <>
              <h3 className={label}>{t.originalText}</h3>
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words bg-[var(--bc-bg)] p-3 text-sm">{inspection.text}</pre>
              <label className={label} htmlFor="workspace-redaction-terms">{t.terms}</label>
              <textarea id="workspace-redaction-terms" className={field} rows={3} disabled={busy}
                placeholder={t.termHint} value={terms} onChange={event => setTerms(event.currentTarget.value)} />
            </>}
            {inspection.fields?.map(item => (
              <label key={item.id} className="block space-y-1">
                <span className={label}>{item.label}{item.read_only ? ` · ${t.readonly}` : ''}</span>
                <input className={field} disabled={busy || item.read_only} value={values.get(item.id) ?? ''}
                  onChange={event => { const value = event.currentTarget.value; setValues(previous => new Map(previous).set(item.id, value)); }} />
              </label>
            ))}
            <div className="flex flex-wrap gap-2">
              {inspection.local_model && <button type="button" className={primary} disabled={busy} onClick={() => register(true)}>{t.model}</button>}
              <button type="button" className={control} disabled={busy || !canRegister} onClick={() => register(false)}>{t.manual}</button>
            </div>
          </>}
        </div>
        <div className="space-y-4 min-w-0">
          <div className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={label}>{t.docs}</h2>
              <button type="button" className={control} disabled={busy}
                onClick={() => run(async request => { await lists(request); if (job) await load(request, job.job_id); })}>
                <RefreshCw size={14} />{t.refresh}
              </button>
            </div>
            {docs.map(entry => (
              <div key={entry.document_id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bc-border)] pt-2">
                <div className="min-w-0">
                  <span className="text-sm break-words">{entry.label}</span>
                  <p className="text-xs">{t.documentId} <code className="select-all break-all">{entry.document_id}</code></p>
                </div>
                <button type="button" className={control} disabled={busy} aria-label={`${t.start}: ${entry.label}`}
                  onClick={() => start(entry)}>{t.start}</button>
              </div>
            ))}
          </div>
          <div className={panel}>
            <h2 className={label}>{t.jobs}</h2>
            {!jobs.length && <p className="text-sm text-[var(--bc-muted)]">{t.noJobs}</p>}
            <div className="flex flex-wrap gap-2">
              {jobs.map((item, index) => (
                <button key={item.job_id} type="button" className={control} disabled={busy}
                  aria-pressed={job?.job_id === item.job_id} onClick={() => run(request => load(request, item.job_id))}>
                  {index + 1} · {t.status[item.status]}
                </button>
              ))}
            </div>
            {job && <div className="space-y-3 border-t border-[var(--bc-border)] pt-3">
              <div role="status"><h3 className={label}>{t.status[job.status]}</h3></div>
              <p className="text-xs">{t.jobId} <code className="select-all break-all">{job.job_id}</code></p>
              {job.error && <p role="alert" className="text-sm">{t.error[job.error] ?? t.generic}</p>}
              {job.blocked.map((name, index) => <p key={index} className="text-sm">{name} · {t.blocked}</p>)}
              {job.status === 'needs_approval' && job.pending.map(item => (
                <div key={item.field_id} className="space-y-2">
                  <p className={label}>{item.label}</p>
                  {item.context && <p className="text-sm whitespace-pre-wrap break-words">{item.context}</p>}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={primary} disabled={busy} aria-label={`${item.label} ${t.approve}`}
                      onClick={() => decide(item.field_id, 'approve')}>{t.approve}</button>
                    <button type="button" className={control} disabled={busy} aria-label={`${item.label} ${t.skip}`}
                      onClick={() => decide(item.field_id, 'skip')}>{t.skip}</button>
                  </div>
                </div>
              ))}
              {job.status === 'completed' && output && <>
                {parts && output.preview && <>
                  <h3 className={label}>{job.redaction_count} {t.verified}</h3>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={control} aria-pressed={!original} onClick={() => showOriginal(false)}>{t.preview}</button>
                    <button type="button" className={control} aria-pressed={original} onClick={() => showOriginal(true)}>{t.original}</button>
                  </div>
                  <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words bg-[var(--bc-bg)] p-3 text-sm">
                    {original ? output.preview.original : parts.map((part, index) => part.masked
                      ? <span key={index} aria-label={t.masked} className="select-none bg-zinc-800 text-zinc-800 blur-[2px]"><span aria-hidden>{part.text}</span></span>
                      : part.text)}
                  </p>
                </>}
                <h3 className={label}>{t.result}</h3>
                <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words p-2 text-sm">{output.text}</p>
                {output.pdf_verified
                  ? <button type="button" className={primary} disabled={busy} onClick={download}><Download size={16} />{t.download}</button>
                  : <p role="status" className="text-sm">{t.unverified}</p>}
              </>}
            </div>}
          </div>
        </div>
      </div>
    </section>
  );
}
