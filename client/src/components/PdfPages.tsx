import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

import { tr } from '@aura18/shared';
interface PdfPagesProps {
  /** Address of the PDF on the AURA server */
  url: string;
  /** Dark stage mode: pages are shown inverted (white text on black) */
  dark: boolean;
  /** Called after each page is drawn (the annotation layer resizes to the new height) */
  onLayout?: () => void;
}

/**
 * Draws every page of a PDF as a real image stacked in the music stand's scroll area, so the
 * pedal, the leader's scroll sync and the handwritten notes work on PDFs too. pdf.js is
 * bundled with the app (no internet on stage) and loaded only when a song has a PDF.
 */
export const PdfPages: React.FC<PdfPagesProps> = ({ url, dark, onLayout }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState(false);
  const [width, setWidth] = useState(0);
  const onLayoutRef = useRef(onLayout);
  onLayoutRef.current = onLayout;

  // Follow the container width (sharp pages on phones, tablets and big screens)
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let t: number | undefined;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => setWidth(Math.round(el.clientWidth)), 150);
    });
    ro.observe(el);
    setWidth(Math.round(el.clientWidth));
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, []);

  // 1) Open the document (once per PDF)
  useEffect(() => {
    let cancelled = false;
    let close: (() => void) | null = null;
    setDoc(null);
    setError(false);
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
        const task = pdfjs.getDocument({ url, withCredentials: true });
        close = () => void task.destroy();
        const loaded = await task.promise;
        if (cancelled) close();
        else setDoc(loaded);
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      close?.();
    };
  }, [url]);

  // 2) Draw the pages at the current width
  useEffect(() => {
    const host = hostRef.current;
    if (!doc || !host || width < 50) return;
    let cancelled = false;
    (async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const canvases = host.querySelectorAll('canvas');
      for (let n = 1; n <= doc.numPages && !cancelled; n++) {
        const canvas = canvases[n - 1];
        if (!canvas) break;
        const page = await doc.getPage(n);
        const viewport = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
        try {
          await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
        } catch {
          // a newer render (resize) replaced this one
        }
        onLayoutRef.current?.();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [doc, width]);

  return (
    <div ref={hostRef} className="w-full">
      {!doc && !error && <p className="p-6 text-[15px] opacity-70">{tr("Caricamento dello spartito…")}</p>}
      {error && (
        <p className="p-6 text-[15px]">
          {tr("Non riesco ad aprire il PDF di questo brano. Prova a caricarlo di nuovo dalla scheda del brano.")}
        </p>
      )}
      {doc &&
        Array.from({ length: doc.numPages }, (_, i) => (
          <canvas
            key={i}
            aria-label={tr("Pagina {v0} di {numPages}", { v0: i + 1, numPages: doc.numPages })}
            className="block w-full"
            style={dark ? { filter: 'invert(0.92) hue-rotate(180deg) contrast(1.05)' } : undefined}
          />
        ))}
    </div>
  );
};
