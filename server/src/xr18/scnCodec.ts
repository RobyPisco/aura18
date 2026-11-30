import {
  COMP_RATIOS,
  GEQ_BANDS_31,
  dbToFader,
  eqFreqHzToNorm,
  eqFreqNormToHz,
  eqGainDbToNorm,
  eqGainNormToDb,
  eqQNormToVal,
  eqQValToNorm,
  faderToDb,
  gainDbToNorm,
  gainNormToDb,
  getFxAlgorithm,
  hpfHzToNorm,
  hpfNormToHz,
  type ChannelStripState,
  type EqBandType,
  type MixerState,
  type SendTap,
  type Xr18ColorIndex,
} from '@aura18/shared';

const EQ_TYPE_TO_SCN: Record<EqBandType, string> = {
  0: 'LCut',
  1: 'LShv',
  2: 'PEQ',
  3: 'VEQ',
  4: 'HShv',
  5: 'HCut',
};

const SCN_TO_EQ_TYPE: Record<string, EqBandType> = {
  LCUT: 0,
  LSHV: 1,
  PEQ: 2,
  VEQ: 3,
  HSHV: 4,
  HCUT: 5,
};

// Index = XR18 OSC tap value (IN, PREEQ, POSTEQ, PRE, POST, GRP)
const TAP_TO_SCN = ['IN', '<-EQ', 'EQ->', 'PRE', 'POST', 'GRP'] as const;
const SCN_TO_TAP: Record<string, SendTap> = {
  IN: 0,
  'IN/LC': 0,
  'IN+M': 0,
  '<-EQ': 1,
  PREEQ: 1,
  'EQ->': 2,
  POSTEQ: 2,
  PRE: 3,
  PREFDR: 3,
  POST: 4,
  POSTFDR: 4,
  GRP: 5,
};

function fmtDb(faderNorm: number): string {
  const db = faderToDb(faderNorm);
  if (!Number.isFinite(db) || db <= -89.5) return '-oo';
  return (db >= 0 ? '+' : '') + db.toFixed(1);
}

function parseScnDb(token: string): number {
  if (!token || token === '-oo' || token.toLowerCase() === '-inf') return 0;
  const n = parseFloat(token);
  return Number.isFinite(n) ? dbToFader(n) : 0.75;
}

function fmtSigned(val: number, digits = 1): string {
  return (val >= 0 ? '+' : '') + val.toFixed(digits);
}

function parsePanToken(token: string): number {
  const n = parseFloat(token);
  if (!Number.isFinite(n)) return 0.5;
  // X-Air .scn stores pan as -100 .. +100
  if (Math.abs(n) > 1.001 || token.includes('+') || token.includes('-')) {
    return Math.max(0, Math.min(1, (n + 100) / 200));
  }
  return Math.max(0, Math.min(1, n));
}

function tokenizeScnLine(line: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    tokens.push(m[1] !== undefined ? m[1] : m[2]);
  }
  return tokens;
}

/**
 * Export full MixerState to an authentic Behringer X-Air Edit compatible `.scn` ASCII scene file.
 */
