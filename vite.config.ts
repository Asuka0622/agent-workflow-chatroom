import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('@xyflow')) return 'xyflow-vendor';
          if (id.includes('lucide-react')) return 'lucide-vendor';
          if (/[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react-vendor';
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4310',
        // Preserve the browser-facing origin for manual preview request validation.
        changeOrigin: false,
      },
      '/mcp': {
        target: 'http://127.0.0.1:4310',
        changeOrigin: true,
      },
    },
  },
});
