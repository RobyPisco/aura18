import { HEARTBEAT_MS, tk, tx, type Lang } from '@aura18/shared';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ClientWsMessage,
  ServerWsMessage,
  ShowCuedResponse,
  ShowLockedResponse,
  SnapshotScope,
  StageCueMessage,
  StageLiveSync,
} from '@aura18/shared';
import { MixerEngine } from './mixerEngine.js';
import { exportXr18Scn, importXr18Scn } from './xr18/scnCodec.js';
import { SnapshotStore } from './snapshotStore.js';
import { DeviceStore } from './deviceStore.js';
import { SetlistStore } from './setlistStore.js';
import { SamplerSequenceStore } from './samplerSequenceStore.js';
import { AiAssistantService } from './aiAssistant.js';
import { DmxEngine } from './dmxEngine.js';
import { PanelMidiStore } from './panelMidiStore.js';
import { RecorderStore, RECORDINGS_ROOT } from './recorderStore.js';
import { MonitorStore } from './monitorStore.js';
import { SendMuteStore } from './sendMuteStore.js';
import { ProfileStore, type ProfileIO } from './profileStore.js';
import { BackingService } from './backing/service.js';
import { isShowLocked, showLockDecision } from './showLock.js';
import { WindowsSpeech } from './backing/tts.js';
import { createWorkerMixer } from './backing/workerMixer.js';
import { MidiService } from './midi/service.js';
import { BACKING_DIR, dataFile } from './paths.js';
import {
  JoinRateLimiter,
  apiAccessMiddleware,
  callerLevel,
  isLocalAddress,
  readSession,
  resolveCaller,
  sessionCookie,
} from './auth.js';
import { execFile } from 'node:child_process';
import { LOSSY_TYPES, isExpired, sendBounded, sendStats, startHeartbeat } from './wsResilience.js';
import net from 'node:net';
import { AUTOSAVE_FILE as APP_AUTOSAVE_FILE } from './paths.js';
import { RecoveryManager, restoreTarget } from './recovery.js';

const PORT = Number(process.env.PORT ?? 3018);

/**
 * One AURA per computer: a second copy (launched twice, or while the first is still starting)
 * would talk to the same mixer and sound card. Check the port BEFORE touching the mixer and,
 * if another AURA holds it, leave quietly: the launcher opens the window of the running one.
 */
async function ensureSingleInstance(port: number): Promise<void> {
  const probeOnce = () =>
    new Promise<boolean>((resolve) => {
      const probe = net.createServer();
      probe.once('error', (e: NodeJS.ErrnoException) => resolve(e.code !== 'EADDRINUSE'));
      probe.once('listening', () => probe.close(() => resolve(true)));
      probe.listen(port, '0.0.0.0');
    });
  let free = await probeOnce();
  // Restarted by the supervisor after a crash: the dead copy may hold the port a moment longer
  const deadline = Date.now() + (process.env.AURA18_RESTARTED ? 5000 : 0);
  while (!free && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
    free = await probeOnce();
  }
  if (!free) {
    console.log(`AURA 18 è già in esecuzione su questa porta (${port}): questa copia si chiude.`);
    process.exit(0);
  }
}
await ensureSingleInstance(PORT);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getLanIps(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

const app = express();

/**
 * Same-origin only: a browser request must come from the AURA page itself. Without this, any
 * website open on the main PC could drive the mixer (its requests arrive from 127.0.0.1).
 */
function isSameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true; // non-browser clients send no Origin
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
app.use((req, res, next) => {
  if (!isSameOrigin(req.headers.origin, req.headers.host)) {
    res.status(403).json({ error: tk('Origine non consentita') });
    return;
  }
  next();
});
app.use(express.json({ limit: '50mb' }));

const sendMuteStore = new SendMuteStore();
const engine = new MixerEngine(sendMuteStore);
/** Crash journal (set up below, once the setlist and the backing player exist) */
let recovery: RecoveryManager | null = null;
let shuttingDown = false;
// Write pending mute changes before exiting (Ctrl+C / "Ferma AURA 18"); the crash journal is
// marked clean, so the next start offers no resume
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
  process.on(sig, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    sendMuteStore.flush();
    void (recovery?.shutdown() ?? Promise.resolve()).finally(() => process.exit(0));
  });
}
const snapshotStore = new SnapshotStore();
const deviceStore = new DeviceStore();
const setlistStore = new SetlistStore();
const samplerStore = new SamplerSequenceStore();
const aiService = new AiAssistantService();
const dmxEngine = new DmxEngine();
const panelMidiStore = new PanelMidiStore();
const recorderStore = new RecorderStore();
const monitorStore = new MonitorStore();
const joinLimiter = new JoinRateLimiter();
const profileStore = new ProfileStore();

