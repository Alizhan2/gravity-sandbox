import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset URLs: the site is served from a sub-path on GitHub Pages
  // (https://<user>.github.io/gravity-sandbox/) and must not assume "/".
  base: './',
  build: {
    target: 'es2022',
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
