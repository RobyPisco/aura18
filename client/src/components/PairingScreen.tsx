import React, { useState } from 'react';
import { Radio, Lock, Clock, ShieldAlert } from 'lucide-react';
import type { BandDevice } from '@aura18/shared';

import { tr } from '@aura18/shared';
import { LanguagePicker } from './LanguagePicker';
interface PairingScreenProps {
  deviceId: string;
  requirePin: boolean;
  existingDevice: BandDevice | null;
  onRegistered: (dev: BandDevice) => void;
}

export const PairingScreen: React.FC<PairingScreenProps> = ({
  deviceId,
  requirePin,
  existingDevice,
  onRegistered,
}) => {
  const [name, setName] = useState(existingDevice?.name ?? '');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const r = await fetch('/api/auth/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, name: name.trim() || tr("Musicista"), pin }),
      });
      const d = await r.json();
      if (!r.ok) {
        setError(d.error ? tr(d.error) : tr("Errore connessione"));
      } else {
        onRegistered(d.device);
      }
    } catch {
      setError(tr("Server AURA 18 non raggiungibile"));
    } finally {
      setLoading(false);
    }
  };

  if (existingDevice?.status === 'pending') {
    return (
      <div className="h-screen w-screen bg-[#090b10] flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-2xl bg-[#111622] border border-cyan-400/30 p-6 text-center flex flex-col items-center gap-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center text-cyan-300 animate-pulse">
            <Clock className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-white">{tr("In attesa di autorizzazione")}</h1>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              {tr("Richiesta inviata come")} <strong className="text-cyan-300">{existingDevice.name}</strong>.
              Chiedi al fonico di cliccare <strong>{tr("Autorizza")}</strong> {tr("sul PC: questa pagina si aprirà da sola!")}
            </p>
          </div>
          <div className="text-[11px] font-mono-num text-slate-500 bg-[#080b12] px-3 py-1.5 rounded-lg border border-white/10">
            ID: {deviceId.slice(0, 8)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen bg-[#090b10] flex items-center justify-center p-6 relative">
      <LanguagePicker className="absolute top-4 right-4" compact />
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl bg-[#111622] border border-white/15 p-6 flex flex-col gap-4 shadow-2xl"
      >
        <div className="flex flex-col items-center text-center gap-2">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-cyan-400 via-blue-500 to-indigo-600 flex items-center justify-center shadow-[0_0_24px_rgba(6,182,212,0.45)]">
            <Radio className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-lg font-bold tracking-wider text-white">
            AURA <span className="text-cyan-400">18</span> {tr("· Band Access")}
          </h1>
          <p className="text-xs text-slate-400">
            {tr("Inserisci il tuo nome per regolare il tuo mix monitor dall'XR18.")}
          </p>
        </div>

        {existingDevice?.status === 'rejected' && (
          <div className="px-3 py-2 rounded-lg bg-red-950/60 border border-red-500/40 text-red-300 text-xs flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            {tr("Accesso rifiutato in precedenza. Puoi inviare una nuova richiesta.")}
          </div>
        )}

        <div>
          <label className="text-xs font-semibold text-slate-300 block mb-1">{tr("Il tuo nome / strumento")}</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={tr("es. Marco - Voce, Luca - Chitarra")}
            className="w-full h-11 px-3.5 rounded-xl bg-[#070a10] border border-white/15 text-sm text-white focus:outline-none focus:border-cyan-400"
          />
        </div>

        {requirePin && (
          <div>
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 mb-1">
              <Lock className="w-3.5 h-3.5 text-cyan-400" />
              {tr("PIN della Band")}
            </label>
            <input
              type="password"
              inputMode="numeric"
              required
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder={tr("es. 1818")}
              className="w-full h-11 px-3.5 rounded-xl bg-[#070a10] border border-white/15 text-center text-lg font-mono-num tracking-[0.35em] text-white focus:outline-none focus:border-cyan-400"
            />
          </div>
        )}

        {error && (
          <div className="px-3 py-2 rounded-lg bg-red-950/60 border border-red-500/40 text-red-300 text-xs">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full h-11 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-bold cursor-pointer transition-colors disabled:opacity-50"
        >
          {loading ? tr("Connessione…") : tr("Collegati alla Band")}
        </button>
      </form>
    </div>
  );
};
