import { defineConfig } from 'vite';

/** The D3 drawings as one module, fetched when a page first shows connected things. */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'public/links',
    emptyOutDir: true,
    reportCompressedSize: false,
    lib: { entry: 'links/links.js', formats: ['es'], fileName: () => 'links.js' },
  },
});