// Backing tracks: played by this server on the mixer's USB outputs 5-6
const backing = new BackingService({
  dir: BACKING_DIR,
  getShow: () => setlistStore.getState(),
  activateSong: (songId, setlistId) => activateShow(setlistId, songId),
  mixer: {
    isLive: () => engine.getState().connection.mode === 'live' && engine.getState().connection.connected,
    usbReturn: (ch) => engine.getState().channels[ch - 1]?.preamp?.usbReturn ?? null,
    mainLr: async (ch) => {
      const v = await engine.queryMixer(`/ch/${String(ch).padStart(2, '0')}/mix/lr`);
      return typeof v === 'number' ? v : null;
    },
  },
  createSink: async () => {
    if (process.env.AURA18_FAKE_AUDIO === '1') return new (await import('./backing/nullSink.js')).NullSink(); // tests without the XR18
    // Development / stress harness only: a simulated sound card with the real queue timing
    if (process.env.AURA18_SIM_AUDIO === '1') {
      const { SimulatedAudioSink } = await import('./backing/simSink.js');
      const sink = new SimulatedAudioSink();
      if (process.env.AURA18_SIM_AUDIO_STATS)
        sink.exposeStats(process.env.AURA18_SIM_AUDIO_STATS, () => {
          let wsBufferedBytes = 0;
          for (const c of wss.clients) wsBufferedBytes += c.bufferedAmount;
          return { wsClients: wss.clients.size, wsBufferedBytes, ...sendStats };
        });
      return sink;
    }
    if (process.platform !== 'win32') return null;
    const { RtAudioSink } = await import('./backing/rtSink.js'); // native component, loaded only here
    return new RtAudioSink();
  },
  speech: process.platform === 'win32' ? new WindowsSpeech(dataFile('tts')) : null,
  settingsFile: dataFile('backing-settings.json'),
  stemMixer: createWorkerMixer(),
});
// Crash recovery: what the previous run was doing, if it did not close properly
recovery = new RecoveryManager({
  file: dataFile('recovery-journal.json'),
  getShow: () => setlistStore.getState(),
  getBacking: () => backing.getState(),
  // Disk full / drive gone: the resume point is no longer saved. Said once, until it works again
  onWriteHealth: (ok, error) => {
    if (ok) console.log('Giornale di ripresa: di nuovo salvato sul disco.');
    else console.warn(`Giornale di ripresa: scrittura non riuscita (${error ?? '?'}).`);
    backing.setSystemWarning(
      'journal',
      ok ? null : tx('Non riesco a salvare il punto di ripresa sul disco ({err}): se AURA si chiude, la ripresa del brano non sarà disponibile. Libera spazio sul disco.', { err: error ?? '?' }),
    );
  },
});
const resumeOffer = recovery.offer();
{
  // Back on the song of the crash, WITHOUT its automations: the mixer kept its live state
  const target = restoreTarget(recovery.previous, resumeOffer, setlistStore.getState());
  if (target) setlistStore.setActive(target.setlistId, target.songId);
  if (recovery.wasUnclean())
    console.log(
      resumeOffer
        ? `AURA 18 non era stata chiusa correttamente: "${resumeOffer.title}" pronto da ${Math.floor(resumeOffer.fromSec / 60)}:${String(Math.floor(resumeOffer.fromSec % 60)).padStart(2, '0')} (tocca Riprendi).`
        : 'AURA 18 non era stata chiusa correttamente: nessun brano da riprendere.',
    );
}
void backing.init().then(() => {
  // The song is prepared at the resume point; audio starts only when someone taps Riprendi
  if (resumeOffer) backing.setResumeOffer(resumeOffer);
  recovery?.start();
});

// MIDI from the PC: song Program Changes on activation + MIDI Clock locked to the backing track
const midi = new MidiService({
  createBackend: async () => {
    const { createNativeMidiBackend } = await import('./midi/nativeBackend.js'); // native component, loaded only here
    return createNativeMidiBackend();
  },
  getDevices: () => panelMidiStore.getAll().midiDevices,
  getSong: (id) => setlistStore.getState().songs.find((s) => s.id === id),
  settingsFile: dataFile('midi-settings.json'),
});
void midi.init();
backing.on('transport', (e) => midi.onTransport(e));
midi.on('status', (status) => broadcast({ type: 'midi_status', status }));

/** How profiles read the live setup and restore it (each part notifies the connected apps) */
const profileIO: ProfileIO = {
  getMixer: () => engine.getState(),
  applyMixer: (state) => {
    engine.releaseAllMonitorSolos();
    engine.applyState(state); // pushed to the XR18 and tracked by "Ripristina tutto"
    engine.verifyAllFromMixer();
  },
  getMonitor: () => monitorStore.getState(),
  applyMonitor: (cfg) => {
    monitorStore.replaceShared(cfg);
    broadcast({ type: 'monitor_config_updated', config: monitorStore.getState() });
  },
  getDevices: () => deviceStore.list(),
  applyDevice: (d) => {
    deviceStore.update(d.id, {
      role: d.role,
      assignedBuses: d.assignedBuses ?? (d.assignedBus !== undefined ? [d.assignedBus] : undefined),
      allowedChannels: d.allowedChannels ?? [],
    });
    broadcastDevices();
  },
  getLighting: () => ({ lighting: dmxEngine.getState(), ...panelMidiStore.getAll() }),
  applyLighting: (l) => {
    const lighting = dmxEngine.update(l.lighting);
    panelMidiStore.updatePanels(l.panels ?? []);
    panelMidiStore.updateMidiDevices(l.midiDevices ?? []);
    broadcast({ type: 'lighting_updated', lighting });
    broadcast({ type: 'panels_updated', ...panelMidiStore.getAll() });
    midi.refresh(); // devices changed: match and open their ports
  },
};
app.use(apiAccessMiddleware(deviceStore));

/**
 * Recall a saved snapshot: active Monitor Solos are released first (so the musicians' real
 * mutes come back) and protected Monitor Buses keep their personal mix.
 */
function recallSnapshot(saved: SnapshotState, scope: SnapshotScope): void {
  engine.releaseAllMonitorSolos();
  const merged = snapshotStore.applyWithScope(engine.getState(), saved, scope, monitorStore.getProtectedBuses());
  engine.applyState(merged);
}
type SnapshotState = ReturnType<typeof engine.getState>;

let stageLiveSync: StageLiveSync = {
  leaderDeviceId: null,
  songId: setlistStore.getState().activeSongId,
  playing: false,
  elapsedSec: 0,
  scrollRatio: 0,
  bpmFlash: true,
  updatedAt: Date.now(),
};
engine.start();

// Crash-proof local Auto-Backup every 5 minutes (writes data/autosave-latest.json)
const AUTOSAVE_FILE = APP_AUTOSAVE_FILE;
setInterval(() => {
  try {
    fs.mkdirSync(path.dirname(AUTOSAVE_FILE), { recursive: true });
    fs.writeFileSync(
      AUTOSAVE_FILE,
      JSON.stringify(
        {
          savedAt: new Date().toISOString(),
          mixerName: engine.getState().connection.mixerName,
          state: engine.getState(),
        },
        null,
        2,
      ),
      'utf8',
    );
  } catch {
    // ignore disk errors
  }
}, 5 * 60 * 1000);

app.get('/api/auth/me', (req, res) => {
  const ip = req.socket.remoteAddress;
  const { isLocal, device } = resolveCaller(req, deviceStore);
  if (device) deviceStore.touch(device.id, ip);
  res.json({
    isLocalhost: isLocal,
    requirePin: deviceStore.getAuth().requirePin,
    device: isLocal
      ? {
          id: 'localhost-admin',
          name: 'Console Principale (PC)',
          status: 'approved',
          role: 'admin',
          createdAt: 0,
          lastSeenAt: Date.now(),
        }
      : device ?? null,
  });
});

