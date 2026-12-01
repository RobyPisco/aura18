import React from 'react';
import {
  Sliders,
  AudioWaveform,
  Wand2,
  Sparkles,
  Cable,
  Activity,
  Headphones,
  Users,
  ListMusic,
  PlaySquare,
  Grid,
  LayoutGrid,
  Sun,
  Layers,
  Video,
  Star,
  X,
  Disc,
} from 'lucide-react';
import type { ActiveTab } from './TopBar';

import { tr } from '@aura18/shared';
export interface ViewMeta {
  id: ActiveTab;
  label: string;
  shortDesc: string;
  accent: string;
  Icon: React.ComponentType<{ className?: string }>;
  category: 'mixer' | 'band' | 'stage' | 'show';
}

export const ALL_VIEWS: ViewMeta[] = [
  // 1. Suono & Mixer
  { id: 'mixer', label: tr("Mixer Console"), shortDesc: tr("Banco fader, layer & Sends on Fader"), accent: '#22d3ee', Icon: Sliders, category: 'mixer' },
  { id: 'channel', label: tr("Vista Canale"), shortDesc: tr("Preamp, EQ+RTA, Comp/Gate & Mandate"), accent: '#38bdf8', Icon: AudioWaveform, category: 'mixer' },
  { id: 'fx', label: tr("Rack 4 FX"), shortDesc: tr("Riverberi, delay, modulazioni & mandate"), accent: '#a855f7', Icon: Sparkles, category: 'mixer' },
  { id: 'routing', label: tr("Patchbay & USB"), shortDesc: tr("Ingressi, uscite & Virtual Soundcheck"), accent: '#60a5fa', Icon: Cable, category: 'mixer' },
  { id: 'recorder', label: tr("Registratore 18×18"), shortDesc: tr("Rec 18 file WAV su disco & Virtual Soundcheck"), accent: '#ef4444', Icon: Disc, category: 'mixer' },
  { id: 'soundcheck', label: tr("Soundcheck Pro"), shortDesc: tr("Auto-Gain, preset, anti-larsen & automix"), accent: '#f59e0b', Icon: Wand2, category: 'mixer' },
  { id: 'analyzer', label: tr("RTA & Accordatore"), shortDesc: tr("Spettro, spettrogramma e accordatore"), accent: '#14b8a6', Icon: Activity, category: 'mixer' },

  // 2. Band & Monitor
  { id: 'monitor', label: tr("Mix Monitor (IEM)"), shortDesc: tr("Mix personale spie e in-ear Bus 1–6"), accent: '#10b981', Icon: Headphones, category: 'band' },
  { id: 'panel', label: tr("Cruscotto & MIDI"), shortDesc: tr("Pannelli custom, MIDI Learn & Mappa MIDI"), accent: '#2dd4bf', Icon: LayoutGrid, category: 'band' },

  // 3. Brani & Palco
  { id: 'stage', label: tr("Scaletta, Leggio & Gobbo"), shortDesc: tr("Repertorio, spartiti, note penna, timer"), accent: '#fbbf24', Icon: ListMusic, category: 'stage' },

  // 4. Show, Basi & Luci
  { id: 'sampler', label: tr("Campionatore Pad"), shortDesc: tr("Pad 8×8, choke group & banchi brano"), accent: '#f472b6', Icon: Grid, category: 'show' },
  { id: 'lighting', label: tr("Luci DMX & Palco 3D"), shortDesc: tr("Art-Net, auto-show musicale & scene"), accent: '#facc15', Icon: Sun, category: 'show' },
];

const CATEGORIES: Array<{ key: ViewMeta['category']; title: string }> = [
  { key: 'mixer', title: tr("Suono & Mixer XR18") },
  { key: 'band', title: tr("Monitor & Controllo") },
  { key: 'stage', title: tr("Repertorio, Leggio & Gobbo") },
  { key: 'show', title: tr("Basi, Sampler & Luci 3D") },
];

