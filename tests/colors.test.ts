import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { branding } from '../src/web/branding.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('src/web/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
const block = (selector: string) => css.slice(css.indexOf(`${selector} {`)).split('}')[0]!;
const variables = (text: string) => Object.fromEntries([...text.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!]));

const brand = { plum: branding.colors.plum, gold: branding.colors.gold, 'warm-white': branding.colors.warmWhite };
const light: Record<string, string> = { ...variables(block(':root')), ...brand };
const dark: Record<string, string> = { ...light, ...variables(block(':root[data-theme=dark]')), ...brand };

function brightness(colors: Record<string, string>, name: string): number {
  const value = colors[name]!;
  const other = /^var\(--([\w-]+)\)$/.exec(value)?.[1];
  if (other) return brightness(colors, other);
  const hex = value.length === 4 ? value.replace(/[^#]/g, '$&$&') : value;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (colors: Record<string, string>, a: string, b: string) => {
  const [high, low] = [brightness(colors, a), brightness(colors, b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
};

const TEXT: Array<[text: string, behind: string[]]> = [
  ['ink', ['page', 'surface', 'tint', 'line', 'gold-tint', 'red-tint', 'green-tint']],
  ['soft', ['page', 'surface', 'tint', 'gold-tint', 'red-tint', 'green-tint']],
  ['alert', ['page', 'surface', 'tint', 'gold-tint', 'red-tint']],
  ['ok', ['page', 'surface', 'green-tint']],
  ['on-fill', ['fill', 'fill-hover', 'alert', 'alert-hover']],
  ['white', ['plum', 'plum-hover', 'sky-top', 'sky-high', 'ground', 'menu-end']],
  ['on-gold', ['gold', 'gold-hover']],
];
it.each([['light', light], ['dark', dark]])('keeps text and marks easy to tell apart in %s', (_, colors) => {
  for (const [text, behind] of TEXT) for (const b of behind) expect(contrast(colors, text, b), `${text} on ${b}`).toBeGreaterThanOrEqual(4.5);
  // Field borders and bars are not text, so 3 to 1 is enough.
  for (const [mark, b] of [['border', 'surface'], ['fill', 'line'], ['fill-end', 'line'], ['ok', 'line'], ['fill', 'surface']] as const) {
    expect(contrast(colors, mark, b), `${mark} on ${b}`).toBeGreaterThanOrEqual(3);
  }
});

it('names every color by its job, so no screen stays light in the dark', () => {
  const rules = css.slice(css.indexOf('*, *::before'));
  expect(rules).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(/i);
  const alwaysPlum = /^\s*(\.panel|\.pay-card|\.top|\.side|\.sky|\.door|\.hero|body \{ background: var\(--white\))/;
  const wrong = rules.split('\n').filter((line) => /var\(--(plum|white|warm-white)\)/.test(line) && !alwaysPlum.test(line));
  expect(wrong).toEqual([]);
});

it('shows the offline page in the same dark colors', () => {
  const page = read('public/offline.html');
  for (const name of ['page', 'fill', 'on-fill']) expect(page).toContain(dark[name]);
});
