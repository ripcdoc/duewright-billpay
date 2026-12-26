import { defineConfig } from 'vitest/config';

/** Drives the built app in a real browser. Run `npm run build` first. */
export default defineConfig({ test: { include: ['tests/browser/**/*.browser.ts'], testTimeout: 60_000, hookTimeout: 30_000 } });
