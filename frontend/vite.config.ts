import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      // changeOrigin: false сохраняет Host браузера: origin-guard бэкенда
      // сравнивает его с Origin, иначе любой вход с 5173 отклоняется.
      '/api': { target: 'http://localhost:8080', changeOrigin: false },
      '/ws': { target: 'ws://localhost:8080', ws: true, changeOrigin: false },
      '/healthz': { target: 'http://localhost:8080', changeOrigin: false },
      '/readyz': { target: 'http://localhost:8080', changeOrigin: false },
    },
  },
})