app.post('/api/auth/join', (req, res) => {
  const { deviceId, name, pin } = req.body as { deviceId?: string; name?: string; pin?: string };
  if (!deviceId) {
    res.status(400).json({ error: tk('deviceId mancante') });
    return;
  }
  const ip = req.socket.remoteAddress ?? 'unknown';
  const lockedMs = joinLimiter.lockedForMs(ip);
  if (lockedMs > 0) {
    res.status(429).json({ error: tx('Troppi PIN sbagliati. Riprova tra {s} secondi.', { s: Math.ceil(lockedMs / 1000) }) });
    return;
  }
  const session = readSession(req);
  const presentedToken = session.deviceId === deviceId ? session.token : undefined;
  const result = deviceStore.registerOrRejoin(deviceId, name ?? '', pin ?? '', ip, presentedToken);
  if (!result.ok) {
    if (result.error.startsWith('PIN')) joinLimiter.recordFailure(ip);
    res.status(401).json({ error: result.error });
    return;
  }
  joinLimiter.recordSuccess(ip);
  res.setHeader('Set-Cookie', sessionCookie(deviceId, result.token));
  broadcastDevices();
  res.json({ device: result.device });
});

app.get('/api/devices', async (_req, res) => {
  const lanUrls = getLanIps().map((ip) => `http://${ip}:${PORT}`);
  const primaryUrl = lanUrls[0] ?? `http://localhost:${PORT}`;
  let qrDataUrl = '';
  try {
    qrDataUrl = await QRCode.toDataURL(primaryUrl, {
      margin: 2,
      width: 240,
      color: { dark: '#e2e8f0', light: '#090b10' },
    });
  } catch {
    // ignore
  }
  res.json({
    devices: deviceStore.list(),
    pendingCount: deviceStore.getPendingCount(),
    auth: deviceStore.getAuth(),
    lanUrls,
    primaryUrl,
    qrDataUrl,
  });
});

app.patch('/api/devices/:id', (req, res) => {
  const updated = deviceStore.update(req.params.id, req.body);
  if (!updated) {
    res.status(404).json({ error: tk('Dispositivo non trovato') });
    return;
  }
  broadcastDevices();
  res.json({ device: updated, devices: deviceStore.list() });
});

app.delete('/api/devices/:id', (req, res) => {
  const ok = deviceStore.remove(req.params.id);
  broadcastDevices();
  res.json({ ok, devices: deviceStore.list() });
});

app.post('/api/devices/auth-config', (req, res) => {
  const auth = deviceStore.setAuth(req.body);
  res.json({ auth });
});

// --- Stage / Repertorio / Scalette & Song Automations ---
app.get('/api/show', (_req, res) => {
  res.json({ show: setlistStore.getState() });
});

app.post('/api/show/songs', (req, res) => {
  const song = setlistStore.upsertSong(req.body);
  broadcast({ type: 'show_updated', show: setlistStore.getState() });
  backing.rescan(); // the backing files are matched by title
  res.json({ song, show: setlistStore.getState() });
});

app.put('/api/show/songs/:id/annotations', (req, res) => {
  const { annotations } = req.body as { annotations?: unknown[] };
  const song = setlistStore.updateAnnotations(req.params.id, annotations as never);
  if (!song) {
    res.status(404).json({ error: tk('Brano non trovato') });
    return;
  }
  broadcast({ type: 'show_updated', show: setlistStore.getState() });
  res.json({ ok: true, show: setlistStore.getState() });
});

