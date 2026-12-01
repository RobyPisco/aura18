import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import {
  type AiChangeProposal,
  type AiSuggestionResponse,
  type MixerState,
  dbToFader,
  eqFreqHzToNorm,
  eqFreqNormToHz,
  eqGainDbToNorm,
  eqGainNormToDb,
  faderToDb,
  gainDbToNorm,
  gainNormToDb,
  hpfHzToNorm,
  hpfNormToHz,
  tx,
  type Lang,
} from '@aura18/shared';
import { DATA_DIR as APP_DATA_DIR } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = APP_DATA_DIR;
const AI_CONFIG_FILE = path.join(DATA_DIR, 'ai_config.json');

export interface AiConfig {
  apiKey: string;
  model: string;
}

export class AiAssistantService {
  private config: AiConfig = {
    apiKey: process.env.GEMINI_API_KEY ?? '',
    model: 'gemini-4-hydrogen',
  };

  constructor() {
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(AI_CONFIG_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(AI_CONFIG_FILE, 'utf8')) as Partial<AiConfig>;
        if (parsed.apiKey !== undefined) this.config.apiKey = parsed.apiKey;
        if (parsed.model) this.config.model = parsed.model;
      }
    } catch {
      // ignore
    }
  }

  public getPublicConfig(): { hasKey: boolean; model: string } {
    return {
      hasKey: Boolean(this.config.apiKey.trim()),
      model: this.config.model,
    };
  }

  public updateConfig(patch: Partial<AiConfig>): { hasKey: boolean; model: string } {
    if (patch.apiKey !== undefined) this.config.apiKey = patch.apiKey.trim();
    if (patch.model) this.config.model = patch.model.trim() || 'gemini-4-hydrogen';
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(AI_CONFIG_FILE, JSON.stringify(this.config, null, 2), 'utf8');
    return this.getPublicConfig();
  }

  private summarizeMixer(state: MixerState) {
    return {
      channels: state.channels.map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        muted: !c.on,
        faderDb: Number(faderToDb(c.fader).toFixed(1)),
        gainDb: c.preamp ? Number(gainNormToDb(c.preamp.gain).toFixed(1)) : 0,
        hpfOn: c.preamp?.hpfOn ?? false,
        hpfHz: c.preamp ? Math.round(hpfNormToHz(c.preamp.hpfFreq)) : 20,
        eqOn: c.eq?.on ?? false,
        eqBands: c.eq?.bands.map((b, i) => ({
          band: i + 1,
          hz: Math.round(eqFreqNormToHz(b.f)),
          gainDb: Number(eqGainNormToDb(b.g).toFixed(1)),
        })),
        compOn: c.dyn?.on ?? false,
      })),
      buses: state.buses.map((b, i) => ({
        busIndex: i,
        id: b.id,
        name: b.name,
        faderDb: Number(faderToDb(b.fader).toFixed(1)),
      })),
      mainLrFaderDb: Number(faderToDb(state.lr.fader).toFixed(1)),
    };
  }

  /** Offline heuristic analyzer when no API key is configured or internet is unavailable */
  private runOfflineHeuristic(state: MixerState, prompt: string): AiSuggestionResponse {
    const changes: AiChangeProposal[] = [];
    const lower = prompt.toLowerCase();

    // Check vocal thinness / presence requests or run full mix check
    const vox = state.channels.find((c) => c.icon === 'vox') ?? state.channels[11];
    // Keywords in Italian, English and Spanish (the prompt is written in the user's language)
    const has = (...words: string[]) => words.some((w) => lower.includes(w));
    if (vox && has('voce', 'sottile', 'valuta', 'voice', 'vocal', 'thin', 'evaluate', 'check', 'voz', 'delgad', 'evalúa', 'evalua')) {
      if (has('sottile', 'calore', 'corpo', 'thin', 'warm', 'body', 'delgad', 'cálid', 'calid', 'cuerpo')) {
        changes.push({
          stripId: vox.id,
          stripName: vox.name,
          path: 'eq.bands.0.f',
          value: eqFreqHzToNorm(180),
          humanSummary: tx('{name}: sposta Banda 1 a 180 Hz per dare corpo', { name: vox.name }),
        });
        changes.push({
          stripId: vox.id,
          stripName: vox.name,
          path: 'eq.bands.0.g',
          value: eqGainDbToNorm(2.5),
          humanSummary: tx('{name}: +2.5 dB a 180 Hz (più calore)', { name: vox.name }),
        });
      } else if (has('scura', 'presenza', 'buca', 'dark', 'presence', 'cut through', 'oscura', 'presencia')) {
        changes.push({
          stripId: vox.id,
          stripName: vox.name,
          path: 'eq.bands.2.g',
          value: eqGainDbToNorm(4.0),
          humanSummary: tx('{name}: +4.0 dB presenza a 3.5 kHz', { name: vox.name }),
        });
      }
    }

    // Check missing HPF on non-bass/kick channels during full audit
    if (changes.length === 0) {
      for (const ch of state.channels) {
        if (
          ch.icon !== 'kick' &&
          ch.icon !== 'bass' &&
          ch.icon !== 'click' &&
          ch.preamp &&
          !ch.preamp.hpfOn
        ) {
          changes.push({
            stripId: ch.id,
            stripName: ch.name,
            path: 'preamp.hpfOn',
            value: true,
            humanSummary: tx('{name}: attiva Low-Cut (HPF) per pulire i sub', { name: ch.name }),
          });
          changes.push({
            stripId: ch.id,
            stripName: ch.name,
            path: 'preamp.hpfFreq',
            value: hpfHzToNorm(100),
            humanSummary: tx('{name}: imposta Low-Cut a 100 Hz', { name: ch.name }),
          });
        }
        if (ch.fader > dbToFader(3)) {
          changes.push({
            stripId: ch.id,
            stripName: ch.name,
            path: 'fader',
            value: dbToFader(0),
            humanSummary: tx('{name}: riporta fader a 0.0 dB per preservare headroom', { name: ch.name }),
          });
        }
      }
    }

    return {
      explanation:
        changes.length > 0
          ? tx('Analisi locale offline completata (nessuna API key Gemini inserita): ecco le ottimizzazioni consigliate in base allo stato attuale dell’XR18.')
          : tx('Il mix attuale ha già un buon headroom, HPF attivi sui canali giusti e livelli bilanciati! Inserisci una chiave API Gemini nelle impostazioni IA se vuoi suggerimenti conversazionali avanzati.'),
      changes: changes.slice(0, 8),
    };
  }

  public async ask(state: MixerState, userPrompt: string, lang: Lang = 'it'): Promise<AiSuggestionResponse> {
    const language = { it: 'italiano', en: 'inglese (English)', es: 'spagnolo (español)' }[lang] ?? 'italiano';
    if (!this.config.apiKey.trim()) {
      return this.runOfflineHeuristic(state, userPrompt);
    }

    try {
      const ai = new GoogleGenAI({ apiKey: this.config.apiKey });
      const summary = JSON.stringify(this.summarizeMixer(state));

      const response = await ai.interactions.create({
        model: this.config.model || 'gemini-4-hydrogen',
        system_instruction: `Sei un fonico live professionista esperto del mixer digitale Behringer X Air XR18.
Rispondi SEMPRE in ${language} in modo conciso e pratico.
Ricevi il riepilogo JSON del mixer XR18 (mai audio) e la richiesta dell'utente.
Proponi modifiche mirate restituendo azioni con:
- stripId (es. "ch/01".."ch/16", "bus/1".."bus/6", "lr")
- stripName
- actionType: uno tra "faderDb" (-60..10), "gainDb" (-12..60), "hpfOn" (0 o 1), "hpfHz" (20..400), "eqOn" (0 o 1), "eqBandGainDb" (-15..15), "eqBandHz" (20..20000), "sendBusDb" (-60..10)
- bandOrBusIndex: 0..3 per bande EQ (0..5 su bus/lr), oppure 0..5 per Bus 1..6
- numericValue: il numero nella sua unità naturale (dB o Hz o 0/1)
- humanSummary: descrizione chiara in ${language} (es. "Lead Vox: +2.5 dB a 200 Hz").`,
        input: `Stato attuale XR18:\n${summary}\n\nRichiesta fonico/band: ${userPrompt}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              explanation: { type: 'string' },
              actions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    stripId: { type: 'string' },
                    stripName: { type: 'string' },
                    actionType: { type: 'string' },
                    bandOrBusIndex: { type: 'number' },
                    numericValue: { type: 'number' },
                    humanSummary: { type: 'string' },
                  },
                  required: ['stripId', 'stripName', 'actionType', 'numericValue', 'humanSummary'],
                },
              },
            },
            required: ['explanation', 'actions'],
          },
        },
      });

      const parsed = JSON.parse(response.output_text ?? '{}') as {
        explanation?: string;
        actions?: Array<{
          stripId: string;
          stripName: string;
          actionType: string;
          bandOrBusIndex?: number;
          numericValue: number;
          humanSummary: string;
        }>;
      };

      const changes: AiChangeProposal[] = [];
      for (const a of parsed.actions ?? []) {
        const idx = Math.max(0, Math.round(a.bandOrBusIndex ?? 0));
        if (a.actionType === 'faderDb') {
          changes.push({ stripId: a.stripId, stripName: a.stripName, path: 'fader', value: dbToFader(a.numericValue), humanSummary: a.humanSummary });
        } else if (a.actionType === 'gainDb') {
          changes.push({ stripId: a.stripId, stripName: a.stripName, path: 'preamp.gain', value: gainDbToNorm(a.numericValue), humanSummary: a.humanSummary });
        } else if (a.actionType === 'hpfOn') {
          changes.push({ stripId: a.stripId, stripName: a.stripName, path: 'preamp.hpfOn', value: a.numericValue >= 0.5, humanSummary: a.humanSummary });
        } else if (a.actionType === 'hpfHz') {
          changes.push({ stripId: a.stripId, stripName: a.stripName, path: 'preamp.hpfFreq', value: hpfHzToNorm(a.numericValue), humanSummary: a.humanSummary });
        } else if (a.actionType === 'eqOn') {
          changes.push({ stripId: a.stripId, stripName: a.stripName, path: 'eq.on', value: a.numericValue >= 0.5, humanSummary: a.humanSummary });
        } else if (a.actionType === 'eqBandGainDb') {
          changes.push({ stripId: a.stripId, stripName: a.stripName, path: `eq.bands.${idx}.g`, value: eqGainDbToNorm(a.numericValue), humanSummary: a.humanSummary });
        } else if (a.actionType === 'eqBandHz') {
          changes.push({ stripId: a.stripId, stripName: a.stripName, path: `eq.bands.${idx}.f`, value: eqFreqHzToNorm(a.numericValue), humanSummary: a.humanSummary });
        } else if (a.actionType === 'sendBusDb') {
          changes.push({ stripId: a.stripId, stripName: a.stripName, path: `sends.${idx}.level`, value: dbToFader(a.numericValue), humanSummary: a.humanSummary });
        }
      }

      return {
        explanation: parsed.explanation ?? tx('Ecco i suggerimenti per il tuo XR18.'),
        changes,
      };
    } catch (err) {
      const fallback = this.runOfflineHeuristic(state, userPrompt);
      return {
        explanation: tx("Nota: chiamata Gemini API non riuscita ({err}). Mostro l'analisi diagnostica locale:\n\n{local}", {
          err: err instanceof Error ? err.message : tx('errore rete'),
          local: typeof fallback.explanation === 'string' ? tx(fallback.explanation) : fallback.explanation,
        }),
        changes: fallback.changes,
      };
    }
  }
}
