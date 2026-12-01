#!/usr/bin/env node
/**
 * 体积守门（ADR-0004 v2 / 差异清单 §5）
 * - 首屏合计 gzip ≤ 600KB（three + 自研代码 + CSS）
 * - JS 文件数 ≤ 4，CSS ≤ 1（防止打包意外炸成几十个 chunk）
 * 失败时打印按文件摊开的体积表。
 */
import { gzipSync } from 'node:zlib'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'

const DIST = 'dist'
const BUDGET_GZ = 600 * 1024
const MAX_JS = 4
const MAX_CSS = 1

if (!existsSync(DIST)) {
  console.error('[size] dist/ 不存在，先跑 npm run build')
  process.exit(1)
}

const files = []
;(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else files.push(p)
  }
})(DIST)

const wanted = files.filter((f) => ['.js', '.mjs', '.css'].includes(extname(f)))
if (wanted.length === 0) {
  console.error('[size] dist/ 下没有 js/css，构建产物异常')
  process.exit(1)
}

let total = 0
const rows = []
for (const f of wanted) {
  const raw = readFileSync(f)
  const gz = gzipSync(raw, { level: 9 }).length
  total += gz
  rows.push({ file: f, raw: raw.length, gz })
}

rows.sort((a, b) => b.gz - a.gz)
console.log('[size] 文件摊开（gzip）：')
for (const r of rows) {
  console.log(`  ${(r.gz / 1024).toFixed(1).padStart(8)} KB gz  ${(r.raw / 1024).toFixed(1).padStart(8)} KB raw  ${r.file}`)
}
console.log(`[size] 合计 ${(total / 1024).toFixed(1)} KB gz / 预算 ${(BUDGET_GZ / 1024).toFixed(0)} KB`)

const jsCount = wanted.filter((f) => extname(f) !== '.css').length
const cssCount = wanted.filter((f) => extname(f) === '.css').length

let failed = false
if (total > BUDGET_GZ) {
  console.error(`[size] ✗ 超预算 ${((total - BUDGET_GZ) / 1024).toFixed(1)} KB`)
  failed = true
}
if (jsCount > MAX_JS) {
  console.error(`[size] ✗ JS 文件数 ${jsCount} > ${MAX_JS}`)
  failed = true
}
if (cssCount > MAX_CSS) {
  console.error(`[size] ✗ CSS 文件数 ${cssCount} > ${MAX_CSS}`)
  failed = true
}
if (failed) process.exit(1)
console.log('[size] ✓ 通过')