// Song PDF scores: separate files, downloaded only by the devices that open the song
app.get('/api/show/songs/:id/pdf', (req, res) => {
  const file = setlistStore.pdfPath(req.params.id);
  if (!file) {
    res.status(404).json({ error: tk('Questo brano non ha un PDF') });
    return;
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable'); // URL changes with ?v=
  res.sendFile(file);
});

// Streamed to disk: a big score never blocks the thread that feeds the backing tracks
app.put('/api/show/songs/:id/pdf', async (req, res) => {
  if (Number(req.headers['content-length']) > 40 * 1024 * 1024) {
    req.resume();
    res.status(413).json({ error: tk('Il PDF supera i 40 MB.') });
    return;
  }
  const result = await setlistStore.setPdfFromStream(req.params.id, req);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  broadcast({ type: 'show_updated', show: setlistStore.getState() });
  res.json({ song: result.song, show: setlistStore.getState() });
});

app.delete('/api/show/songs/:id/pdf', (req, res) => {
  const song = setlistStore.removePdf(req.params.id);
  if (!song) {
    res.status(404).json({ error: tk('Brano non trovato') });
    return;
  }
  broadcast({ type: 'show_updated', show: setlistStore.getState() });
  res.json({ song, show: setlistStore.getState() });
});

app.delete('/api/show/songs/:id', (req, res) => {
  setlistStore.deleteSong(req.params.id);
  broadcast({ type: 'show_updated', show: setlistStore.getState() });
  backing.rescan();
  res.json({ ok: true, show: setlistStore.getState() });
});

app.post('/api/show/setlists', (req, res) => {
  const setlist = setlistStore.upsertSetlist(req.body);
  broadcast({ type: 'show_updated', show: setlistStore.getState() });
  res.json({ setlist, show: setlistStore.getState() });
});

app.delete('/api/show/setlists/:id', (req, res) => {
  setlistStore.deleteSetlist(req.params.id);
  broadcast({ type: 'show_updated', show: setlistStore.getState() });
  res.json({ ok: true, show: setlistStore.getState() });
});

/**
 * Make a song (and/or setlist) active, with all its automations: XR18 snapshot, delay tempo,
 * sampler bank, recording marker, stage sync reset, backing tracks prepared.
 */
function activateShow(activeSetlistId?: string | null, activeSongId?: string | null) {
  const song = setlistStore.setActive(activeSetlistId, activeSongId);
  // Program Changes from the PC: only when a song is chosen (not when just the setlist changes)
  if (song && activeSongId !== undefined) midi.songActivated(song);
  if (song) {
    if (song.snapshotId) {
      const snap = snapshotStore.get(song.snapshotId);
      if (snap) {
        recallSnapshot(snap.state, { fadersMute: true, eq: true, dynamics: true, preamp: false, sends: true, fx: true });
      }
    }
    if (song.syncDelayBpm && song.bpm > 30) engine.tapTempo(song.bpm);
    if (song.samplerBankId) {
      const updatedSampler = samplerStore.setActiveBank(song.samplerBankId);
      broadcast({ type: 'sampler_updated', sampler: updatedSampler });
    }
    // Song marker in the multitrack recording, if recording
    if (recorderStore.getStatus().recording) {
      recorderStore.addMarker(song.title, song.id);
      broadcast({ type: 'recorder_updated', status: recorderStore.getStatus(), sessions: recorderStore.listSessions() });
    }
    backing.prepare(song.id);
  }
  broadcast({ type: 'show_updated', show: setlistStore.getState() });
  stageLiveSync = { ...stageLiveSync, songId: song?.id ?? null, playing: false, elapsedSec: 0, scrollRatio: 0, updatedAt: Date.now() };
  broadcast({ type: 'stage_sync_updated', sync: stageLiveSync });
  recovery?.update();
  return song;
}

app.post('/api/show/activate', (req, res) => {
  const body = req.body as { activeSetlistId?: string | null; activeSongId?: string | null; confirm?: unknown };
  const { activeSetlistId, activeSongId } = body;
  // Show lock: one tap on the setlist mid-song would recall another mixer scene, MIDI and tempo
  const lock = showLockDecision(setlistStore.getState(), backing.getState(), body);
  if (lock.kind === 'refuse') {
    res.status(409).json({ error: 'show_locked', playingSongId: lock.playingSongId } satisfies ShowLockedResponse);
    return;
  }
  if (lock.kind === 'noop') {
    res.json({ show: setlistStore.getState(), activeSong: setlistStore.getState().songs.find((s) => s.id === activeSongId) ?? null });
    return;
  }
  if (lock.kind === 'cue') {
    // Held on purpose while a song plays: queued as the next song, nothing recalled now
    if (!cueNextSong(lock.songId, lock.setlistId)) {
      const st = backing.getState();
      res.status(409).json({ error: 'show_locked', playingSongId: st.startingSongId ?? st.songId } satisfies ShowLockedResponse);
      return;
    }
    const show = setlistStore.getState();
    res.json({
      show,
      cuedNextSongId: backing.getCuedNext()!.songId,
      activeSong: show.songs.find((s) => s.id === show.activeSongId) ?? null,
    } satisfies ShowCuedResponse);
    return;
  }
  // A free choice (nothing playing) replaces any song still cued
  backing.cueNext(null);
  const song = activateShow(activeSetlistId, activeSongId);
  res.json({ show: setlistStore.getState(), activeSong: song });
});
/**
 * Queue a song as the next one (null = cancel). `songId` null with a setlist = its first song.
 * False when there is nothing to queue.
 */
function cueNextSong(songId: string | null, setlistId: string | null): boolean {
  const show = setlistStore.getState();
  let id = songId;
  if (!id && setlistId) id = show.setlists.find((sl) => sl.id === setlistId)?.songIds[0] ?? null;
  if (!id) return false;
  return backing.cueNext(id, setlistId);
}

/** The song cued while one plays: { songId } queues it (needs a song playing), { songId: null } cancels */
app.post('/api/show/cue-next', (req, res) => {
  const body = (req.body ?? {}) as { songId?: unknown; setlistId?: unknown };
  if (body.songId === null || body.songId === undefined) {
    backing.cueNext(null);
    res.json({ ok: true, cuedNextSongId: null });
    return;
  }
  if (typeof body.songId !== 'string' || !isShowLocked(backing.getState())) {
    res.status(400).json({ error: 'not_playing' });
    return;
  }
  const ok = cueNextSong(body.songId, typeof body.setlistId === 'string' ? body.setlistId : null);
  if (!ok) {
    res.status(404).json({ error: 'song_not_found' });
    return;
  }
  res.json({ ok: true, cuedNextSongId: backing.getCuedNext()?.songId ?? null });
});

// --- Sampler ---
app.get('/api/sampler', (_req, res) => {
  res.json({ sampler: samplerStore.getSampler() });
});

app.put('/api/sampler', (req, res) => {
  const updated = samplerStore.updateSampler(req.body.sampler);
  broadcast({ type: 'sampler_updated', sampler: updated });
  res.json({ sampler: updated });
});

app.post('/api/sampler/trigger/:padId', (req, res) => {
  broadcast({ type: 'trigger_pad', padId: req.params.padId });
  res.json({ ok: true });
});


// --- Gemini AI Mixing Assistant (Optional, Local Key Only) ---
app.get('/api/ai/config', (_req, res) => {
  res.json(aiService.getPublicConfig());
});

app.post('/api/ai/config', (req, res) => {
  res.json(aiService.updateConfig(req.body));
});

app.post('/api/ai/ask', async (req, res) => {
  const { prompt, lang } = req.body as { prompt?: string; lang?: string };
  const language: Lang = lang === 'en' || lang === 'es' ? lang : 'it';
  const result = await aiService.ask(engine.getState(), prompt ?? 'Valuta tutto il mix attuale', language);
  res.json(result);
});

// --- DMX Art-Net Lighting & Custom Panels / MIDI ---
app.get('/api/lighting', (_req, res) => {
  res.json({ lighting: dmxEngine.getState() });
});

app.patch('/api/lighting', (req, res) => {
  const updated = dmxEngine.update(req.body);
  broadcast({ type: 'lighting_updated', lighting: updated });
  res.json({ lighting: updated });
});

app.get('/api/panels', (_req, res) => {
  res.json(panelMidiStore.getAll());
});

app.put('/api/panels', (req, res) => {
  const data = req.body.panels
    ? panelMidiStore.updatePanels(req.body.panels)
    : panelMidiStore.getAll();
  if (req.body.midiDevices) {
    panelMidiStore.updateMidiDevices(req.body.midiDevices);
    midi.refresh(); // devices changed: match and open their ports
  }
  broadcast({
    type: 'panels_updated',
    panels: data.panels,
    midiDevices: panelMidiStore.getAll().midiDevices,
  });
  res.json(panelMidiStore.getAll());
});

/** Crash recovery: resume point and journal write times (for checks and measurements) */
app.get('/api/recovery', (_req, res) => {
  const b = backing.getState();
  res.json({
    uncleanPreviousExit: recovery?.wasUnclean() ?? false,
    resume: b.resume ?? null,
    backing: { status: b.status, songId: b.songId, positionSec: b.positionSec },
    journal: recovery?.stats ?? null,
    pid: process.pid,
    uptimeMs: Math.round(process.uptime() * 1000),
  });
});

app.get('/api/midi/status', (_req, res) => {
  midi.refresh();
  res.json({ status: midi.getStatus() });
});

app.put('/api/midi/settings', (req, res) => {
  if (typeof req.body?.serverMidi === 'boolean') midi.setEnabled(req.body.serverMidi);
  res.json({ status: midi.getStatus() });
});

app.get('/api/health', (_req, res) => {
  res.json({
    app: 'AURA 18',
    status: 'ok',
    connection: engine.getState().connection,
    oscQueue: engine.oscPending,
    lanUrls: getLanIps().map((ip) => `http://${ip}:${PORT}`),
  });
});

app.get('/api/state', (_req, res) => {
  res.json({ state: engine.getState(), undoCount: engine.getUndoCount() });
});

app.get('/api/snapshots', (_req, res) => {
  res.json({ snapshots: snapshotStore.list() });
});

app.post('/api/snapshots', (req, res) => {
  const { name, notes } = req.body as { name?: string; notes?: string };
  const created = snapshotStore.create(name ?? '', engine.getState(), notes);
  res.status(201).json({ snapshot: created, snapshots: snapshotStore.list() });
});

app.post('/api/snapshots/:id/recall', (req, res) => {
  const snap = snapshotStore.get(req.params.id);
  if (!snap) {
    res.status(404).json({ error: tk('Snapshot non trovato') });
    return;
  }
  const scope: SnapshotScope = req.body?.scope ?? {
    fadersMute: true,
    eq: true,
    dynamics: true,
    preamp: false,
    sends: true,
    fx: true,
  };
  recallSnapshot(snap.state, scope);
  res.json({ ok: true, recalled: snap.name });
});

app.delete('/api/snapshots/:id', (req, res) => {
  const ok = snapshotStore.remove(req.params.id);
  res.json({ ok, snapshots: snapshotStore.list() });
});

// --- Profiles: save / restore the whole setup by name ---
app.get('/api/profiles', (_req, res) => {
  res.json({ profiles: profileStore.list() });
});

app.post('/api/profiles', (req, res) => {
  const { name } = req.body as { name?: string };
  const created = profileStore.create(String(name ?? ''), profileIO);
  if (!created) {
    res.status(400).json({ error: tk('Limite di 50 profili raggiunto: eliminane uno.') });
    return;
  }
  res.status(201).json({ profile: created, profiles: profileStore.list() });
});

app.post('/api/profiles/:id/overwrite', (req, res) => {
  const updated = profileStore.overwrite(req.params.id, profileIO);
  if (!updated) {
    res.status(404).json({ error: tk('Profilo non trovato') });
    return;
  }
  res.json({ profile: updated, profiles: profileStore.list() });
});

app.patch('/api/profiles/:id', (req, res) => {
  const updated = profileStore.rename(req.params.id, String((req.body as { name?: string }).name ?? ''));
  if (!updated) {
    res.status(400).json({ error: tk('Nome non valido o profilo non trovato') });
    return;
  }
  res.json({ profile: updated, profiles: profileStore.list() });
});

app.post('/api/profiles/:id/load', (req, res) => {
  const parts = (req.body as { parts?: Record<string, unknown> }).parts ?? {};
  const done = profileStore.load(
    req.params.id,
    { mixer: parts.mixer === true, monitor: parts.monitor === true, devices: parts.devices === true, lighting: parts.lighting === true },
    profileIO,
  );
  if (!done) {
    res.status(404).json({ error: tk('Profilo non trovato') });
    return;
  }
  res.json({ ok: true, loaded: done });
});

app.delete('/api/profiles/:id', (req, res) => {
  res.json({ ok: profileStore.remove(req.params.id), profiles: profileStore.list() });
});

app.get('/api/backup/export', (_req, res) => {
  res.json({
    format: 'aura18-backup-v1',
    exportedAt: new Date().toISOString(),
    state: engine.getState(),
  });
});

app.post('/api/backup/import', (req, res) => {
  const payload = req.body as { state?: ReturnType<typeof engine.getState> };
  if (!payload?.state?.channels) {
    res.status(400).json({ error: tk('File di backup AURA 18 non valido') });
    return;
  }
  engine.applyState(payload.state);
  res.json({ ok: true });
});

// --- Official Behringer X-Air .scn Scene Export & Import ---
app.get('/api/scn/export', (req, res) => {
  const name = typeof req.query.name === 'string' && req.query.name.trim() ? req.query.name.trim() : 'AURA18-Live';
  const scn = exportXr18Scn(engine.getState(), name);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^a-zA-Z0-9_-]/g, '_')}.scn"`);
  res.send(scn);
});

