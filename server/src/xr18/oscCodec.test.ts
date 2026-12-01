import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeOsc, encodeOsc, parseXr18DynBlob, parseXr18MeterBlob } from './oscCodec.js';
import { createDefaultMixerState } from './defaultState.js';
import { exportXr18Scn, importXr18Scn } from './scnCodec.js';
import { buildWavHeader } from '../recorderStore.js';
import {
  XR18_FX_CATALOG,
  convertUltimateGuitarToChordPro,
  dbToFader,
  faderToDb,
  eqFreqHzToNorm,
  eqFreqNormToHz,
} from '@aura18/shared';

test('OSC encode & decode roundtrip for XR18 fader message', () => {
  const buf = encodeOsc('/ch/01/mix/fader', [{ type: 'f', value: 0.75 }]);
  const msg = decodeOsc(buf);
  assert.ok(msg);
  assert.equal(msg.address, '/ch/01/mix/fader');
  assert.equal(msg.args.length, 1);
  assert.equal(msg.args[0].type, 'f');
  assert.ok(Math.abs((msg.args[0].value as number) - 0.75) < 1e-5);
});

test('OSC encode & decode roundtrip for string & int args', () => {
  const buf = encodeOsc('/ch/12/config/name', [{ type: 's', value: 'Lead Vox' }]);
  const msg = decodeOsc(buf);
  assert.ok(msg);
  assert.equal(msg.address, '/ch/12/config/name');
  assert.equal(msg.args[0].value, 'Lead Vox');
});

test('XR18 meter blob parser converts int16 fixed-point dB to 0..1', () => {
  const blob = Buffer.alloc(4 + 3 * 2);
  blob.writeInt32LE(3, 0);
  blob.writeInt16LE(0, 4); // 0 dBFS -> 1.0
  blob.writeInt16LE(-30 * 256, 6); // -30 dBFS -> 0.5
  blob.writeInt16LE(-60 * 256, 8); // -60 dBFS -> 0.0
  const parsed = parseXr18MeterBlob(blob);
  assert.equal(parsed.length, 3);
  assert.ok(Math.abs(parsed[0] - 1.0) < 1e-4);
  assert.ok(Math.abs(parsed[1] - 0.5) < 1e-4);
  assert.ok(Math.abs(parsed[2] - 0.0) < 1e-4);
});

test('XR18 fader taper and EQ frequency math', () => {
  assert.ok(Math.abs(faderToDb(0.75) - 0) < 1e-6);
  assert.ok(Math.abs(dbToFader(0) - 0.75) < 1e-6);
  assert.ok(Math.abs(eqFreqNormToHz(eqFreqHzToNorm(1000)) - 1000) < 0.5);
});

test('Behringer X-Air .scn export & import preserves names, faders, sends and GEQ', () => {
  const orig = createDefaultMixerState();
  orig.channels[0].name = 'Cassa Top';
  orig.channels[0].fader = dbToFader(-3.5);
  orig.channels[0].sends![0].level = dbToFader(-6.0);
  orig.buses[0].eq!.mode = 'geq';
  orig.buses[0].eq!.geq![17] = 0.3; // -6 dB at 1kHz

  const scn = exportXr18Scn(orig, 'Tour Test');
  assert.ok(scn.startsWith('#2.1# "Tour Test"'));

  const fresh = createDefaultMixerState();
  const restored = importXr18Scn(scn, fresh);
  assert.equal(restored.channels[0].name, 'Cassa Top');
  assert.ok(Math.abs(faderToDb(restored.channels[0].fader) - -3.5) < 0.2);
  assert.ok(Math.abs(faderToDb(restored.channels[0].sends![0].level) - -6.0) < 0.2);
  assert.equal(restored.buses[0].eq!.mode, 'geq');
  assert.ok(Math.abs(restored.buses[0].eq!.geq![17] - 0.3) < 0.02);
});

test('Ultimate Guitar chords-over-lyrics converter produces valid ChordPro', () => {
  const ug = [
    '[Verse 1]',
    'Am           F          C        G',
    'Una canzone di prova scritta per i test di AURA',
    'Dm      G7',
  ].join('\n');
  const cho = convertUltimateGuitarToChordPro(ug);
  assert.ok(cho.includes('{Verse 1}'));
  assert.ok(cho.includes('[Am]Una canzone'));
  assert.ok(cho.includes('[F]'));
  assert.ok(cho.includes('[Dm]  [G7]'));
});

test('RIFF WAVE 44-byte header encodes valid 48kHz 16-bit mono metadata', () => {
  const hdr = buildWavHeader(96000, 48000, 1);
  assert.equal(hdr.length, 44);
  assert.equal(hdr.toString('ascii', 0, 4), 'RIFF');
  assert.equal(hdr.readUInt32LE(4), 36 + 96000);
  assert.equal(hdr.toString('ascii', 8, 12), 'WAVE');
  assert.equal(hdr.readUInt32LE(24), 48000);
  assert.equal(hdr.readUInt16LE(34), 16);
  assert.equal(hdr.readUInt32LE(40), 96000);
});

test('Complete XR18 FX catalog covers all 0..60 DSP algorithms and /meters/6 GR parser maps dB reduction', () => {
  assert.equal(XR18_FX_CATALOG.length, 61);
  assert.equal(XR18_FX_CATALOG[0].code, 'HALL');
  assert.equal(XR18_FX_CATALOG[39].code, 'CMB');
  assert.equal(XR18_FX_CATALOG[46].code, 'ULC');

  const dynBlob = Buffer.alloc(4 + 39 * 2, 0);
  dynBlob.writeInt32LE(39, 0);
  dynBlob.writeInt16LE(-20 * 256, 4 + 0 * 2); // Ch 1 Gate: -20 dB -> gateOpen = 0.5
  dynBlob.writeInt16LE(-12 * 256, 4 + 16 * 2); // Ch 1 Comp: -12 dB -> gr = 0.5
  const parsed = parseXr18DynBlob(dynBlob);
  assert.ok(Math.abs(parsed.gateOpen[0] - 0.5) < 1e-4);
  assert.equal(parsed.gr[1], 0); // 0 dB = 0 GR!
  assert.ok(Math.abs(parsed.gr[0] - 0.5) < 1e-4);
});
