import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://localhost:4000', '/media': 'http://localhost:4000' } },
  build: { chunkSizeWarningLimit: 900, rollupOptions: { output: { manualChunks: { hls: ['hls.js'], vendor: ['react', 'react-dom', 'react-router-dom'] } } } },
});