app.post('/api/scn/import', (req, res) => {
  const { scnText } = req.body as { scnText?: string };
  if (!scnText || typeof scnText !== 'string' || scnText.trim().length < 10) {
    res.status(400).json({ error: tk('Contenuto scena .scn vuoto o non valido') });
    return;
  }
  const imported = importXr18Scn(scnText, engine.getState());
  engine.applyState(imported);
  res.json({ ok: true });
});

// --- USB 18x18 Multitrack WAV Recorder & Virtual Soundcheck ---
app.get('/api/recorder', (_req, res) => {
  res.json({
    status: recorderStore.getStatus(),
    sessions: recorderStore.listSessions(),
    recordingsRoot: RECORDINGS_ROOT,
  });
});

app.post('/api/recorder/start', (req, res) => {
  const { name, armedUsbChannels, sampleRate } = req.body as {
    name?: string;
    armedUsbChannels?: number[];
    sampleRate?: number;
  };
  const showState = setlistStore.getState();
  const curSong = showState.songs.find((s) => s.id === showState.activeSongId);
  const armed =
    Array.isArray(armedUsbChannels) && armedUsbChannels.length > 0
      ? armedUsbChannels
      : Array.from({ length: 18 }, (_, i) => i + 1);
  const session = recorderStore.startSession(
    name ?? 'Live Concert',
    armed,
    sampleRate ?? 48000,
    engine.getState(),
    curSong?.title,
  );
  broadcast({
    type: 'recorder_updated',
    status: recorderStore.getStatus(),
    sessions: recorderStore.listSessions(),
  });
  res.json({ session, status: recorderStore.getStatus(), sessions: recorderStore.listSessions() });
});

