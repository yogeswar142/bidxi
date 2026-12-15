import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@ipl-mock-auction/shared': path.resolve(__dirname, '../shared/src'),
    },
  },
  envDir: '../../',
  server: {
    port: 5173,
    host: true,
    allowedHosts: ['.trycloudflare.com', 'localhost', '127.0.0.1'],
    proxy: {
      '/api': {
        target: process.env.VITE_BACKEND_URL || 'http://localhost:8787',
        changeOrigin: true,
        ws: true,
      },
    },
    hmr: {
      clientPort: 443, // Required when tunneling through cloudflared https tunnel
    },
  },
});
