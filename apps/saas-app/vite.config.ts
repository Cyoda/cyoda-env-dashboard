import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// The backend owns sign-in and talks to cyoda-go, so every build and dev
// server is in cyoda-go mode whatever an old .env file says. Vite's loadEnv
// lets variables already in process.env win over .env files, so this holds.
process.env.VITE_FEATURE_FLAG_IS_CYODA_GO = 'true';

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
    // Exclude local packages from pre-bundling to enable HMR for SCSS
    exclude: [
      '@cyoda/ui-lib-react',
      '@cyoda/http-api-react',
      '@cyoda/cyoda-sass-react',
      '@cyoda/statemachine-react',
    ],
    esbuildOptions: {
      define: {
        global: 'globalThis',
      },
    },
  },
  resolve: {
    // The app and its packages must share one React Router. With two copies in
    // the build, the packages' screens don't find the app's <BrowserRouter> and fail.
    dedupe: ['react-router', 'react-router-dom'],
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@cyoda/ui-lib-react': path.resolve(__dirname, '../../packages/ui-lib-react/src'),
      '@cyoda/http-api-react': path.resolve(__dirname, '../../packages/http-api-react/src'),
      '@cyoda/cyoda-sass-react': path.resolve(__dirname, '../../packages/cyoda-sass-react/src'),
      '@cyoda/statemachine-react': path.resolve(__dirname, '../../packages/statemachine-react/src'),
    },
  },
  server: {
    port: 5173,
    watch: {
      // Watch files in linked packages for changes
      ignored: ['!**/node_modules/@cyoda/**'],
    },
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

