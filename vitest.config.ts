import { defineConfig } from 'vitest/config'

// core / rules 不需要 DOM，默认 node 环境（ADR-0006：全套测试目标 < 5s）
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    reporters: 'default',
  },
})
