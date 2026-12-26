/** Light or dark, for this device only. public/theme.js puts it on the page, before the app loads. */
export type Theme = 'device' | 'light' | 'dark';
const KEY = 'duewright-theme';

export function readTheme(): Theme {
  const saved = localStorage.getItem(KEY);
  return saved === 'light' || saved === 'dark' ? saved : 'device';
}

export function saveTheme(theme: Theme) {
  if (theme === 'device') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, theme);
  window.dispatchEvent(new Event(KEY));
}
