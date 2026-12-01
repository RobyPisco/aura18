import React, { useEffect, useState } from 'react';
import { X, Users, Check, Ban, Trash2, QrCode, Lock, Smartphone } from 'lucide-react';
import type { AuthConfig, BandDevice, DeviceRole, MixerState } from '@aura18/shared';
import { deviceBuses } from '@aura18/shared';

import { tr } from '@aura18/shared';
interface BandDevicesModalProps {
  open: boolean;
  onClose: () => void;
  state: MixerState;
}

export const BandDevicesModal: React.FC<BandDevicesModalProps> = ({ open, onClose, state }) => {
  const [devices, setDevices] = useState<BandDevice[]>([]);
  const [auth, setAuth] = useState<AuthConfig>({ pin: '1818', requirePin: true });
  const [pinDraft, setPinDraft] = useState('1818');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [primaryUrl, setPrimaryUrl] = useState('');
  const [expandedChDevId, setExpandedChDevId] = useState<string | null>(null);

  const monitorSources = [...state.channels, state.aux, ...state.fxReturns];

  const load = async () => {
    try {
      const r = await fetch('/api/devices');
      const d = await r.json();
      setDevices(d.devices ?? []);
      if (d.auth) {
        setAuth(d.auth);
        setPinDraft(d.auth.pin);
      }
      setQrDataUrl(d.qrDataUrl ?? '');
      setPrimaryUrl(d.primaryUrl ?? '');
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (open) load();
  }, [open]);

  if (!open) return null;

  const updateDevice = async (
    id: string,
    patch: Partial<Pick<BandDevice, 'status' | 'role' | 'assignedBus' | 'assignedBuses' | 'allowedChannels' | 'canControlBacking'>>,
  ) => {
    const r = await fetch(`/api/devices/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const d = await r.json();
    if (d.devices) setDevices(d.devices);
  };

  const removeDevice = async (id: string) => {
    const r = await fetch(`/api/devices/${id}`, { method: 'DELETE' });
    const d = await r.json();
    if (d.devices) setDevices(d.devices);
  };

  const saveAuth = async (patch: Partial<AuthConfig>) => {
    const r = await fetch('/api/devices/auth-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const d = await r.json();
    if (d.auth) {
      setAuth(d.auth);
      setPinDraft(d.auth.pin);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl rounded-2xl bg-[#111622] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white">{tr("Band, QR Code & Permessi Dispositivi")}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-5 gap-5">
          {/* Left: QR Code & PIN Settings */}
          <div className="md:col-span-2 flex flex-col items-center gap-3 bg-[#090d16] p-4 rounded-2xl border border-white/10">
            <div className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
              <QrCode className="w-4 h-4" />
              {tr("Scansiona con lo Smartphone")}
            </div>
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={tr("QR Code AURA 18")}
                className="w-44 h-44 rounded-xl border border-cyan-400/30"
              />
            ) : (
              <div className="w-44 h-44 rounded-xl bg-[#070a10] flex items-center justify-center text-xs text-slate-500">
                {tr("QR non disponibile")}
              </div>
            )}
            <code className="text-[11px] font-mono-num text-cyan-300 bg-cyan-950/50 px-2.5 py-1 rounded border border-cyan-500/30 break-all text-center">
              {primaryUrl}
            </code>

            {/* PIN Control */}
            <div className="w-full pt-3 border-t border-white/10 flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-semibold flex items-center gap-1">
                  <Lock className="w-3.5 h-3.5 text-cyan-400" />
                  {tr("Richiedi PIN")}
                </span>
                <button
                  type="button"
                  onClick={() => saveAuth({ requirePin: !auth.requirePin })}
                  className={`px-2.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                    auth.requirePin ? 'bg-emerald-500/25 text-emerald-300' : 'bg-white/10 text-slate-400'
                  }`}
                >
                  {auth.requirePin ? 'ON' : 'OFF'}
                </button>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={pinDraft}
                  onChange={(e) => setPinDraft(e.target.value)}
                  className="flex-1 h-8 px-2.5 rounded-lg bg-[#060910] border border-white/15 font-mono-num text-xs text-white text-center tracking-widest"
                />
                <button
                  type="button"
                  onClick={() => saveAuth({ pin: pinDraft })}
                  className="px-3 h-8 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
                >
                  {tr("Salva PIN")}
                </button>
              </div>
            </div>
          </div>

          {/* Right: Connected & Pending Devices */}
          <div className="md:col-span-3 flex flex-col gap-3">
            <div className="text-xs font-bold text-slate-300 flex items-center justify-between">
              <span>{tr("Dispositivi della Band (")}{devices.length})</span>
              <span className="text-[10px] text-slate-500">{tr("I diritti valgono in tempo reale")}</span>
            </div>

            {devices.length === 0 ? (
              <div className="flex-1 min-h-[200px] rounded-2xl bg-[#080b12] border border-white/[0.06] flex flex-col items-center justify-center text-center p-6 gap-2 text-slate-500">
                <Smartphone className="w-7 h-7 opacity-40" />
                <div className="text-xs">
                  {tr("Nessuno smartphone o iPad collegato ancora.")}
                  <br />
                  {tr("Fai scansionare il QR Code qui a sinistra a un musicista!")}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {devices.map((dev) => (
                  <div
                    key={dev.id}
                    className={`p-3 rounded-xl border flex flex-col gap-2.5 ${
                      dev.status === 'pending'
                        ? 'bg-amber-950/30 border-amber-400/50'
                        : dev.status === 'approved'
                          ? 'bg-[#0b0f18] border-white/10'
                          : 'bg-red-950/20 border-red-500/30 opacity-70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-white flex items-center gap-2">
                          {dev.name}
                          <span
                            className={`text-[9px] uppercase px-1.5 py-0.5 rounded font-bold ${
                              dev.status === 'pending'
                                ? 'bg-amber-400 text-slate-950'
                                : dev.status === 'approved'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-red-500/20 text-red-300'
                            }`}
                          >
                            {dev.status === 'pending'
                              ? tr("In Attesa")
                              : dev.status === 'approved'
                                ? tr("Autorizzato")
                                : tr("Rifiutato")}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono-num text-slate-500 mt-0.5">
                          {dev.ip ?? 'Wi-Fi'} · ID {dev.id.slice(0, 8)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {dev.status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => updateDevice(dev.id, { status: 'approved' })}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            {tr("Autorizza")}
                          </button>
                        )}
                        {dev.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => updateDevice(dev.id, { status: 'rejected' })}
                            className="px-2 py-1 rounded-lg bg-red-950/60 hover:bg-red-900 border border-red-500/40 text-red-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeDevice(dev.id)}
                          className="p-1.5 rounded-lg bg-[#141a27] text-slate-400 hover:text-red-400 border border-white/10 cursor-pointer"
                          title={tr("Rimuovi dispositivo")}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Role & Assigned Bus selectors */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
                      <select
                        value={dev.role}
                        onChange={(e) =>
                          updateDevice(dev.id, { role: e.target.value as DeviceRole })
                        }
                        className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-slate-200"
                      >
                        <option value="monitor_bus">{tr("Musicista: mix scelti")}</option>
                        <option value="monitor_all">{tr("Musicista: tutti i mix")}</option>
                        <option value="engineer">{tr("Fonico (Tutto il Mixer)")}</option>
                        <option value="admin">{tr("Admin (Mixer + Dispositivi)")}</option>
                      </select>

                      {dev.role === 'monitor_bus' && (
                        <div className="flex flex-wrap items-center gap-1" role="group" aria-label={tr("Mix di {name}", { name: dev.name })}>
                          {state.buses.map((b, idx) => {
                            const mine = deviceBuses(dev) ?? [];
                            const on = mine.includes(idx);
                            return (
                              <button
                                key={b.id}
                                type="button"
                                aria-pressed={on}
                                title={on && mine.length === 1 ? tr("Almeno un mix deve restare assegnato") : undefined}
                                onClick={() => {
                                  const next = on ? mine.filter((x) => x !== idx) : [...mine, idx];
                                  if (next.length) updateDevice(dev.id, { assignedBuses: next });
                                }}
                                className={`h-8 px-2 rounded-lg text-xs font-semibold border cursor-pointer ${
                                  on
                                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                                    : 'bg-[#070a10] border-white/10 text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                {b.name?.trim() || tr("Bus {v0}", { v0: idx + 1 })}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {(dev.role === 'monitor_bus' || dev.role === 'monitor_all') && (
                        <label className="h-8 px-2.5 rounded-lg bg-[#141b2a] border border-white/10 text-[11px] font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer" title={tr("Per esempio il telefono del cantante")}>
                          <input
                            type="checkbox"
                            checked={dev.canControlBacking === true}
                            onChange={(e) => updateDevice(dev.id, { canControlBacking: e.target.checked })}
                            className="w-4 h-4 accent-emerald-400"
                          />
                          {tr("Può avviare le basi")}
                        </label>
                      )}
                      {(dev.role === 'monitor_bus' || dev.role === 'monitor_all') && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedChDevId((cur) => (cur === dev.id ? null : dev.id))
                          }
                          className="h-8 px-2.5 rounded-lg bg-[#141b2a] hover:bg-[#1e283e] border border-white/10 text-[11px] font-semibold text-cyan-300 cursor-pointer"
                        >
                          {tr("Canali:")}{' '}
                          {dev.allowedChannels?.length
                            ? `${dev.allowedChannels.length} scelti`
                            : tr("Tutti")}
                        </button>
                      )}
                    </div>

                    {/* Per-musician allowed channels picker */}
                    {expandedChDevId === dev.id &&
                      (dev.role === 'monitor_bus' || dev.role === 'monitor_all') && (
                        <div className="pt-2 border-t border-white/[0.06] flex flex-col gap-2">
                          <div className="flex items-center justify-between text-[10px] text-slate-400">
                            <span>{tr("Scegli quali canali vede questo musicista sul telefono:")}</span>
                            <button
                              type="button"
                              onClick={() => updateDevice(dev.id, { allowedChannels: [] })}
                              className="text-cyan-400 hover:underline cursor-pointer"
                            >
                              {tr("Mostra tutti")}
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {monitorSources.map((src) => {
                              const list = dev.allowedChannels ?? [];
                              const selected = list.length === 0 || list.includes(src.id);
                              return (
                                <button
                                  key={src.id}
                                  type="button"
                                  onClick={() => {
                                    const base =
                                      list.length === 0
                                        ? monitorSources.map((s) => s.id)
                                        : list;
                                    const next = base.includes(src.id)
                                      ? base.filter((x) => x !== src.id)
                                      : [...base, src.id];
                                    updateDevice(dev.id, {
                                      allowedChannels:
                                        next.length === monitorSources.length ? [] : next,
                                    });
                                  }}
                                  className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                                    selected
                                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                                      : 'bg-[#080b12] text-slate-500 border-white/[0.06]'
                                  }`}
                                >
                                  {src.name}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
