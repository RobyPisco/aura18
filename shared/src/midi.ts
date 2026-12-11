import type { MidiServerStatus } from './types.js';

/**
 * The PC (server) sends this device's song cues itself: the browser must NOT send them via
 * WebMIDI, or the device would get every Program Change twice. When the PC cannot reach the
 * device (no matching output, or "MIDI dal PC" off), the browser stays the fallback.
 */
export function pcSendsMidiFor(status: MidiServerStatus | null | undefined, deviceId: string): boolean {
  return !!status?.active && !!status.devices[deviceId];
}
