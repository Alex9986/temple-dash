import { defineConfig } from 'vite';

// Relative base so the same build works at a domain root and under
// https://<user>.github.io/<repo>/ (GitHub Pages project site).
export default defineConfig({
  base: './',
  build: {
    chunkSizeWarningLimit: 900,
  },
});
