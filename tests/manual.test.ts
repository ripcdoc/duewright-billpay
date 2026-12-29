import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const manual = readFileSync('docs/manual/manual.html', 'utf8');

it('has a small picture for every picture in the manual, and no others', () => {
  const wanted = [...manual.matchAll(/SHOTS\/phone\/([\w-]+)\.png/g)].map((m) => `${m[1]}.webp`);
  // Made by scripts/manual.ts.
  expect(readdirSync('docs/manual/pictures').sort()).toEqual(wanted.sort());
});
it('gives the Docker build what the Help page needs', () => {
  const allowed = readFileSync('.dockerignore', 'utf8').split('\n').filter((l) => l.startsWith('!docs/')).map((l) => l.slice(1));
  expect(allowed).toEqual(['docs/duewright-user-manual.pdf', 'docs/manual', 'docs/quick-start']);
  expect(existsSync('docs/duewright-user-manual.pdf')).toBe(true);
});
