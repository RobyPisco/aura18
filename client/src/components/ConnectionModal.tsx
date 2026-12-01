import { MixerLinkIcon, mixerLinkLabel } from './MixerLinkIcon';
import React, { useEffect, useState } from 'react';
import {
  X,
  Wifi,
  Sparkles,
  Search,
  Radio,
  Smartphone,
  DownloadCloud,
  UploadCloud,
  ShieldCheck,
} from 'lucide-react';
import type { ConnectionStatus } from '@aura18/shared';
import type { DiscoveredMixer } from '../hooks/useMixerStore';

import { tr } from '@aura18/shared';
interface ConnectionModalProps {
  open: boolean;
  onClose: () => void;
  connection: ConnectionStatus;
  discovered: DiscoveredMixer[];
  onSetMode: (mode: 'demo' | 'live', ip?: string, syncDirection?: 'pull' | 'push') => void;
  onSyncNow: (direction: 'pull' | 'push') => void;
  onDiscover: () => void;
}

export const ConnectionModal: React.FC<ConnectionModalProps> = ({
  open,
  onClose,
  connection,
  discovered,
  onSetMode,
  onSyncNow,
  onDiscover,
}) => {
  const [ipInput, setIpInput] = useState(connection.mixerIp ?? '192.168.1.1');
  const [syncDir, setSyncDir] = useState<'pull' | 'push'>('pull');
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStatusNote(null);
    onDiscover();
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setLanUrls(d.lanUrls ?? []))
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    if (discovered.length > 0 && (ipInput === '192.168.1.1' || !ipInput.trim())) {
      setIpInput(discovered[0].ip);
    }
  }, [discovered]);

  // Esc closes the window (it also opens by itself at startup)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const connectWithSafeSync = (targetIp: string) => {
    if (
      syncDir === 'push' &&
      !window.confirm(
        tr("Confermi di voler INVIARE la scena attuale di AURA 18 dentro il mixer XR18 ({targetIp}), sovrascrivendo il mix presente sul mixer?", { targetIp }),
      )
    ) {
      return;
    }
    onSetMode('live', targetIp, syncDir);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-2xl bg-[#111622] border border-white/15 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Radio className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white">{tr("Connessione & Safe Sync Behringer XR18")}</h2>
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
          {statusNote && (
            <div className="px-3.5 py-2 rounded-xl bg-emerald-950/70 border border-emerald-400/50 text-emerald-200 text-xs font-bold">
              {statusNote}
            </div>
          )}

          {/* Mode Switch Cards */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                onSetMode('demo');
                onClose();
              }}
              className={`p-3.5 rounded-xl text-left border transition-all cursor-pointer ${
                connection.mode === 'demo'
                  ? 'bg-cyan-500/15 border-cyan-400/60 shadow-[0_0_20px_rgba(6,182,212,0.15)]'
                  : 'bg-[#0b0f18] border-white/10 hover:border-white/25'
              }`}
            >
              <div className="flex items-center gap-2 text-cyan-300 font-semibold text-sm">
                <Sparkles className="w-4 h-4" />
                {tr("Simulatore XR18")}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                {tr("Modalità demo offline con band virtuale, compressori e RTA 100 bande.")}
              </p>
            </button>

            <div
              className={`p-3.5 rounded-xl text-left border ${
                connection.mode === 'live'
                  ? 'bg-emerald-500/15 border-emerald-400/60'
                  : 'bg-[#0b0f18] border-white/10'
              }`}
            >
              <div className="flex items-center justify-between text-emerald-300 font-semibold text-sm">
                <span className="flex items-center gap-2">
                  <MixerLinkIcon
                    linkType={connection.mode === 'live' ? connection.linkType : undefined}
                    className="w-4 h-4"
                  />
                  {tr("XR18 Reale (OSC)")}
                </span>
                {connection.mode === 'live' && connection.pingMs !== undefined && (
                  <span className="text-[10px] font-mono-num bg-emerald-500/20 px-1.5 py-0.5 rounded">
                    {connection.pingMs} ms
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                {connection.mode === 'live' && connection.firmware
                  ? tr("{mixerName} · FW {firmware} · Loss {v2}% · via {v3}", { mixerName: connection.mixerName, firmware: connection.firmware, v2: connection.packetLossPct ?? 0, v3: mixerLinkLabel(connection.linkType, connection.linkInterface) })
                  : tr("Connessione diretta UDP porta 10024 via Ethernet o Wi-Fi.")}
              </p>
            </div>
          </div>

          {/* Mixing Station Safe Sync Direction Selector */}
          <div className="p-3.5 rounded-xl bg-[#090d16] border border-white/10 flex flex-col gap-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              {tr("Direzione Sincronizzazione Iniziale (Safe Sync):")}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSyncDir('pull')}
                className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                  syncDir === 'pull'
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-100'
                    : 'bg-[#0e1422] border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                <div className="text-xs font-extrabold flex items-center gap-1.5">
                  <DownloadCloud className="w-4 h-4 text-emerald-400" />
                  {tr("Mixer → PC (Consigliato)")}
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  {tr("Legge i parametri già presenti dentro l'XR18 senza alterare il suono.")}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSyncDir('push')}
                className={`p-2.5 rounded-xl border text-left cursor-pointer transition-all ${
                  syncDir === 'push'
                    ? 'bg-amber-500/20 border-amber-400 text-amber-100'
                    : 'bg-[#0e1422] border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                <div className="text-xs font-extrabold flex items-center gap-1.5">
                  <UploadCloud className="w-4 h-4 text-amber-400" />
                  {tr("PC → Mixer (Invia Scena)")}
                </div>
                <div className="text-[10px] opacity-80 mt-0.5">
                  {tr("Carica dentro l'XR18 la scena che hai preparato offline su questo PC.")}
                </div>
              </button>
            </div>

            {connection.mode === 'live' && (
              <div className="flex items-center justify-end gap-2 pt-1 border-t border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => {
                    onSyncNow('pull');
                    setStatusNote(tr("Richiesta lettura completa parametri dall’XR18 avviata!"));
                  }}
                  className="px-3 py-1 rounded-lg bg-[#141d2f] hover:bg-[#1b2740] border border-white/10 text-[11px] font-bold text-emerald-300 cursor-pointer"
                >
                  {tr("Forza Lettura Mixer → PC")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(tr("Inviare tutti i parametri del PC all’XR18?"))) {
                      onSyncNow('push');
                      setStatusNote(tr("Invio scena completa PC → XR18 avviato!"));
                    }
                  }}
                  className="px-3 py-1 rounded-lg bg-[#141d2f] hover:bg-[#1b2740] border border-white/10 text-[11px] font-bold text-amber-300 cursor-pointer"
                >
                  {tr("Forza Invio PC → Mixer")}
                </button>
              </div>
            )}
          </div>

          {/* Manual IP + Discovery */}
          <div className="flex flex-col gap-2.5">
            <label className="text-xs font-semibold text-slate-300">{tr("Indirizzo IP dell'XR18")}</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={ipInput}
                onChange={(e) => setIpInput(e.target.value)}
                placeholder={tr("es. 192.168.1.50")}
                className="flex-1 h-9 px-3 rounded-lg bg-[#080b12] border border-white/15 text-sm font-mono-num text-white focus:outline-none focus:border-cyan-400"
              />
              <button
                type="button"
                onClick={() => connectWithSafeSync(ipInput)}
                className="px-4 h-9 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                {tr("Connetti")}
              </button>
              <button
                type="button"
                onClick={onDiscover}
                className="px-3 h-9 rounded-lg bg-[#192133] hover:bg-[#232d45] border border-white/10 text-xs font-semibold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
                title={tr("Invia broadcast OSC /xinfo in LAN")}
              >
                <Search className="w-3.5 h-3.5" />
                {tr("Cerca XR18")}
              </button>
            </div>

            {discovered.length > 0 && (
              <div className="mt-1 flex flex-col gap-1.5">
                <span className="text-[11px] text-slate-400">{tr("Mixer trovati sulla rete (clicca per connettere):")}</span>
                {discovered.map((m) => (
                  <button
                    key={m.ip}
                    type="button"
                    onClick={() => {
                      setIpInput(m.ip);
                      connectWithSafeSync(m.ip);
                    }}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-emerald-950/40 border border-emerald-500/30 hover:border-emerald-400 text-xs cursor-pointer"
                  >
                    <span className="font-semibold text-white">
                      {m.name} <span className="text-emerald-300">({m.model} {m.firmware})</span>
                    </span>
                    <span className="font-mono-num text-slate-300">{m.ip}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* LAN URLs for Band Tablets / Smartphones */}
          {lanUrls.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[#080b12] border border-white/10 flex flex-col gap-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Smartphone className="w-4 h-4 text-cyan-400" />
                {tr("Accesso da iPad / Smartphone in Wi-Fi")}
              </div>
              <div className="flex flex-wrap gap-2 mt-1">
                {lanUrls.map((url) => (
                  <code
                    key={url}
                    className="px-2.5 py-1 rounded bg-cyan-950/60 border border-cyan-500/30 text-cyan-300 text-xs font-mono-num"
                  >
                    {url}
                  </code>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
