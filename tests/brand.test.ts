import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const inPublic = (path: string) => existsSync(new URL(`../public${path}`, import.meta.url));

it('puts the brand head lines on every page', () => {
  const lines = read('assets/brand/head.html').trim().split('\n');
  expect(lines).toHaveLength(5);
  for (const page of ['index.html', 'public/offline.html']) {
    for (const line of lines) expect(read(page), page).toContain(line);
  }
});

it('has a manifest a browser can install, with icons of the stated size', () => {
  const manifest = JSON.parse(read('public/site.webmanifest'));
  expect(manifest).toMatchObject({ name: 'Duewright Billpay', start_url: '/', scope: '/', display: 'standalone' });
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  for (const icon of manifest.icons) {
    const png = readFileSync(new URL(`../public${icon.src}`, import.meta.url));
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
  }
});

it('stores only the offline screen, its colors and its fonts on the device', () => {
  const worker = read('public/sw.js');
  const files = [...worker.matchAll(/'(\/[^']+)'/g)].map((m) => m[1]!);
  expect(files.sort()).toEqual([
    '/fonts/fraunces-latin-300-normal.woff2', '/fonts/fraunces-latin-700-normal.woff2', '/offline.html', '/theme.js',
  ]);
  expect(files.every(inPublic)).toBe(true);
  expect(worker).not.toMatch(/cache\.put|cache\.add\(/);
});

it('keeps the mascot to the sign-in page, empty and welcome screens, at his own proportions', () => {
  const png = readFileSync(new URL('../assets/brand/mascot/dewey-hoot.png', import.meta.url));
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([636, 825]);
  // The small copy the app shows is the same size: width and height less one, in its header.
  const webp = readFileSync(new URL('../assets/brand/mascot/dewey-hoot.webp', import.meta.url));
  expect(webp.toString('latin1', 12, 16)).toBe('VP8X');
  expect([webp.readUIntLE(24, 3) + 1, webp.readUIntLE(27, 3) + 1]).toEqual([636, 825]);
  const users = readdirSync(new URL('../src/web/', import.meta.url), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.tsx') && /branding\.mascot/.test(read(`src/web/${f}`)));
  expect(users.sort()).toEqual(['screens/Setup.tsx', 'screens/SignIn.tsx', 'ui.tsx']);
  const pieces = read('src/web/ui.tsx').split(/^(?:export )?(?:const|function) /m).filter((p) => p.includes('branding.mascot'));
  expect(pieces.map((p) => p.split(' ')[0])).toEqual(['EmptyState']);
  expect(read('src/web/screens/Setup.tsx').match(/branding\.mascot\.image/g)).toHaveLength(1);
  expect(read('public/offline.html') + read('public/sw.js')).not.toMatch(/dewey|mascot/i);
});

it('loads nothing from outside, and ships the font license', () => {
  for (const file of ['index.html', 'public/offline.html', 'public/sw.js', 'src/web/styles.css']) {
    expect(read(file), file).not.toMatch(/https?:\/\//);
  }
  expect(read('public/fonts/LICENSE')).toContain('SIL Open Font License');
});
