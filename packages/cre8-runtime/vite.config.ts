import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

/** The shadcn library as one module the page imports when it is picked. */
export default defineConfig({
  plugins: [tailwindcss()],
  publicDir: false,
  base: './',
  resolve: { alias: { '@': path.join(import.meta.dirname, 'shadcn') } },
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: 'public/shadcn',
    emptyOutDir: true,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 2000,
    // The components are marked "use client" for servers that render React; this is always the client.
    rollupOptions: { onwarn: (warning, warn) => !['MODULE_LEVEL_DIRECTIVE', 'SOURCEMAP_ERROR'].includes(warning.code ?? '') && warn(warning) },
    lib: { entry: 'shadcn/library.tsx', formats: ['es'], fileName: () => 'library.js', cssFileName: 'library' },
  },
});
