import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const page = n => resolve(import.meta.dirname, 'ui', n + '.html');
export default defineConfig({
  root: 'ui',
  base: './',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true, modulePreload: { polyfill: false }, rollupOptions: { input: { index: page('index'), widget: page('widget'), setup: page('setup') } } },
  server: { proxy: { '/api': 'http://localhost:8088' } },
});
