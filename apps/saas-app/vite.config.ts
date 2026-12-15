import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// The dashboard backend, which serves /api and /auth in the same origin as the web build.
const backendTarget = process.env.DASHBOARD_DEV_BACKEND ?? 'http://localhost:5180';

const proxyToBackend = {
  target: backendTarget,
  changeOrigin: true,
  secure: false,
  // The backend checks that state-changing requests come from its own origin.
  headers: { origin: new URL(backendTarget).origin },
};

// https://vitejs.dev/config/
export default defineConfig(() => {
  return {
  plugins: [react()],
  define: {
    'global': 'globalThis',
    'process.env': {},
  },
  optimizeDeps: {
    esbuildOptions: {
      define: {
        global: 'globalThis',
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': proxyToBackend,
      '/auth': proxyToBackend,
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-antd': ['antd', '@ant-design/icons'],
          'vendor-query': ['@tanstack/react-query', 'axios', 'zustand'],
        },
      },
    },
  },
  css: {
    preprocessorOptions: {
      scss: {
        api: 'modern-compiler',
      },
    },
  },
  };
});

