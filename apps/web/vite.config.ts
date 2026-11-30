import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // En desarrollo la API corre aparte (pnpm dev): Vite le reenvía las llamadas.
  // En producción la propia API sirve este build, así que todo es el mismo origen.
  server: {
    proxy: { '/api': 'http://localhost:3000' },
  },
});
