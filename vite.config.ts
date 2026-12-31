import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
  build: { outDir: 'dist/web', emptyOutDir: true },
  // Checking a password is slow on purpose, so tests that do it many times need more than the usual 5 seconds.
  test: { include: ['tests/**/*.test.ts'], testTimeout: 30_000 },
});
