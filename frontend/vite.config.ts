/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'

import { requirePhotoBaseUrl } from './src/content/photoUrls.ts'

// Docker Compose points this at the backend service; natively it's localhost.
const apiProxyTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:8000'

// Local settings live in one file, at the repo root. Only VITE_ keys from it
// reach the bundle (Vite's default envPrefix).
const repoRoot = fileURLToPath(new URL('..', import.meta.url))

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  // Tests never read a developer's .env.
  const envDir = mode === 'test' ? false : repoRoot

  // A build with a forgotten or mistyped setting fails here, not on the site.
  if (command === 'build') {
    requirePhotoBaseUrl(loadEnv(mode, envDir, 'VITE_').VITE_PHOTO_BASE_URL)
  }

  return {
    envDir,
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    server: {
      port: 3000,
      strictPort: true,
      host: true,
      proxy: {
        '/api': apiProxyTarget,
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      // Nor a value exported in the developer's shell.
      env: { VITE_PHOTO_BASE_URL: 'none' },
    },
  }
})
