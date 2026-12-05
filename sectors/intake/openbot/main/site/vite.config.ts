import { defineConfig } from 'vite';

// Relative base so the built site works from GitHub Pages (/openbot/) or any folder.
// three.js is most of the bundle, so the chunk warning sits a little above its size.
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 900 },
});
