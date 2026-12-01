import { defineConfig } from 'vite'

// ADR-0004 v2：base 由环境变量注入，禁止写死仓库名（GitHub Pages 子路径）
export default defineConfig({
  base: process.env['BASE_PATH'] ?? '/',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    sourcemap: false,
    rollupOptions: { output: { manualChunks: undefined } },
  },
})
