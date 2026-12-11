import type { MidiDeviceProfile, SongMidiCue } from '@aura18/shared';

/** One opened MIDI output */
export interface MidiOutPort {
  send(bytes: number[]): void;
  close(): void;
}

/**
 * The computer's MIDI outputs. The real one is @julusian/midi (RtMidi: WinMM on Windows);
 * tests use a fake.
 */
export interface MidiBackend {
  /** Output names, in the system's order (an index may change when a device is plugged in) */
  listOutputs(): string[];
  open(index: number, name: string): MidiOutPort;
}

export const MIDI_CLOCK = 0xf8;
export const MIDI_START = 0xfa;
export const MIDI_STOP = 0xfc;
export const MIDI_CONTINUE = 0xfb;
export const MIDI_SONG_POSITION = 0xf2;

/** Port of a device: first output whose name contains the device's outputName (case-insensitive) */
export function matchPort(ports: string[], outputName: string): number {
  const want = outputName.trim().toLowerCase();
  if (!want) return -1; // not configured: never guess (clock/PC to a random synth on stage)
  return ports.findIndex((p) => p.toLowerCase().includes(want));
}

/** Bank Select + Program Change (+ Helix snapshot) of one cue: the same bytes the browser sends */
export function cueMessages(dev: MidiDeviceProfile, cue: SongMidiCue): number[][] {
  const ch = Math.max(0, Math.min(15, (dev.channel | 0) - 1));
  const out: number[][] = [];
  if (cue.bankMsb !== undefined) out.push([0xb0 | ch, 0, cue.bankMsb & 0x7f]);
  if (cue.bankLsb !== undefined) out.push([0xb0 | ch, 32, cue.bankLsb & 0x7f]);
  out.push([0xc0 | ch, cue.program & 0x7f]);
  if (dev.kind === 'helix' && cue.helixSnapshot !== undefined)
    out.push([0xb0 | ch, 69, Math.max(0, Math.min(7, cue.helixSnapshot - 1))]);
  return out;
}
