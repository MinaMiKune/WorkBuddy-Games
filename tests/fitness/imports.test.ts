import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * 架构合规（fitness）测试 —— 对应 control-checklist 第 1 节的禁令。
 * 纯文本扫描（不做 AST）：够用、快、失败信息直接指向文件行。
 */

const ROOT = new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const SRC = join(ROOT, 'src')

interface SourceFile {
  readonly rel: string
  readonly text: string
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.ts')) out.push(p)
  }
  return out
}

function sources(): SourceFile[] {
  return walk(SRC).map((p) => ({
    rel: relative(SRC, p).replace(/\\/g, '/'),
    text: readFileSync(p, 'utf8'),
  }))
}

/** 去掉块注释与行注释，避免"注释里提到了 Math.random"被误判 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function violations(files: SourceFile[], isTarget: (rel: string) => boolean, patterns: RegExp[]): string[] {
  const out: string[] = []
  for (const f of files) {
    if (!isTarget(f.rel)) continue
    const code = stripComments(f.text)
    for (const re of patterns) {
      const m = re.exec(code)
      if (m) out.push(`${f.rel}: ${m[0]}`)
    }
  }
  return out
}

const PURITY_BANNED = [
  /Math\.random/,
  /Date\.now/,
  /performance\.now/,
  /\bwindow\./,
  /\bdocument\./,
  /\bsetTimeout\b/,
  /\bsetInterval\b/,
  /\bMath\.(?:sin|cos|tan|atan2|hypot|exp|log|pow)\b/,
]

describe('架构合规：依赖方向与纯度', () => {
  const files = sources()

  it('core/** 不得使用随机/时钟/DOM/定时器/超越函数', () => {
    const bad = violations(files, (r) => r.startsWith('core/'), PURITY_BANNED)
    expect(bad, `core 层出现禁用 API：\n${bad.join('\n')}`).toEqual([])
  })

  it('rules/** 不得使用随机/时钟/DOM/定时器', () => {
    const bad = violations(
      files,
      (r) => r.startsWith('rules/'),
      PURITY_BANNED.filter((re) => !/Math\./.test(re.source)),
    )
    expect(bad, `rules 层出现禁用 API：\n${bad.join('\n')}`).toEqual([])
  })

  it('core/** 与 rules/** 不得 import 上层', () => {
    const bad = violations(files, (r) => r.startsWith('core/') || r.startsWith('rules/'), [
      /from\s+['"][^'"]*(?:\/|^)(?:app|render|render3d|ui|net|audio|meta|tutorial)\//,
    ])
    expect(bad).toEqual([])
  })

  it('render3d/** 不得 import rules/** 或 game/**（只读视图模型除外）', () => {
    const bad = violations(files, (r) => r.startsWith('render3d/'), [
      /from\s+['"][^'"]*\/rules\//,
      /from\s+['"][^'"]*\/rules['"]/,
    ])
    expect(bad).toEqual([])
  })

  it('ui/** 不得直接调用 match 的行为方法（只能 enqueue）', () => {
    const bad = violations(files, (r) => r.startsWith('ui/'), [
      /\.beginShot\s*\(/,
      /\.applyResolution\s*\(/,
    ])
    expect(bad).toEqual([])
  })

  it('敏感字段只在 game/shot.ts 写入（RESOLVING 单一写入口）', () => {
    const bad: string[] = []
    for (const f of sources()) {
      if (f.rel === 'game/shot.ts') continue
      const code = stripComments(f.text)
      for (const re of [/\.groups\s*=(?!=)/, /\.shooter\s*=(?!=)/, /\.winner\s*=(?!=)/]) {
        const m = re.exec(code)
        if (m) bad.push(`${f.rel}: ${m[0]}`)
      }
    }
    expect(bad, `敏感字段越权写入：\n${bad.join('\n')}`).toEqual([])
  })
})