app.post('/api/recorder/stop', (_req, res) => {
  const stopped = recorderStore.stopSession();
  broadcast({
    type: 'recorder_updated',
    status: recorderStore.getStatus(),
    sessions: recorderStore.listSessions(),
  });
  res.json({ session: stopped, status: recorderStore.getStatus(), sessions: recorderStore.listSessions() });
});

app.post('/api/recorder/marker', (req, res) => {
  const { label, songId } = req.body as { label?: string; songId?: string };
  const marker = recorderStore.addMarker(label?.trim() || 'Marker', songId);
  broadcast({
    type: 'recorder_updated',
    status: recorderStore.getStatus(),
    sessions: recorderStore.listSessions(),
  });
  res.json({ marker, sessions: recorderStore.listSessions() });
});

app.post('/api/recorder/demo', (_req, res) => {
  const session = recorderStore.generateDemoSession(engine.getState());
  broadcast({
    type: 'recorder_updated',
    status: recorderStore.getStatus(),
    sessions: recorderStore.listSessions(),
  });
  res.json({ session, sessions: recorderStore.listSessions() });
});

app.delete('/api/recorder/sessions/:id', (req, res) => {
  const ok = recorderStore.deleteSession(req.params.id);
  broadcast({
    type: 'recorder_updated',
    status: recorderStore.getStatus(),
    sessions: recorderStore.listSessions(),
  });
  res.json({ ok, sessions: recorderStore.listSessions() });
});

app.post('/api/recorder/sessions/:id/open-folder', (req, res) => {
  if (!isLocalAddress(req.socket.remoteAddress)) {
    res.status(403).json({ error: tk('Consentito solo sul PC principale') });
    return;
  }
  const sess = recorderStore.getSession(req.params.id);
  if (!sess) {
    res.status(404).json({ error: tk('Sessione non trovata') });
    return;
  }
  if (process.platform === 'win32') {
    execFile('explorer.exe', [sess.folderPath], () => {});
  }
  res.json({ ok: true, folderPath: sess.folderPath });
});

app.get('/api/recorder/audio/:sessionId/:fileName', (req, res) => {
  const full = recorderStore.getTrackFilePath(req.params.sessionId, req.params.fileName);
  if (!full) {
    res.status(404).end();
    return;
  }
  res.sendFile(full);
});

// Serve built client in production mode if present
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.use((_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  // Same-origin only (WebSockets are not covered by CORS)
  verifyClient: ({ origin, req }: { origin: string; req: http.IncomingMessage }) =>
    isSameOrigin(origin || undefined, req.headers.host),
});

/** Who is on the other end of a WebSocket */
interface WsContext {
  isLocal: boolean;
  /** Authenticated device (session cookie), if any */
  deviceId?: string;
  /** Client-side id, only trusted for the main PC (keys its own Monitor layout) */
  clientDeviceId: string;
  /** Receives mixer/show data: main PC or an approved device */
  authorized: boolean;
}

/** Whose changes these are, for "Annulla": each browser on the main PC, or each device */
const undoOwnerOf = (ctx: WsContext) => (ctx.deviceId ? `dev:${ctx.deviceId}` : `pc:${ctx.clientDeviceId}`);
const undoStatusFor = (ctx: WsContext): ServerWsMessage => ({ type: 'undo_status', ...engine.undoInfo(undoOwnerOf(ctx)) });
const wsContext = new WeakMap<WebSocket, WsContext>();

const ctxDevice = (ctx: WsContext) => (ctx.deviceId ? deviceStore.get(ctx.deviceId) : undefined);
const ctxIsAuthorized = (ctx: WsContext) => ctx.isLocal || ctxDevice(ctx)?.status === 'approved';
const ctxSeesAllDevices = (ctx: WsContext) => {
  const level = callerLevel({ isLocal: ctx.isLocal, device: ctxDevice(ctx) });
  return level === 'admin';
};

/** Serialized once for everyone; a slow client skips meters, a stuck one is disconnected */
function broadcast(msg: ServerWsMessage, exclude?: WebSocket): void {
  let payload: string | null = null;
  const lossy = LOSSY_TYPES.has(msg.type);
  for (const client of wss.clients) {
    if (client === exclude || client.readyState !== WebSocket.OPEN) continue;
    if (!wsContext.get(client)?.authorized) continue;
    payload ??= JSON.stringify(msg);
    sendBounded(client, payload, lossy);
  }
}

const heartbeatPayload = () => JSON.stringify({ type: 'heartbeat', serverTime: Date.now() } satisfies ServerWsMessage);

/** Device list: the full list (with pending requests) only to admins, otherwise just your own */
function devicesMessageFor(ctx: WsContext): ServerWsMessage {
  if (ctxSeesAllDevices(ctx)) {
    return { type: 'devices_updated', devices: deviceStore.list(), pendingCount: deviceStore.getPendingCount() };
  }
  const own = ctxDevice(ctx);
  return { type: 'devices_updated', devices: own ? [own] : [], pendingCount: 0 };
}

/** Everything a newly authorized client needs to render the app */
function sendInit(ws: WebSocket): void {
  const send = (m: ServerWsMessage) => sendBounded(ws, JSON.stringify(m), false);
  send({ type: 'full_state', state: engine.getState(), undoCount: engine.getUndoCount() });
  send({ type: 'show_updated', show: setlistStore.getState() });
  send({ type: 'sampler_updated', sampler: samplerStore.getSampler() });
  send({ type: 'lighting_updated', lighting: dmxEngine.getState() });
  send({ type: 'panels_updated', ...panelMidiStore.getAll() });
  send({ type: 'stage_sync_updated', sync: stageLiveSync });
  send({ type: 'recorder_updated', status: recorderStore.getStatus(), sessions: recorderStore.listSessions() });
  send({ type: 'monitor_config_updated', config: monitorStore.getState() });
  send({ type: 'session_changes', count: engine.sessionChangeCount });
  send({ type: 'backing_state', state: backing.getState() });
  send({ type: 'midi_status', status: midi.getStatus() });
  const ctx = wsContext.get(ws);
  if (ctx) send(undoStatusFor(ctx));
}

/**
 * Push device changes to every connection. A device that just got approved receives the app
 * data now; one that was rejected/removed is disconnected so it falls back to the pairing screen.
 */
