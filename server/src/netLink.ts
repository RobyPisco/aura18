import os from 'node:os';
import type { MixerLinkType } from '@aura18/shared';

const ipToInt = (ip: string): number | null => {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
};

// Classify a network card by its OS name (Windows "Ethernet"/"WiFi", Linux eth0/wlan0/enp3s0, ...)
export function classifyInterfaceName(name: string): MixerLinkType {
  const n = name.toLowerCase();
  if (/wi-?fi|wlan|wireless|wlp|airport/.test(n)) return 'wifi';
  if (/ethernet|^eth\d|^en[ops]\d|^enx|lan\b|thunderbolt/.test(n)) return 'ethernet';
  return 'unknown';
}

type Nics = ReturnType<typeof os.networkInterfaces>;

/**
 * Find which local IPv4 network card is in the same subnet as the mixer and
 * report whether the PC reaches it via cable or Wi-Fi.
 */
export function detectLinkToIp(
  mixerIp: string,
  nics: Nics = os.networkInterfaces(),
): { linkType: MixerLinkType; linkInterface?: string } {
  const target = ipToInt(mixerIp);
  if (target === null) return { linkType: 'unknown' };
  for (const [name, list] of Object.entries(nics)) {
    for (const net of list ?? []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      const addr = ipToInt(net.address);
      const mask = ipToInt(net.netmask);
      if (addr === null || mask === null || mask === 0) continue;
      if ((addr & mask) >>> 0 === (target & mask) >>> 0) {
        return { linkType: classifyInterfaceName(name), linkInterface: name };
      }
    }
  }
  return { linkType: 'unknown' };
}
