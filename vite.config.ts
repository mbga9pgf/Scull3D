import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base ensures both Electron desktop file:// loading and remote subpath web hosting work seamlessly
  base: './',
  server: {
    port: 5173,
    host: '0.0.0.0',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 800,
  },
});
