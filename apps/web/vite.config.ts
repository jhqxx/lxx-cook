import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { DEFAULT_API_BASE, DEFAULT_PROXY_PATH } from './src/api/constants.ts'

function createProxy(target: string) {
  return {
    [DEFAULT_PROXY_PATH]: {
      target,
      changeOrigin: true,
      secure: true,
      rewrite: (path: string) =>
        path.replace(new RegExp(`^${DEFAULT_PROXY_PATH}`), ''),
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxyTarget = env.VITE_API_BASE?.trim() || DEFAULT_API_BASE

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: createProxy(proxyTarget),
    },
    preview: {
      port: 4173,
      proxy: createProxy(proxyTarget),
    },
  }
})
