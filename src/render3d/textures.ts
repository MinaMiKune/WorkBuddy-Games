/**
 * 全部贴图**程序生成**（canvas → CanvasTexture），零外部资源、零下载、零授权风险。
 *
 * 关键约束（art-bible §15，防止 shader 重编译）：
 *  - **实色球也必须贴图**（一张纯色 + 号码盘的 equirect），否则实色与条纹球的
 *    `USE_MAP` 不同 → 2 个 program → 首帧之后还会再卡一次。
 *  - 号码**双面印**（相隔 180° 经度）：球滚动后若只印一面，玩家会看到一颗没号码的球。
 */

import * as THREE from 'three'

export const BALL_COLORS: readonly string[] = [
  '#f2ede2', // 0 母球
  '#e8b40a', // 1 黄
  '#1a4fa0', // 2 蓝
  '#c02418', // 3 红
  '#6a2a80', // 4 紫
  '#e06010', // 5 橙
  '#1a6a3a', // 6 绿
  '#7a2018', // 7 栗
  '#141414', // 8 黑
  '#e8b40a', // 9
  '#1a4fa0', // 10
  '#c02418', // 11
  '#6a2a80', // 12
  '#e06010', // 13
  '#1a6a3a', // 14
  '#7a2018', // 15
]

const TEX_W = 512
const TEX_H = 256

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('[textures] 2d context unavailable')
  return [c, ctx]
}

/**
 * 球体 equirect 贴图。
 * 条纹球（9–15）= 白底 + 环向色带 + 色带上的白色号码盘。
 * 实色球 = 纯色底 + 白色号码盘。母球 = 纯白。
 */
export function makeBallTexture(ballId: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(TEX_W, TEX_H)
  const base = BALL_COLORS[ballId] ?? '#ffffff'
  const striped = ballId >= 9

  ctx.fillStyle = striped ? '#f2ede2' : base
  ctx.fillRect(0, 0, TEX_W, TEX_H)

  if (striped) {
    // 环向色带：v ∈ [0.30, 0.70]
    ctx.fillStyle = base
    ctx.fillRect(0, TEX_H * 0.3, TEX_W, TEX_H * 0.4)
  }

  if (ballId !== 0) {
    // 双面号码：u = 0.25 与 u = 0.75（对径）。不放在 u=0，避免被贴图边缘切开
    for (const u of [0.25, 0.75]) {
      const cx = TEX_W * u
      const cy = TEX_H * 0.5
      const r = 52
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      ctx.fillStyle = '#f6f2e8'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'
      ctx.stroke()

      ctx.fillStyle = '#12141a'
      ctx.font = `bold ${ballId > 9 ? 48 : 56}px "Arial", "Helvetica", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(ballId), cx, cy + 3)
    }
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

/** 台呢：暗绿 + 细噪点（绒毛感），可平铺 */
export function makeFeltTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256)
  ctx.fillStyle = '#1c4536'
  ctx.fillRect(0, 0, 256, 256)
  const img = ctx.getImageData(0, 0, 256, 256)
  let seed = 1234567
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 0xffffffff
  }
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 14
    img.data[i] = Math.max(0, Math.min(255, (img.data[i] ?? 0) + n))
    img.data[i + 1] = Math.max(0, Math.min(255, (img.data[i + 1] ?? 0) + n))
    img.data[i + 2] = Math.max(0, Math.min(255, (img.data[i + 2] ?? 0) + n))
  }
  ctx.putImageData(img, 0, 0)
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(6, 3)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** 胡桃木框：深色底 + 木纹 streak */
export function makeWoodTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256)
  ctx.fillStyle = '#3a2417'
  ctx.fillRect(0, 0, 256, 256)
  let seed = 98765
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 0xffffffff
  }
  for (let i = 0; i < 90; i += 1) {
    const y = rnd() * 256
    ctx.strokeStyle = `rgba(${20 + rnd() * 40},${12 + rnd() * 22},${6 + rnd() * 14},${0.25 + rnd() * 0.4})`
    ctx.lineWidth = 0.5 + rnd() * 2.5
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.bezierCurveTo(80, y + (rnd() - 0.5) * 12, 170, y + (rnd() - 0.5) * 12, 256, y + (rnd() - 0.5) * 8)
    ctx.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}
