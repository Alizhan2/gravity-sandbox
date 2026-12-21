import { defineConfig } from 'vitest/config';

/**
 * Cross-origin isolation, which browsers require for SharedArrayBuffer. On
 * GitHub Pages, where headers cannot be set, public/coi-serviceworker.js adds them.
 */
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  // Relative asset URLs: the site is served from a sub-path on GitHub Pages
  // (https://<user>.github.io/gravity-sandbox/) and must not assume "/".
  base: './',
  build: {
    target: 'es2022',
  },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: {
    format: 'es',
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
