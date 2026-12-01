/**
 * 文档一致性验收（`U-MSG-03` / `U-MSG-04` / `U-MSG-05`）——把「文案表」从人工走查变成可执行检查。
 *
 * 覆盖的三条 GDD 验收：
 *  - 05 §8 U-3：每条文案 ≤ 16 字
 *  - 05 §8 U-4：键集合双向相等（03 §2.10 + 04 产出 ⟷ 05 §4.5）
 *  - 05 §8 U-5：每条犯规文案的键与 03 §2.10 编号逐字相同
 *
 * 计数口径以 05 §4.5 的**明文规定**为准：玩法键 **18 = 13 有音频 + 5 无音频**；
 * 系统提示键（`NET_*` / `CAM_*` / `AIM_*`）不计入音频矩阵。
 * 用 14/4 之类的错误基数写脚本会报两个假失败——本文件的常量就是为了防止这件事。
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** 05 §4.5.1 的 18 个玩法键（顺序即文档顺序） */
const GAMEPLAY_KEYS = [
  'F1-01',
  'F2-01',
  'F2-02',
  'F2-03',
  'F3-01',
  'F4-01',
  'F4-02',
  'E1-01',
  'E0-01',
  'GROUP_SOLIDS',
  'GROUP_STRIPES',
  'BIH_GRANTED',
  'PLACE_INVALID',
  'TURN_YOU',
  'TURN_OPPONENT',
  'TURN_AI_THINKING',
  'BREAK_MIN_POWER',
  'ON_EIGHT',
] as const

/** 有意不出声的 5 个（其余 13 个必须有音） */
const SILENT_KEYS = ['BIH_GRANTED', 'PLACE_INVALID', 'TURN_AI_THINKING', 'BREAK_MIN_POWER', 'ON_EIGHT'] as const

/** 03 §2.10 编号表里的 9 个代码 */
const GDD03_CODES = [
  'F1-01',
  'F2-01',
  'F2-02',
  'F2-03',
  'F3-01',
  'F4-01',
  'F4-02',
  'E0-01',
  'E1-01',
] as const

interface Row {
  key: string
  text: string
  audio: string // 原始单元格（§4.5.2 的表格没有此列）
  cols: string[]
}

function sliceSection(doc: string, startMark: string, endMark: string): string {
  const a = doc.indexOf(startMark)
  if (a < 0) throw new Error(`找不到章节标记：${startMark}`)
  const b = doc.indexOf(endMark, a + startMark.length)
  if (b < 0) throw new Error(`找不到章节结束标记：${endMark}`)
  return doc.slice(a + startMark.length, b)
}

function parseTable(block: string): Row[] {
  const rows: Row[] = []
  for (const line of block.split(/\r?\n/)) {
    const t = line.trim()
    if (!t.startsWith('|')) continue
    const cols = t.split('|').map((c) => c.trim())
    // 形如 ['', '#', '键', ...] → 去掉首尾空串
    const cells = cols.slice(1, -1)
    if (cells.length < 3) continue
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue // 分隔行
    if (cells[0] === '#' || cells[0] === '键') continue // 表头
    // §4.5.1 有 7 列（# 键 场景 文案 层 图标 音频），§4.5.2 有 4 列（键 场景 文案 层）
    const withIndex = /^\d+$/.test(cells[0] ?? '')
    const key = (withIndex ? cells[1] : cells[0]) ?? ''
    const text = (withIndex ? cells[3] : cells[2]) ?? ''
    const audio = withIndex ? (cells[6] ?? '') : ''
    rows.push({ key: key.replace(/`/g, ''), text, audio, cols: cells })
  }
  return rows
}

const doc05 = read('../../design/gdd/05-hud-and-ux.md')
const doc03 = read('../../design/gdd/03-rules-engine.md')
const gameplay = parseTable(sliceSection(doc05, '#### 4.5.1', '#### 4.5.2'))
const system = parseTable(sliceSection(doc05, '#### 4.5.2', '### 4.6'))

const stripQuotes = (s: string): string => s.replace(/[「」]/g, '').trim()

describe('U-MSG-04 · 文案键集合（基数 18）', () => {
  it('05 §4.5.1 恰好 18 个玩法键', () => {
    expect(gameplay).toHaveLength(18)
    expect(gameplay.map((r) => r.key)).toEqual([...GAMEPLAY_KEYS])
  })

  it('音频拆分是 13 有声 + 5 静音（不是 14/4）', () => {
    const silent = gameplay.filter((r) => r.audio.includes('✘')).map((r) => r.key)
    const voiced = gameplay.filter((r) => r.audio.includes('✔')).map((r) => r.key)
    expect(voiced).toHaveLength(13)
    expect(silent.sort()).toEqual([...SILENT_KEYS].sort())
  })

  it('系统提示键与玩法键不相交（NET_/CAM_/AIM_ 不计入音频矩阵）', () => {
    expect(system.length).toBeGreaterThan(0)
    const gameplayKeys = new Set(gameplay.map((r) => r.key))
    for (const r of system) expect(gameplayKeys.has(r.key)).toBe(false)
    // 系统键应全部是 NET_/CAM_/AIM_ 前缀
    for (const r of system) expect(r.key).toMatch(/^(NET_|CAM_|AIM_)/)
  })
})

describe('U-MSG-05 · 与 03 §2.10 编号逐字一致', () => {
  it('03 §2.10 的 9 个代码全部在 05 文案表里', () => {
    const keys = new Set(gameplay.map((r) => r.key))
    for (const code of GDD03_CODES) expect(keys.has(code)).toBe(true)
  })

  it('05 里的 5 个 F 键与 03 的 5 个犯规编号完全一致', () => {
    const fIn05 = gameplay
      .map((r) => r.key)
      .filter((k) => /^F\d-\d\d$/.test(k))
      .sort()
    const gdd03Fouls = doc03
      .slice(doc03.indexOf('### 2.10 编号表'), doc03.indexOf('### 2.11'))
      .match(/`F\d-\d\d`/g)!
      .map((s) => s.replace(/`/g, ''))
    expect(fIn05).toEqual([...new Set(gdd03Fouls)].sort())
  })
})

describe('U-MSG-03 · 文案长度与书写规范', () => {
  it('每条玩法文案 ≤ 16 字', () => {
    const tooLong = gameplay
      .map((r) => ({ key: r.key, len: [...stripQuotes(r.text)].length, text: stripQuotes(r.text) }))
      .filter((x) => x.len > 16)
    expect(tooLong).toEqual([])
  })

  it('每条系统提示文案 ≤ 16 字（05 §4.5 书写规范：短句、不用术语）', () => {
    const tooLong = system
      .map((r) => ({ key: r.key, len: [...stripQuotes(r.text)].length }))
      .filter((x) => x.len > 16)
    expect(tooLong).toEqual([])
  })

  it('句末不加句号（05 §4.5 书写规范）', () => {
    for (const r of [...gameplay, ...system]) {
      const t = stripQuotes(r.text)
      expect(t.endsWith('。')).toBe(false)
      expect(t.endsWith('.')).toBe(false)
    }
  })

  it('文案非空且不含未替换的占位符', () => {
    for (const r of [...gameplay, ...system]) {
      const t = stripQuotes(r.text)
      expect(t.length).toBeGreaterThan(0)
      expect(t).not.toMatch(/\$\{|TODO|TBD|<[^>]+>/)
    }
  })
})