interface ViewLauncherModalProps {
  open: boolean;
  activeTab: ActiveTab;
  pinnedTabs: ActiveTab[];
  pendingDevicesCount: number;
  canManageDevices: boolean;
  onClose: () => void;
  onSelectTab: (tab: ActiveTab) => void;
  onTogglePin: (tab: ActiveTab) => void;
  onOpenSnapshots: () => void;
  onOpenBandDevices: () => void;
  onOpenGoPro: () => void;
}

export const ViewLauncherModal: React.FC<ViewLauncherModalProps> = ({
  open,
  activeTab,
  pinnedTabs,
  pendingDevicesCount,
  canManageDevices,
  onClose,
  onSelectTab,
  onTogglePin,
  onOpenSnapshots,
  onOpenBandDevices,
  onOpenGoPro,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-start justify-center p-4 pt-16 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl rounded-2xl bg-[#0e131f] border border-white/15 shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between bg-[#0a0e17]">
          <div>
            <h2 className="text-sm font-bold text-white tracking-wide">
              {tr("Menu delle Viste · AURA 18")}
            </h2>
            <p className="text-[11px] text-slate-400">
              {tr("Clicca la stellina ★ per fissare fino a 5 viste preferite nella barra superiore.")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {CATEGORIES.map((cat) => {
            const items = ALL_VIEWS.filter((v) => v.category === cat.key);
            return (
              <div key={cat.key} className="flex flex-col gap-2">
                <div className="text-[10px] uppercase tracking-widest font-bold text-slate-400 px-1">
                  {cat.title}
                </div>
                {items.map((v) => {
                  const isCurrent = activeTab === v.id;
                  const isPinned = pinnedTabs.includes(v.id);
                  const Icon = v.Icon;
                  return (
                    <div
                      key={v.id}
                      className={`group rounded-xl border transition-all flex items-center justify-between p-2.5 ${
                        isCurrent
                          ? 'bg-cyan-500/15 border-cyan-400/60 shadow-[0_0_16px_rgba(6,182,212,0.18)]'
                          : 'bg-[#121827] border-white/[0.07] hover:border-white/20 hover:bg-[#172033]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTab(v.id);
                          onClose();
                        }}
                        className="flex-1 flex items-center gap-2.5 text-left cursor-pointer min-w-0"
                      >
                        <div
                          className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                          style={{ backgroundColor: `${v.accent}22`, color: v.accent }}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{v.label}</div>
                          <div className="text-[10px] text-slate-400 truncate">{v.shortDesc}</div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onTogglePin(v.id)}
                        className={`p-1.5 rounded-lg cursor-pointer transition-colors shrink-0 ${
                          isPinned
                            ? 'text-amber-400 hover:text-amber-300'
                            : 'text-slate-600 hover:text-slate-300'
                        }`}
                        title={isPinned ? tr("Rimuovi dai preferiti in barra") : tr("Fissa nella barra superiore")}
                      >
                        <Star className={`w-3.5 h-3.5 ${isPinned ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Bottom System & Utility Strip (Snapshots, Band/QR, GoPro) */}
        <div className="px-5 py-3 border-t border-white/10 bg-[#0a0e17] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">{tr("Finestre e utilità di sistema:")}</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSnapshots();
              }}
              className="px-3 py-1.5 rounded-xl bg-[#141b2c] hover:bg-[#1d2740] border border-white/10 text-xs font-semibold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" /> {tr("Snapshots & Backup JSON")}
            </button>

            {canManageDevices && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBandDevices();
                }}
                className="px-3 py-1.5 rounded-xl bg-[#141b2c] hover:bg-[#1d2740] border border-white/10 text-xs font-semibold text-emerald-300 flex items-center gap-1.5 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" /> {tr("Band / QR & Permessi")}
                {pendingDevicesCount > 0 && (
                  <span className="px-1.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-bold">
                    {pendingDevicesCount}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenGoPro();
              }}
              className="px-3 py-1.5 rounded-xl bg-[#141b2c] hover:bg-[#1d2740] border border-white/10 text-xs font-semibold text-red-300 flex items-center gap-1.5 cursor-pointer"
            >
              <Video className="w-3.5 h-3.5" /> {tr("Videocamere GoPro")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
