import React, { useEffect, useState } from 'react';
import { X, Video, Circle, Square, Bookmark, Battery, HardDrive, Plus, Bluetooth } from 'lucide-react';

import { tr } from '@aura18/shared';
export interface GoProCam {
  id: string;
  name: string;
  recording: boolean;
  recSeconds: number;
  batteryPct: number;
  sdRemainingMin: number;
  hiLights: number;
  isBle: boolean;
  /** Optional BLE GATT characteristic write function */
  sendCommand?: (bytes: Uint8Array) => Promise<void>;
}

interface GoProModalProps {
  open: boolean;
  onClose: () => void;
  cams: GoProCam[];
  setCams: React.Dispatch<React.SetStateAction<GoProCam[]>>;
  autoHiLightOnSongChange: boolean;
  setAutoHiLightOnSongChange: (v: boolean) => void;
}

export const GoProModal: React.FC<GoProModalProps> = ({
  open,
  onClose,
  cams,
  setCams,
  autoHiLightOnSongChange,
  setAutoHiLightOnSongChange,
}) => {
  const [bleError, setBleError] = useState<string | null>(null);

  // Recording elapsed seconds ticker
  useEffect(() => {
    const id = window.setInterval(() => {
      setCams((prev) =>
        prev.map((c) => (c.recording ? { ...c, recSeconds: c.recSeconds + 1 } : c)),
      );
    }, 1000);
    return () => clearInterval(id);
  }, [setCams]);

  if (!open) return null;

  const pairBleGoPro = async () => {
    setBleError(null);
    const nav = navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: unknown) => Promise<{
          id: string;
          name?: string;
          gatt?: {
            connect: () => Promise<{
              getPrimaryService: (uuid: number) => Promise<{
                getCharacteristic: (uuid: string) => Promise<{
                  writeValue: (val: Uint8Array) => Promise<void>;
                }>;
              }>;
            }>;
          };
        }>;
      };
    };

    if (!nav.bluetooth) {
      setBleError(tr("Web Bluetooth non supportato su questo browser (usa Chrome/Edge). Puoi aggiungere una GoPro Demo per testare."));
      return;
    }

    try {
      // Official GoPro BLE Control Service 0xFEA6, Command Characteristic b5f90072-aa8d-11e3-9046-0002a5d5c51b
      const device = await nav.bluetooth.requestDevice({
        filters: [{ services: [0xfea6] }],
        optionalServices: [0xfea6],
      });
      const server = await device.gatt!.connect();
      const service = await server.getPrimaryService(0xfea6);
      const cmdChar = await service.getCharacteristic('b5f90072-aa8d-11e3-9046-0002a5d5c51b');

      const cam: GoProCam = {
        id: device.id,
        name: device.name || tr("GoPro {v0}", { v0: cams.length + 1 }),
        recording: false,
        recSeconds: 0,
        batteryPct: 88,
        sdRemainingMin: 124,
        hiLights: 0,
        isBle: true,
        sendCommand: async (bytes) => {
          await cmdChar.writeValue(bytes);
        },
      };
      setCams((prev) => [...prev, cam]);
    } catch (err) {
      setBleError(err instanceof Error ? err.message : tr("Connessione BLE annullata"));
    }
  };

  const addDemoGoPro = () => {
    const names = ['GoPro Batteria', 'GoPro Fronte Palco', 'GoPro Tastiere'];
    const name = names[cams.length % names.length];
    setCams((prev) => [
      ...prev,
      {
        id: `demo-gp-${Date.now()}`,
        name,
        recording: false,
        recSeconds: 0,
        batteryPct: 75 + (prev.length * 9) % 24,
        sdRemainingMin: 95 + prev.length * 20,
        hiLights: 0,
        isBle: false,
      },
    ]);
  };

  const setRecordingAll = async (rec: boolean) => {
    for (const c of cams) {
      if (c.sendCommand) {
        // GoPro BLE Shutter command: [0x03, 0x01, 0x01, 0x01/0x00]
        await c.sendCommand(new Uint8Array([0x03, 0x01, 0x01, rec ? 0x01 : 0x00])).catch(() => {});
      }
    }
    setCams((prev) => prev.map((c) => ({ ...c, recording: rec })));
  };

  const sendHiLightAll = async () => {
    for (const c of cams) {
      if (c.recording && c.sendCommand) {
        // GoPro BLE HiLight tag command: [0x01, 0x18]
        await c.sendCommand(new Uint8Array([0x01, 0x18])).catch(() => {});
      }
    }
    setCams((prev) =>
      prev.map((c) => (c.recording ? { ...c, hiLights: c.hiLights + 1 } : c)),
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-[#111622] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Video className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white">{tr("Controllo Multi-GoPro Bluetooth (BLE)")}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={pairBleGoPro}
                className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Bluetooth className="w-4 h-4" /> {tr("Collega GoPro BLE")}
              </button>
              <button
                type="button"
                onClick={addDemoGoPro}
                className="px-3 py-2 rounded-xl bg-[#161e30] hover:bg-[#1f2942] border border-white/10 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> {tr("+ Camera Demo")}
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoHiLightOnSongChange}
                onChange={(e) => setAutoHiLightOnSongChange(e.target.checked)}
                className="accent-cyan-400"
              />
              {tr("HiLight automatico a ogni cambio brano")}
            </label>
          </div>

          {bleError && (
            <div className="px-3 py-2 rounded-lg bg-amber-950/60 border border-amber-500/40 text-amber-200 text-xs">
              {bleError}
            </div>
          )}

          {cams.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 bg-[#090d16] p-3 rounded-xl border border-white/10">
              <button
                type="button"
                onClick={() => setRecordingAll(true)}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Circle className="w-3.5 h-3.5 fill-current" /> {tr("Registra Tutte")}
              </button>
              <button
                type="button"
                onClick={() => setRecordingAll(false)}
                className="px-3.5 py-2 rounded-xl bg-[#161e30] text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" /> {tr("Ferma Tutte")}
              </button>
              <button
                type="button"
                onClick={sendHiLightAll}
                className="px-3.5 py-2 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Bookmark className="w-3.5 h-3.5" /> {tr("Inserisci HiLight Ora")}
              </button>
            </div>
          )}

          {cams.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 bg-[#080b12] rounded-xl border border-white/[0.06]">
              {tr("Nessuna GoPro collegata. Clicca \"Collega GoPro BLE\" o \"+ Camera Demo\".")}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {cams.map((cam) => {
                const mm = Math.floor(cam.recSeconds / 60);
                const ss = cam.recSeconds % 60;
                return (
                  <div
                    key={cam.id}
                    className={`p-3.5 rounded-xl border flex flex-col gap-2.5 ${
                      cam.recording
                        ? 'bg-red-950/30 border-red-500/50'
                        : 'bg-[#0b0f18] border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-white flex items-center gap-2">
                        {cam.recording && <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping" />}
                        {cam.name}
                      </span>
                      <span className="font-mono-num text-xs text-red-300 font-bold">
                        {String(mm).padStart(2, '0')}:{String(ss).padStart(2, '0')}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span className="flex items-center gap-1">
                        <Battery className="w-3.5 h-3.5 text-emerald-400" /> {cam.batteryPct}%
                      </span>
                      <span className="flex items-center gap-1">
                        <HardDrive className="w-3.5 h-3.5 text-cyan-400" /> {cam.sdRemainingMin} min
                      </span>
                      <span className="text-amber-300 font-mono-num">★ {cam.hiLights} {tr("HiLight")}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