export function exportXr18Scn(state: MixerState, sceneName = 'AURA18 Scene'): string {
  const lines: string[] = [];
  const safeTitle = sceneName.replace(/"/g, "'");
  lines.push(`#2.1# "${safeTitle}" "" %000000000 1`);

  const writeStripEq = (prefix: string, strip: ChannelStripState) => {
    if (!strip.eq) return;
    if (strip.eq.mode) {
      lines.push(`${prefix}/eq/mode ${strip.eq.mode === 'geq' ? 'GEQ' : 'PEQ'}`);
    }
    lines.push(`${prefix}/eq ${strip.eq.on ? 'ON' : 'OFF'}`);
    strip.eq.bands.forEach((b, i) => {
      const hz = eqFreqNormToHz(b.f).toFixed(1);
      const gain = fmtSigned(eqGainNormToDb(b.g), 2);
      const q = eqQNormToVal(b.q).toFixed(2);
      lines.push(`${prefix}/eq/${i + 1} ${EQ_TYPE_TO_SCN[b.type]} ${hz} ${gain} ${q}`);
    });
    if (strip.eq.geq && strip.eq.geq.length === 31) {
      // X-Air groups GEQ in 4 lines or per-band OSC; write standard 8-band chunks + individual compatibility
      for (let g = 0; g < 31; g++) {
        const bandInfo = GEQ_BANDS_31[g];
        const db = fmtSigned(eqGainNormToDb(strip.eq.geq[g]), 2);
        lines.push(`${prefix}/geq/${bandInfo.oscKey} ${db}`);
      }
    }
  };

  const writeSends = (prefix: string, strip: ChannelStripState) => {
    if (!strip.sends) return;
    strip.sends.forEach((s, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      const pan100 = fmtSigned((s.pan - 0.5) * 200, 0);
      // First field is the XR18 group-enable (grpon), not a send mute: an AURA-muted send is
      // written as level -oo, like on the mixer itself.
      const lvl = fmtDb(s.on ? s.level : 0);
      if (idx < 6) {
        lines.push(`${prefix}/mix/${num} OFF ${lvl} ${pan100} ${TAP_TO_SCN[s.tap] ?? 'PRE'}`);
      } else {
        lines.push(`${prefix}/mix/${num} OFF ${lvl} ${TAP_TO_SCN[s.tap] ?? 'POST'}`);
      }
    });
  };

  // 1. Channels 01..16
  for (const ch of state.channels) {
    const p = `/${ch.id}`;
    const pad = String(ch.index).padStart(2, '0');
    lines.push(`${p}/config "${ch.name}" ${ch.color} ${ch.index}`);
    if (ch.preamp) {
      lines.push(
        `${p}/preamp ${ch.preamp.hpfFreq.toFixed(3)} ${ch.preamp.invert ? 'ON' : 'OFF'} ${ch.preamp.hpfOn ? 'ON' : 'OFF'} ${ch.preamp.usbReturn ? 'USB' : 'ANALOG'}`,
      );
      lines.push(
        `/headamp/${pad} ${fmtSigned(gainNormToDb(ch.preamp.gain), 1)} ${ch.preamp.phantom48v ? 'ON' : 'OFF'}`,
      );
    }
    if (ch.gate) {
      lines.push(
        `${p}/gate ${ch.gate.on ? 'ON' : 'OFF'} ${ch.gate.mode} ${(-80 + ch.gate.thr * 80).toFixed(1)} ${(3 + ch.gate.range * 57).toFixed(1)} ${ch.gate.attack.toFixed(3)} ${ch.gate.hold.toFixed(3)} ${ch.gate.release.toFixed(3)}`,
      );
    }
    if (ch.dyn) {
      const ratioVal = COMP_RATIOS[ch.dyn.ratio] ?? 2.5;
      lines.push(
        `${p}/dyn ${ch.dyn.on ? 'ON' : 'OFF'} ${ch.dyn.mode === 0 ? 'COMP' : 'EXP'} ${(-60 + ch.dyn.thr * 60).toFixed(1)} ${ratioVal} ${Math.round(ch.dyn.knee * 5)} ${(ch.dyn.mgain * 24).toFixed(1)} ${ch.dyn.attack.toFixed(3)} ${ch.dyn.hold.toFixed(3)} ${ch.dyn.release.toFixed(3)} ${Math.round(ch.dyn.mix * 100)}`,
      );
    }
    writeStripEq(p, ch);
    const pan100 = fmtSigned((ch.pan - 0.5) * 200, 0);
    lines.push(`${p}/mix ${ch.on ? 'ON' : 'OFF'} ${fmtDb(ch.fader)} ON ${pan100} OFF -oo`);
    writeSends(p, ch);
    lines.push(`${p}/grp %${ch.dcaGroups.toString(2).padStart(4, '0')} %${ch.muteGroups.toString(2).padStart(4, '0')}`);
  }

  // 2. Aux & FX Returns
  const auxP = '/rtn/aux';
  lines.push(`${auxP}/config "${state.aux.name}" ${state.aux.color}`);
  writeStripEq(auxP, state.aux);
  lines.push(`${auxP}/mix ${state.aux.on ? 'ON' : 'OFF'} ${fmtDb(state.aux.fader)} ON ${fmtSigned((state.aux.pan - 0.5) * 200, 0)}`);
  writeSends(auxP, state.aux);

  for (const fxr of state.fxReturns) {
    const p = `/rtn/${fxr.index}`;
    lines.push(`${p}/config "${fxr.name}" ${fxr.color}`);
    writeStripEq(p, fxr);
    lines.push(`${p}/mix ${fxr.on ? 'ON' : 'OFF'} ${fmtDb(fxr.fader)} ON ${fmtSigned((fxr.pan - 0.5) * 200, 0)}`);
    writeSends(p, fxr);
  }

  // 3. Buses 1..6
  for (const bus of state.buses) {
    const p = `/bus/${bus.index}`;
    lines.push(`${p}/config "${bus.name}" ${bus.color}`);
    writeStripEq(p, bus);
    lines.push(`${p}/mix ${bus.on ? 'ON' : 'OFF'} ${fmtDb(bus.fader)} ${fmtSigned((bus.pan - 0.5) * 200, 0)}`);
  }

  // 4. FX Slots 1..4
  for (const slot of state.fxSlots) {
    lines.push(`/fx/${slot.index}/type ${slot.type}`);
    lines.push(`/fx/${slot.index}/insert ${slot.insert ? 'ON' : 'OFF'}`);
    lines.push(`/fx/${slot.index}/par ${slot.params.map((v) => v.toFixed(4)).join(' ')}`);
  }

  // 5. Main LR & DCAs & Mute Groups & Links
  lines.push(`/lr/config "${state.lr.name}" ${state.lr.color}`);
  writeStripEq('/lr', state.lr);
  lines.push(`/lr/mix ${state.lr.on ? 'ON' : 'OFF'} ${fmtDb(state.lr.fader)} ${fmtSigned((state.lr.pan - 0.5) * 200, 0)}`);

  for (const dca of state.dcas) {
    lines.push(`/dca/${dca.index} ${dca.on ? 'ON' : 'OFF'} ${fmtDb(dca.fader)}`);
    lines.push(`/dca/${dca.index}/config "${dca.name}" ${dca.color}`);
  }

  lines.push(`/config/mute ${state.muteGroups.map((m) => (m ? 'ON' : 'OFF')).join(' ')}`);
  const chLinks: string[] = [];
  for (let i = 0; i < 16; i += 2) {
    chLinks.push(state.channels[i]?.stereoLink ? 'ON' : 'OFF');
  }
  lines.push(`/config/chlink ${chLinks.join(' ')}`);

  return lines.join('\n') + '\n';
}

/**
 * Parse a Behringer X-Air Edit `.scn` scene file onto a cloned MixerState.
 */
export function importXr18Scn(scnText: string, baseState: MixerState): MixerState {
  const next = structuredClone(baseState);

  const findStripByScnPrefix = (prefix: string): ChannelStripState | undefined => {
    if (prefix === '/lr') return next.lr;
    if (prefix === '/rtn/aux') return next.aux;
    const chM = /^\/ch\/(\d{2})$/.exec(prefix);
    if (chM) return next.channels[Number(chM[1]) - 1];
    const fxrM = /^\/rtn\/([1-4])$/.exec(prefix);
    if (fxrM) return next.fxReturns[Number(fxrM[1]) - 1];
    const busM = /^\/bus\/([1-6])$/.exec(prefix);
    if (busM) return next.buses[Number(busM[1]) - 1];
    const dcaM = /^\/dca\/([1-4])$/.exec(prefix);
    if (dcaM) return next.dcas[Number(dcaM[1]) - 1];
    return undefined;
  };

  const rawLines = scnText.replace(/\r\n/g, '\n').split('\n');
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const tokens = tokenizeScnLine(trimmed);
    if (tokens.length < 2) continue;

    const addr = tokens[0].startsWith('/') ? tokens[0] : `/${tokens[0]}`;
    const args = tokens.slice(1);

    // Headamp
    const haM = /^\/headamp\/(\d{2})$/.exec(addr);
    if (haM) {
      const ch = next.channels[Number(haM[1]) - 1];
      if (ch?.preamp) {
        const gDb = parseFloat(args[0]);
        if (Number.isFinite(gDb)) ch.preamp.gain = gainDbToNorm(gDb);
        if (args[1]) ch.preamp.phantom48v = args[1].toUpperCase() === 'ON' || args[1] === '1';
      }
      continue;
    }

    // Mute groups & Channel links
    if (addr === '/config/mute' && args.length >= 4) {
      next.muteGroups = [0, 1, 2, 3].map((i) => args[i].toUpperCase() === 'ON' || args[i] === '1') as [
        boolean,
        boolean,
        boolean,
        boolean,
      ];
      continue;
    }
    if (addr === '/config/chlink') {
      args.slice(0, 8).forEach((tok, pairIdx) => {
        const on = tok.toUpperCase() === 'ON' || tok === '1';
        const odd = next.channels[pairIdx * 2];
        const even = next.channels[pairIdx * 2 + 1];
        if (odd && even) {
          odd.stereoLink = on;
          even.stereoLink = on;
        }
      });
      continue;
    }

    // FX Slots
    const fxM = /^\/fx\/([1-4])\/(type|insert|par)$/.exec(addr);
    if (fxM) {
      const slot = next.fxSlots[Number(fxM[1]) - 1];
      if (slot) {
        if (fxM[2] === 'type') {
          const typeId = isNaN(Number(args[0])) ? slot.type : Number(args[0]);
          const alg = getFxAlgorithm(typeId);
          slot.type = alg.id;
          slot.typeName = alg.name;
        } else if (fxM[2] === 'insert') {
          slot.insert = args[0].toUpperCase() === 'ON' || args[0] === '1';
        } else if (fxM[2] === 'par') {
          args.forEach((v, idx) => {
            const num = parseFloat(v);
            if (Number.isFinite(num) && idx < slot.params.length) {
              slot.params[idx] = Math.max(0, Math.min(1, num));
            }
          });
        }
      }
      continue;
    }

    // DCA direct line: /dca/1 ON +0.0
    const dcaDirect = /^\/dca\/([1-4])$/.exec(addr);
    if (dcaDirect) {
      const dca = next.dcas[Number(dcaDirect[1]) - 1];
      if (dca) {
        dca.on = args[0].toUpperCase() === 'ON' || args[0] === '1';
        if (args[1]) dca.fader = parseScnDb(args[1]);
      }
      continue;
    }

    // Strip sub-paths
    const stripM = /^(\/ch\/\d{2}|\/rtn\/aux|\/rtn\/[1-4]|\/bus\/[1-6]|\/dca\/[1-4]|\/lr)\/(.+)$/.exec(addr);
    if (!stripM) continue;
    const strip = findStripByScnPrefix(stripM[1]);
    if (!strip) continue;
    const sub = stripM[2];

    if (sub === 'config') {
      if (args[0] !== undefined) strip.name = args[0].slice(0, 12);
      const col = parseInt(args[1] ?? '', 10);
      if (Number.isFinite(col) && col >= 0 && col <= 15) strip.color = col as Xr18ColorIndex;
    } else if (sub === 'preamp' && strip.preamp) {
      const hpfVal = parseFloat(args[0]);
      if (Number.isFinite(hpfVal)) {
        strip.preamp.hpfFreq = hpfVal > 1.5 ? hpfHzToNorm(hpfVal) : Math.max(0, Math.min(1, hpfVal));
      }
      if (args[1]) strip.preamp.invert = args[1].toUpperCase() === 'ON';
      if (args[2]) strip.preamp.hpfOn = args[2].toUpperCase() === 'ON';
      if (args[3]) strip.preamp.usbReturn = args[3].toUpperCase() === 'USB' || args[3] === '1';
    } else if (sub === 'eq' && strip.eq) {
      strip.eq.on = args[0].toUpperCase() === 'ON' || args[0] === '1';
    } else if (sub === 'eq/mode' && strip.eq) {
      strip.eq.mode = args[0].toUpperCase() === 'GEQ' || args[0] === '1' ? 'geq' : 'peq';
    } else if (sub.startsWith('eq/') && strip.eq) {
      const bIdx = Number(sub.split('/')[1]) - 1;
      const band = strip.eq.bands[bIdx];
      if (band && args.length >= 4) {
        const t = SCN_TO_EQ_TYPE[args[0].toUpperCase()];
        if (t !== undefined) band.type = t;
        const hz = parseFloat(args[1]);
        if (Number.isFinite(hz)) band.f = hz > 1.5 ? eqFreqHzToNorm(hz) : hz;
        const gDb = parseFloat(args[2]);
        if (Number.isFinite(gDb)) band.g = eqGainDbToNorm(gDb);
        const qVal = parseFloat(args[3]);
        if (Number.isFinite(qVal)) band.q = eqQValToNorm(qVal);
      }
    } else if (sub.startsWith('geq/') && strip.eq) {
      if (!strip.eq.geq) strip.eq.geq = new Array(31).fill(0.5);
      const key = sub.slice(4);
      const gIdx = GEQ_BANDS_31.findIndex((b) => b.oscKey.toLowerCase() === key.toLowerCase());
      const db = parseFloat(args[0]);
      if (gIdx >= 0 && Number.isFinite(db)) {
        strip.eq.geq[gIdx] = Math.abs(db) <= 1.0 && !args[0].includes('.') ? db : eqGainDbToNorm(db);
      }
    } else if (sub === 'gate' && strip.gate) {
      strip.gate.on = args[0].toUpperCase() === 'ON' || args[0] === '1';
      const thrDb = parseFloat(args[2]);
      if (Number.isFinite(thrDb)) strip.gate.thr = Math.max(0, Math.min(1, (thrDb + 80) / 80));
    } else if (sub === 'dyn' && strip.dyn) {
      strip.dyn.on = args[0].toUpperCase() === 'ON' || args[0] === '1';
      const thrDb = parseFloat(args[2]);
      if (Number.isFinite(thrDb)) strip.dyn.thr = Math.max(0, Math.min(1, (thrDb + 60) / 60));
    } else if (sub === 'mix') {
      strip.on = args[0].toUpperCase() === 'ON' || args[0] === '1';
      if (args[1]) strip.fader = parseScnDb(args[1]);
      // On channels/aux/rtn, args[3] is pan; on bus/lr, args[2] is pan
      const panToken = strip.kind === 'bus' || strip.kind === 'lr' ? args[2] : args[3];
      if (panToken !== undefined) strip.pan = parsePanToken(panToken);
    } else if (sub.startsWith('mix/') && strip.sends) {
      const sIdx = Number(sub.split('/')[1]) - 1;
      const send = strip.sends[sIdx];
      if (send && args.length >= 2) {
        send.on = true; // args[0] is grpon (group enable), not a mute
        send.level = parseScnDb(args[1]);
        if (sIdx < 6 && args[2] !== undefined) {
          send.pan = parsePanToken(args[2]);
          const tap = SCN_TO_TAP[args[3]?.toUpperCase() ?? ''];
          if (tap !== undefined) send.tap = tap;
        } else if (sIdx >= 6 && args[2] !== undefined) {
          const tap = SCN_TO_TAP[args[2]?.toUpperCase() ?? ''];
          if (tap !== undefined) send.tap = tap;
        }
      }
    } else if (sub === 'grp') {
      const parseMask = (tok?: string) =>
        tok?.startsWith('%') ? parseInt(tok.slice(1), 2) || 0 : parseInt(tok ?? '0', 10) || 0;
      strip.dcaGroups = parseMask(args[0]);
      strip.muteGroups = parseMask(args[1]);
    }
  }

  return next;
}
