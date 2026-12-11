import type { MidiBackend, MidiOutPort } from './port.js';

interface NativeOutput {
  getPortCount(): number;
  getPortName(i: number): string;
  openPort(i: number): void;
  closePort(): void;
  sendMessage(m: number[]): void;
}
type OutputCtor = new () => NativeOutput;

/**
 * MIDI outputs of this computer through @julusian/midi (prebuilt for Windows, macOS, Linux).
 * Loaded only here and only when needed: if the native part is missing or the system has no
 * MIDI (e.g. a Linux box without ALSA), the answer is null and the browsers keep sending MIDI.
 */
export async function createNativeMidiBackend(): Promise<{ backend: MidiBackend | null; error: string | null }> {
  let Output: OutputCtor;
  try {
    const mod = (await import('@julusian/midi')) as unknown as { Output?: OutputCtor; default?: { Output?: OutputCtor } };
    const ctor = mod.Output ?? mod.default?.Output;
    if (!ctor) throw new Error('@julusian/midi: Output missing');
    Output = ctor;
  } catch (e) {
    return { backend: null, error: (e as Error).message };
  }
  let lister: NativeOutput;
  try {
    lister = new Output(); // throws when the system has no MIDI at all
  } catch (e) {
    return { backend: null, error: (e as Error).message };
  }
  const backend: MidiBackend = {
    listOutputs() {
      const n = lister.getPortCount();
      const names: string[] = [];
      for (let i = 0; i < n; i++) names.push(lister.getPortName(i));
      return names;
    },
    open(index: number, name: string): MidiOutPort {
      const out = new Output();
      // The index may have moved since the list was read: check the name
      if (out.getPortName(index) !== name) {
        const i = Array.from({ length: out.getPortCount() }, (_, k) => out.getPortName(k)).indexOf(name);
        if (i < 0) throw new Error(`MIDI port not found: ${name}`);
        index = i;
      }
      out.openPort(index);
      return {
        send: (bytes) => out.sendMessage(bytes),
        close: () => {
          try {
            out.closePort();
          } catch {
            // already closed / device unplugged
          }
        },
      };
    },
  };
  return { backend, error: null };
}
