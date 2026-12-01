import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')

/**
 * 零运行时依赖 —— ADR-0004 v2 白名单。
 * v1 是"dependencies 必须为空"；CR-01 后 three 进白名单，其余仍禁止。
 */
const RUNTIME_WHITELIST = new Set(['three'])

describe('构建基线', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }

  it('dependencies 键集合 ⊆ 白名单', () => {
    const extra = Object.keys(pkg.dependencies ?? {}).filter((k) => !RUNTIME_WHITELIST.has(k))
    expect(extra, `出现白名单外的运行时依赖：${extra.join(', ')}`).toEqual([])
  })

  it('three 已在白名单内且确实声明', () => {
    expect(pkg.dependencies?.['three']).toBeTruthy()
  })

  it('devDependencies 只允许 vite / typescript / vitest 系', () => {
    const allowed = /^(vite|typescript|vitest|@vitest\/|@types\/)/;
    const extra = Object.keys(pkg.devDependencies ?? {}).filter((k) => !allowed.test(k))
    expect(extra).toEqual([])
  })
})
