import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    // Dev only: forward API calls to the Kovrelon server. Start it with NEXUS_DEV_ORIGINS=http://127.0.0.1:5173
    proxy: { '/api': { target: 'http://127.0.0.1:3210', changeOrigin: false } },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('katex')) return 'katex';
          if (id.includes('highlight.js')) return 'hljs';
          if (id.includes('react-markdown') || id.includes('remark') || id.includes('rehype') || id.includes('micromark') || id.includes('mdast') || id.includes('hast')) return 'markdown';
        },
      },
    },
  },
  test: { environment: 'jsdom' },
} as never);
