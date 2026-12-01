import React, { useEffect, useState } from 'react';
import { X, Sparkles, Send, Check, Settings2, KeyRound } from 'lucide-react';
import type { AiChangeProposal, AiSuggestionResponse } from '@aura18/shared';

import { tr, getLang } from '@aura18/shared';
interface AiAssistantModalProps {
  open: boolean;
  onClose: () => void;
  onApplyChanges: (changes: AiChangeProposal[]) => void;
}

const QUICK_PROMPTS = [
  tr('La voce principale suona troppo sottile'),
  tr('Il basso impasta la cassa, pulisci le basse'),
  tr('Più tastiere e voce nel monitor Bus 1'),
  tr('Valuta tutto il mix attuale e suggerisci migliorie'),
];

export const AiAssistantModal: React.FC<AiAssistantModalProps> = ({
  open,
  onClose,
  onApplyChanges,
}) => {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<AiSuggestionResponse | null>(null);
  const [applied, setApplied] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [model, setModel] = useState('gemini-4-hydrogen');
  const [apiKeyDraft, setApiKeyDraft] = useState('');

  useEffect(() => {
    if (!open) return;
    fetch('/api/ai/config')
      .then((r) => r.json())
      .then((d) => {
        setHasKey(Boolean(d.hasKey));
        if (d.model) setModel(d.model);
      })
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const askAi = async (text: string) => {
    if (!text.trim()) return;
    setLoading(true);
    setApplied(false);
    try {
      const r = await fetch('/api/ai/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text, lang: getLang() }),
      });
      const d = (await r.json()) as AiSuggestionResponse;
      setResult(d);
    } catch {
      setResult({
        explanation: tr("Errore di comunicazione col server locale AURA 18."),
        changes: [],
      });
    } finally {
      setLoading(false);
    }
  };

  const saveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await fetch('/api/ai/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: apiKeyDraft.trim() ? apiKeyDraft.trim() : undefined,
        model,
      }),
    });
    const d = await r.json();
    setHasKey(Boolean(d.hasKey));
    setApiKeyDraft('');
    setConfigOpen(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-[#111622] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white">{tr("Assistente Fonico IA (Gemini)")}</h2>
              <div className="text-[10px] text-slate-400">
                {hasKey ? tr("Attivo ({model})", { model }) : tr("Modalità Diagnostica Offline · Inserisci API Key per Gemini")}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setConfigOpen((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg bg-[#161d2e] text-slate-300 hover:text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" /> {tr("API Key")}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-4">
          {configOpen && (
            <form
              onSubmit={saveConfig}
              className="p-3.5 rounded-xl bg-[#090d16] border border-cyan-400/30 flex flex-col gap-2.5"
            >
              <div className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" />
                {tr("Configurazione Google Gemini API (salvata solo in locale)")}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="password"
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder={hasKey ? tr("Chiave già salvata (scrivi per sostituire)") : tr("Incolla GEMINI_API_KEY...")}
                  className="sm:col-span-2 h-9 px-3 rounded-lg bg-[#060910] border border-white/15 text-xs text-white"
                />
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="h-9 px-2 rounded-lg bg-[#060910] border border-white/15 text-xs text-slate-200"
                >
                  <option value="gemini-4-hydrogen">{tr("gemini-4-hydrogen (Consigliato)")}</option>
                  <option value="gemini-4-argon">gemini-4-argon</option>
                  <option value="gemini-4-carbon">{tr("gemini-4-carbon (Max Reasoning)")}</option>
                  <option value="gemini-3.5-flash-lite">{tr("gemini-3.5-flash-lite (Ultra Rapido)")}</option>
                </select>
              </div>
              <div className="flex justify-between items-center text-[10px] text-slate-400">
                <span>{tr("Vengono inviati solo metadati/livelli dei canali, mai l'audio.")}</span>
                <button
                  type="submit"
                  className="px-3 py-1 rounded-lg bg-cyan-600 text-white text-xs font-bold cursor-pointer"
                >
                  {tr("Salva")}
                </button>
              </div>
            </form>
          )}

          {/* Quick Prompts */}
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => {
                  setPrompt(qp);
                  askAi(qp);
                }}
                className="px-2.5 py-1 rounded-lg bg-[#141b2a] hover:bg-[#1d273d] border border-white/10 text-[11px] text-slate-300 hover:text-cyan-300 cursor-pointer transition-colors"
              >
                {qp}
              </button>
            ))}
          </div>

          {/* Prompt Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              askAi(prompt);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={tr("Descrivi cosa vuoi ottenere (es. 'più punta sulla cassa', 'voce meno scatolata')...")}
              className="flex-1 h-10 px-3.5 rounded-xl bg-[#070a10] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-4 h-10 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {loading ? tr("Analisi…") : tr("Chiedi")}
            </button>
          </form>

          {/* AI Response & Confirmable Diff Proposals */}
          {result && (
            <div className="p-4 rounded-2xl bg-[#090d16] border border-white/10 flex flex-col gap-3">
              <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-line">
                {tr(result.explanation)}
              </p>

              {result.changes.length > 0 && (
                <div className="flex flex-col gap-1.5 pt-2 border-t border-white/10">
                  <div className="text-[11px] font-bold text-cyan-300">
                    {tr("Modifiche proposte (")}{result.changes.length}{tr(") — applicate solo dopo tua conferma:")}
                  </div>
                  {result.changes.map((ch, idx) => (
                    <div
                      key={idx}
                      className="px-3 py-1.5 rounded-lg bg-[#111726] border border-white/[0.07] text-xs text-slate-200 font-mono-num"
                    >
                      • {tr(ch.humanSummary)}
                    </div>
                  ))}

                  <div className="flex justify-end gap-2 mt-2">
                    <button
                      type="button"
                      disabled={applied}
                      onClick={() => {
                        onApplyChanges(result.changes);
                        setApplied(true);
                      }}
                      className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                        applied
                          ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-500/40'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                      {applied ? tr("Modifiche Applicate (Annullabili con Undo)") : tr("Esegui sul Mixer XR18")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
