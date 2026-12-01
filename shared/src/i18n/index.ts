import en from './en.js';
import es from './es.js';

/**
 * Languages of the AURA 18 interface. Italian is the source: every text in the code is the
 * Italian sentence, and it is also the key of the English/Spanish dictionaries. A missing
 * translation shows the Italian text, never an empty space.
 */
export type Lang = 'it' | 'en' | 'es';

export const LANGUAGES: { id: Lang; name: string; locale: string }[] = [
  { id: 'it', name: 'Italiano', locale: 'it-IT' },
  { id: 'en', name: 'English', locale: 'en-GB' },
  { id: 'es', name: 'Español', locale: 'es-ES' },
];

export const DICTIONARIES: Record<Exclude<Lang, 'it'>, Record<string, string>> = { en, es };

let current: Lang = 'it';

export function setLang(lang: Lang): void {
  current = LANGUAGES.some((l) => l.id === lang) ? lang : 'it';
}

export function getLang(): Lang {
  return current;
}

/** Locale for dates and numbers in the current language (e.g. "en-GB") */
export function getLocale(): string {
  return LANGUAGES.find((l) => l.id === current)!.locale;
}

/** Best interface language for a browser/OS language list ("es-AR" -> es), Italian otherwise */
export function pickLang(preferred: readonly string[]): Lang {
  for (const p of preferred) {
    const base = p.toLowerCase().split('-')[0];
    if (base === 'it' || base === 'en' || base === 'es') return base;
  }
  return 'it';
}

/**
 * A text that is translated where it is shown. The server sends these (it does not know the
 * language of each phone): `t` is the Italian template, `p` the values for its {placeholders}.
 */
export type Txt = string | TxtObject;
export interface TxtObject {
  t: string;
  /** Values for the {placeholders}; an object value is itself a text to translate */
  p?: Record<string, TxtParam>;
}
export type TxtParam = string | number | TxtObject;

/**
 * Marks a text for translation where it is defined (data, presets) without translating it there:
 * it is translated with tr() where it is shown.
 */
export const tk = <T extends string>(text: T): T => text;

/** Builds a Txt with placeholders, e.g. tx('Per “{title}” non ci sono basi.', { title }) */
export function tx(template: string, params?: Record<string, TxtParam>): TxtObject {
  return params ? { t: template, p: params } : { t: template };
}

/**
 * Translate an Italian text into the current language, filling {placeholders}.
 * `tr('Brani: {n}', { n: 4 })` -> "Songs: 4" in English.
 */
export function tr(text: Txt | null | undefined, params?: Record<string, TxtParam>): string {
  if (text == null) return '';
  const template = typeof text === 'string' ? text : text.t;
  const values = typeof text === 'string' ? params : { ...text.p, ...params };
  const translated = current === 'it' ? template : (DICTIONARIES[current][template] ?? template);
  if (!values) return translated;
  return translated.replace(/\{(\w+)\}/g, (m, k: string) => {
    if (!(k in values)) return m;
    const v = values[k];
    return typeof v === 'object' ? tr(v) : String(v);
  });
}
