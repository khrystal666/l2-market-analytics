/// <reference types="vitest" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Режимы сборки:
//   (по умолчанию) dist/        — основное приложение (index.html) и MEM-калькулятор (mem.html);
//   --mode single  dist-single/ — основное приложение одним HTML-файлом;
//   --mode mem     dist-mem/    — MEM-калькулятор одним HTML-файлом (открывается двойным щелчком).

/** В однофайловой сборке калькулятора нет иконок и манифеста — ссылки на них убираются. */
const stripPwaLinks = (): Plugin => ({
  name: 'strip-pwa-links',
  transformIndexHtml: (html) => html.replace(/\s*<link rel="(manifest|apple-touch-icon)"[^>]*>/g, ''),
});

export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  const mem = mode === 'mem';
  return {
    base: './',
    publicDir: mem ? false : 'public',
    plugins: [react(), ...(single || mem ? [viteSingleFile()] : []), ...(mem ? [stripPwaLinks()] : [])],
    build: {
      outDir: single ? 'dist-single' : mem ? 'dist-mem' : 'dist',
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        input: mem ? 'mem.html' : single ? 'index.html' : { main: 'index.html', mem: 'mem.html' },
      },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
    },
  };
});
