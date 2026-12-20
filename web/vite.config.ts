import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server proxies REST and WebSocket traffic to the API, as nginx does in production.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://localhost:4000',
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
});
