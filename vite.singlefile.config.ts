import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const rootDir =
  import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url));

/**
 * Produces a 100% self-contained single-file `dist-single/index.html` suitable
 * for direct upload to a GitHub repository and hosting via GitHub Pages.
 * Intentionally clears private API key defines so zero secrets are baked into
 * public static HTML exports; uses real global ArcGIS World Imagery tiles.
 */
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), viteSingleFile()],
  define: {
    'import.meta.env.VITE_GOOGLE_MAPS_API_KEY': JSON.stringify(''),
  },
  resolve: {
    alias: {
      '@': rootDir,
    },
  },
  build: {
    outDir: 'dist-single',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    copyPublicDir: false,
  },
});