function broadcastDevices(): void {
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    const ctx = wsContext.get(client);
    if (!ctx) continue;
    const nowAuthorized = ctxIsAuthorized(ctx);
    if (ctx.authorized && !nowAuthorized) {
      ctx.authorized = false;
      sendBounded(client, JSON.stringify(devicesMessageFor(ctx)), false);
      client.close(4001, 'Accesso revocato');
      continue;
    }
    sendBounded(client, JSON.stringify(devicesMessageFor(ctx)), false);
    if (!ctx.authorized && nowAuthorized) {
      ctx.authorized = true;
      sendInit(client);
    }
  }
}

engine.on('full_state', (state, undoCount) => {
  broadcast({ type: 'full_state', state, undoCount });
});
engine.on('param_updated', (stripId, paramPath, value, undoCount) => {
  broadcast({ type: 'param_updated', stripId, path: paramPath, value, undoCount });
});
engine.on('mute_group_updated', (index, active) => {
  broadcast({ type: 'mute_group_updated', index, active });
});
engine.on('fx_updated', (fxSlots) => {
  broadcast({ type: 'fx_updated', fxSlots });
});
engine.on('connection_updated', (connection) => {
  broadcast({ type: 'connection_updated', connection });
});
engine.on('meters', (data) => {
  dmxEngine.tick(data);
  broadcast({ type: 'meters', data });
});
engine.on('discovered', (mixers) => {
  broadcast({ type: 'discovered', mixers });
});
backing.on('state', (state) => {
  broadcast({ type: 'backing_state', state });
  recovery?.update(); // about once a second while playing, at once on play/stop/song change
  // Lyrics follow the backing track: the teleprompter/stand clock is the playback position
  const playing = state.status === 'playing';
  if (playing || stageLiveSync.playing) {
    stageLiveSync = {
      ...stageLiveSync,
      songId: state.songId ?? stageLiveSync.songId,
      playing,
      elapsedSec: state.positionSec,
      updatedAt: state.measuredAt,
    };
    broadcast({ type: 'stage_sync_updated', sync: stageLiveSync });
  }
});
engine.on('undo_changed', () => {
  for (const client of wss.clients) {
    const ctx = wsContext.get(client);
    if (ctx?.authorized) sendBounded(client, JSON.stringify(undoStatusFor(ctx)), false);
  }
});
engine.on('session_changes', (count) => {
  broadcast({ type: 'session_changes', count });
});
engine.on('monitor_solo_updated', (monitorSolo) => {
  broadcast({ type: 'monitor_solo_updated', monitorSolo });
});

