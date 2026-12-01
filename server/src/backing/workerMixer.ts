import { tk } from '@aura18/shared';
import { Worker } from 'node:worker_threads';
import type { Mixdown } from './mixdown.js';
import type { SongStems } from './library.js';

type Pending = { resolve: (m: Mixdown) => void; reject: (e: Error) => void };

/**
 * Stems are read and mixed in a background thread (mixWorker): an MP3 song takes seconds to
 * decode and convert, and the audio callback of the song playing must never wait for that.
 */
export function createWorkerMixer(): (stems: SongStems) => Promise<Mixdown> {
  let worker: Worker | null = null;
  let seq = 0;
  const pending = new Map<number, Pending>();

  const failAll = (err: Error) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    worker = null; // a new one is started at the next request
  };

  const ensure = (): Worker => {
    if (worker) return worker;
    const w = new Worker(new URL('./mixWorker.js', import.meta.url));
    w.on('message', (msg: { id: number; ok: boolean; result?: Mixdown; error?: string }) => {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok && msg.result) p.resolve(msg.result);
      else p.reject(new Error(msg.error ?? tk('Lettura delle basi non riuscita')));
    });
    w.on('error', (e) => failAll(e instanceof Error ? e : new Error(String(e))));
    w.on('exit', (code) => {
      if (worker === w) failAll(new Error(tk('Lettura delle basi interrotta')));
    });
    w.unref(); // never keeps AURA alive on its own
    worker = w;
    return w;
  };

  return (stems) =>
    new Promise<Mixdown>((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ensure().postMessage({ id, stems });
    });
}
