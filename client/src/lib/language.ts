import { LANGUAGES, pickLang, setLang, getLang, type Lang } from '@aura18/shared';

const KEY = 'aura18.lang';

/**
 * Interface language of THIS device (each musician picks theirs). Chosen once at startup,
 * before anything is drawn: a change reloads the page so every text, even the ones prepared
 * when the app loads, comes out in the new language.
 */
export function initLanguage(): Lang {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // private mode: follow the device language
  }
  const lang = LANGUAGES.some((l) => l.id === saved) ? (saved as Lang) : pickLang(navigator.languages ?? [navigator.language]);
  setLang(lang);
  document.documentElement.lang = lang;
  return lang;
}

export function changeLanguage(lang: Lang): void {
  if (lang === getLang()) return;
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    // not saved: still applied for this session below
  }
  window.location.reload();
}
