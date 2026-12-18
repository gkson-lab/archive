import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// `vite build --mode artifact` links the fonts from jsDelivr instead of bundling the font files.
const CDN_FONTS = [
  'chakra-petch@5.3.1/latin-500', 'chakra-petch@5.3.1/latin-600', 'chakra-petch@5.3.1/latin-700',
  'inter@5.3.2/latin-400', 'inter@5.3.2/latin-ext-400', 'inter@5.3.2/latin-500', 'inter@5.3.2/latin-ext-500',
  'inter@5.3.2/latin-600', 'inter@5.3.2/latin-ext-600',
  'jetbrains-mono@5.3.1/latin-400', 'jetbrains-mono@5.3.1/latin-600',
];

export default defineConfig(({ mode }) => {
  const artifact = mode === 'artifact';
  return {
    base: './',
    resolve: artifact ? { alias: [{ find: './fonts.css', replacement: fileURLToPath(new URL('./src/fonts-none.css', import.meta.url)) }] } : {},
    plugins: artifact ? [{
      name: 'cdn-fonts',
      transformIndexHtml: () => CDN_FONTS.map((f) => ({ tag: 'link', attrs: { rel: 'stylesheet', href: `https://cdn.jsdelivr.net/npm/@fontsource/${f}.css` }, injectTo: 'head' as const })),
    }] : [],
    build: {
      target: 'es2022',
      outDir: artifact ? 'dist-artifact' : 'dist',
      chunkSizeWarningLimit: 2500,
      assetsInlineLimit: 0,
    },
    server: { host: true },
  };
});
