import { parentPort } from 'node:worker_threads';
import { mixStems } from './mixdown.js';
import type { SongStems } from './library.js';

/** Runs in its own thread: decoding/converting a song never stalls the song that is playing */
parentPort?.on('message', async ({ id, stems }: { id: number; stems: SongStems }) => {
  try {
    const result = await mixStems(stems);
    parentPort!.postMessage({ id, ok: true, result }, [result.pcm.buffer as ArrayBuffer]);
  } catch (e) {
    parentPort!.postMessage({ id, ok: false, error: (e as Error).message });
  }
});