wss.on('connection', (ws, req) => {
  const caller = resolveCaller(req, deviceStore);
  const urlObj = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
  const ctx: WsContext = {
    isLocal: caller.isLocal,
    deviceId: caller.device?.id,
    clientDeviceId: urlObj.searchParams.get('deviceId') ?? '',
    authorized: false,
  };
  wsContext.set(ws, ctx);
  const isLocal = ctx.isLocal;
  /** Identity used for per-device data (layouts, stage leader): proven device or main PC */
  const deviceId = ctx.deviceId ?? (isLocal ? ctx.clientDeviceId : '');

  sendBounded(ws, heartbeatPayload(), false); // the page learns the server clock at once
  sendBounded(ws, JSON.stringify(devicesMessageFor(ctx)), false);
  if (ctxIsAuthorized(ctx)) {
    ctx.authorized = true;
    sendInit(ws);
  }

  let binCounter = 0;

  ws.on('message', (raw, isBinary) => {
    if (!ctx.authorized) return;
    if (isBinary) {
      const level = callerLevel({ isLocal, device: ctxDevice(ctx) });
      if (level !== 'admin' && level !== 'engineer') return;
      const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
      const status = recorderStore.appendBinaryPcmPacket(buf);
      binCounter++;
      if (status && binCounter % 6 === 0) {
        broadcast({
          type: 'recorder_updated',
          status,
          sessions: recorderStore.listSessions(),
        });
      }
      return;
    }

    try {
      const msg = JSON.parse(raw.toString()) as ClientWsMessage;
      const dev = ctxDevice(ctx);
      if (!deviceStore.canExecute(isLocal, dev, msg, (b) => monitorStore.getBusRules(b))) {
        return;
      }
      // Every change made by this command belongs to this browser/device (for "Annulla")
      engine.undoOwner = undoOwnerOf(ctx);
      try {
      switch (msg.type) {
        case 'set_param':
          if (!engine.interceptMonitorSoloSendOn(msg.stripId, msg.path, msg.value)) {
            engine.setParam(msg.stripId, msg.path, msg.value, msg.label);
          }
          break;
        case 'monitor_solo':
          engine.setMonitorSolo(msg.busIndex, msg.stripId);
          break;
        case 'set_monitor_tap':
          engine.setMonitorTap(msg.busIndex, msg.tap);
          break;
        case 'set_monitor_bus_config':
          if (monitorStore.setBusConfig(msg.busIndex, msg.patch)) {
            broadcast({ type: 'monitor_config_updated', config: monitorStore.getState() });
          }
          break;
        case 'backing_play':
        case 'backing_stop': {
          // Stuck in a dying connection and delivered late: dropped, the device shows it
          const late = isExpired(msg.deadline);
          let ack: { ok: boolean; reason?: string } = late ? { ok: false, reason: 'late' } : { ok: true };
          if (!late) {
            // Play while a song plays: ignored unless restart (a second tablet must not restart it)
            if (msg.type === 'backing_play') ack = backing.playCommand({ songId: msg.songId, force: msg.force, restart: msg.restart });
            else backing.stop();
          }
          if (msg.cmdId) sendBounded(ws, JSON.stringify({ type: 'command_ack', cmdId: String(msg.cmdId).slice(0, 64), ...ack } satisfies ServerWsMessage), false);
          break;
        }
        case 'backing_resume':
          void backing.resume(msg.force === true);
          break;
        case 'backing_resume_dismiss':
          backing.setResumeOffer(null);
          break;
        case 'backing_cue_next':
          if (msg.songId === null) backing.cueNext(null);
          else if (typeof msg.songId === 'string' && isShowLocked(backing.getState())) cueNextSong(msg.songId, typeof msg.setlistId === 'string' ? msg.setlistId : null);
          break;
        case 'backing_rescan':
          backing.rescan();
          break;
        case 'backing_repeat_announcement':
          backing.repeatAnnouncement();
          break;
        case 'backing_settings':
          backing.setSettings({ announceNext: msg.announceNext, announceLang: msg.announceLang });
          break;
        case 'midi_settings':
          midi.setEnabled(msg.serverMidi === true);
          break;
        case 'save_monitor_template':
          if (monitorStore.saveTemplate(msg.template)) {
            broadcast({ type: 'monitor_config_updated', config: monitorStore.getState() });
          }
          break;
        case 'delete_monitor_template':
          if (monitorStore.deleteTemplate(msg.templateId)) {
            broadcast({ type: 'monitor_config_updated', config: monitorStore.getState() });
          }
          break;
        case 'assign_monitor_template': {
          const tpl = monitorStore.getTemplate(msg.templateId);
          if (monitorStore.assignTemplate(msg.busIndex, msg.templateId, msg.apply && Boolean(tpl))) {
            if (msg.apply && tpl) engine.applyMonitorTemplate(msg.busIndex, tpl);
            broadcast({ type: 'monitor_config_updated', config: monitorStore.getState() });
          }
          break;
        }
        case 'set_monitor_layout':
          // Always keyed by the connection's own deviceId: a device can only save its own layout
          if (deviceId && monitorStore.setLayout(deviceId, msg.busIndex, msg.layout)) {
            broadcast({ type: 'monitor_config_updated', config: monitorStore.getState() });
          }
          break;
        case 'set_stereo_link':
          engine.setStereoLink(msg.kind, msg.oddIndex, msg.linked);
          break;
        case 'apply_preset':
          engine.applyPreset(msg.stripId, msg.presetId);
          break;
        case 'run_auto_gain':
          engine.runAutoGain(msg.stripIds, msg.targetPeak);
          break;
        case 'apply_feedback_notch':
          engine.applyFeedbackNotch(msg.targetStripId, msg.freqHz, msg.gainDb);
          break;
        case 'set_automix':
          engine.setAutomix(msg.on);
          break;
        case 'set_auto_fx_speech':
          engine.setAutoFxSpeech(msg.on);
          break;
        case 'plan_fx':
          engine.planFx();
          break;
        case 'set_fx_param':
          engine.setFxParam(msg.slotIndex, msg.paramIndex, msg.value);
          break;
        case 'set_fx_type':
          engine.setFxType(msg.slotIndex, msg.typeId);
          break;
        case 'set_fx_insert':
          engine.setFxInsert(msg.slotIndex, msg.insert);
          break;
        case 'set_fx_insert_route':
          engine.setFxInsertRoute(msg.slotIndex, msg.side, msg.stripId);
          break;
        case 'set_usb_mode':
          engine.setUsbMode(msg.usbMode);
          break;
        case 'set_mute_group':
          engine.setMuteGroup(msg.index, msg.active);
          break;
        case 'set_rta_source':
          engine.setRtaSource(msg.stripId);
          break;
        case 'set_rta_pos':
          engine.setRtaPos(msg.pos);
          break;
        case 'set_mode':
          engine.setMode(msg.mode, msg.ip, msg.syncDirection);
          break;
        case 'sync_mixer_now':
          engine.syncMixerNow(msg.direction);
          break;
        case 'set_routing_patch':
          engine.setRoutingPatch(msg.target, msg.index, msg.src, msg.pos);
          break;
        case 'apply_routing_preset':
          engine.applyRoutingPreset(msg.preset);
          break;
        case 'discover':
          engine.discoverMixers();
          break;
        case 'undo':
          engine.undo(undoOwnerOf(ctx));
          break;
        case 'reset_all':
          engine.resetAll();
          break;
        case 'keep_changes':
          engine.keepChanges();
          break;
        case 'clear_solo':
          engine.clearSolo();
          break;
        case 'set_solo_level':
          engine.setSoloLevel(msg.level);
          break;
        case 'set_solo_config':
          engine.setSoloConfig(msg.patch);
          break;
        case 'set_link_cfg':
          engine.setLinkCfg(msg.patch);
          break;
        case 'tap_tempo':
          engine.tapTempo(msg.bpm);
          break;
        case 'copy_strip':
          engine.copyStrip(msg.fromId, msg.toId, msg.scope);
          break;
        case 'clone_bus_mix':
          engine.cloneBusMix(msg.fromBusIndex, msg.toBusIndex);
          break;
        case 'hw_snap_load':
          engine.loadHwSnapshot(msg.slot);
          break;
        case 'hw_snap_save':
          engine.saveHwSnapshot(msg.slot, msg.name);
          break;
        case 'stage_sync':
          stageLiveSync = {
            ...stageLiveSync,
            ...msg.patch,
            leaderDeviceId: deviceId || 'leader',
            updatedAt: Date.now(),
          };
          broadcast({ type: 'stage_sync_updated', sync: stageLiveSync });
          break;
        case 'stage_cue': {
          const cue: StageCueMessage = {
            id: `cue-${Date.now()}`,
            text: msg.text.slice(0, 80),
            color: msg.color ?? 'amber',
            ts: Date.now(),
            durationMs: 4200,
          };
          broadcast({ type: 'stage_cue_fired', cue });
          // "Avviso Band" also spoken in the in-ears (mixer channel 5)
          if (msg.speak) {
            const said = cue.text.toLocaleLowerCase('it-IT');
            void backing.announce(said.charAt(0).toLocaleUpperCase('it-IT') + said.slice(1));
          }
          break;
        }
      }
      } finally {
        engine.undoOwner = 'system';
      }
    } catch {
      // Ignore malformed JSON
    }
  });
});

// Dead tablets are dropped within ~10 s; live pages get the server clock every 5 s
startHeartbeat(wss, { intervalMs: HEARTBEAT_MS, heartbeat: heartbeatPayload });

// ws re-emits the HTTP server's errors: the port check below decides, never an unhandled crash
wss.on('error', () => undefined);
server.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`AURA 18 è già in esecuzione sulla porta ${PORT}: questa copia si chiude.`);
    process.exit(0);
  }
  throw e;
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLanIps();
  console.log(`\n  ✦ AURA 18 Server attivo su http://localhost:${PORT}`);
  if (ips.length) {
    console.log(`  ✦ Accesso LAN (iPad/Smartphone): ${ips.map((ip) => `http://${ip}:${PORT}`).join('  |  ')}\n`);
  }
});
