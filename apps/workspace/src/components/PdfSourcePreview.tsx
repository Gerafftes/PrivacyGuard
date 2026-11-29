import { useEffect, useRef, useState } from 'react';
import { getDocument } from '../lib/pdfReader';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { Language } from '../types/privacy';

export default function PdfSourcePreview({ file, lang }: { file: File; lang: Language }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let loading: ReturnType<typeof getDocument> | undefined;
    setPdf(null);
    setPage(1);
    setFailed(false);
    void file.arrayBuffer().then(async bytes => {
      if (cancelled) return;
      loading = getDocument({
        data: new Uint8Array(bytes),
        useWorkerFetch: false,
        useWasm: false,
        disableFontFace: true,
      });
      const document = await loading.promise;
      if (!cancelled) setPdf(document);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      void loading?.destroy().catch(() => {});
    };
  }, [file]);

  useEffect(() => {
    const target = canvas.current;
    if (!target || !pdf) return;
    let cancelled = false;
    let rendering: RenderTask | undefined;
    void pdf.getPage(page).then(async source => {
      if (cancelled) return;
      const natural = source.getViewport({ scale: 1 });
      const viewport = source.getViewport({ scale: Math.min(1.5, 1000 / Math.max(natural.width, natural.height)) });
      target.width = viewport.width;
      target.height = viewport.height;
      rendering = source.render({ canvas: target, viewport });
      await rendering.promise;
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; rendering?.cancel(); };
  }, [pdf, page]);

  const de = lang === 'de';
  if (failed) return <p role="status">{de ? 'Die Seitenansicht konnte nicht geladen werden.' : 'The page preview could not load.'}</p>;
  return (
    <div className="space-y-2 rounded-[2px] border border-[var(--bc-border)] p-2">
      {pdf ? <div className="flex items-center justify-between gap-2 text-xs">
        <button type="button" disabled={page <= 1} onClick={() => setPage(previous => previous - 1)}>{de ? 'Zurück' : 'Previous'}</button>
        <span role="status">{de ? 'Seite' : 'Page'} {page} / {pdf.numPages}</span>
        <button type="button" disabled={page >= pdf.numPages} onClick={() => setPage(previous => previous + 1)}>{de ? 'Weiter' : 'Next'}</button>
      </div> : <p role="status">{de ? 'Seitenansicht wird geladen …' : 'Loading page preview …'}</p>}
      <canvas ref={canvas} className="mx-auto block h-auto max-w-full bg-white" aria-label={de ? 'PDF-Originalseite' : 'Original PDF page'} />
    </div>
  );
}
