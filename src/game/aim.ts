/**
 * 瞄准辅助（GDD 02 §2.4）：**纯 2D 解析几何**，与渲染层无关。
 *
 * 3D 层只负责把结果画出来。瞄准精度不依赖渲染 —— 这是"看到的几何就是结果"的实现方式。
 */

import { BALL_R } from '../core/table/constants'
import type { Point } from '../rules/types'

export interface AimTarget {
  /** 被瞄准的目标球 id */
  readonly ball: number
  /** 母球与目标球球心连线方向（目标球被击出后的理论方向） */
  readonly objectDir: Point
  /** 幽灵球位置（母球与目标球刚好接触时母球的球心） */
  readonly ghost: Point
  /** 目标球球心 */
  readonly objectPos: Point
  /** 切角余弦：1 = 正撞，0 = 90° 极限薄球 */
  readonly cutCos: number
}

export interface AimInput {
  readonly cue: Point
  /** 单位方向 */
  readonly dir: Point
  readonly balls: readonly { readonly id: number; readonly p: Point; readonly status: string }[]
}

/** 射线与半径 2r 的圆求交（母球扫掠体 = 目标球半径 + 母球半径） */
export function computeAim(input: AimInput): AimTarget | null {
  const { cue, dir } = input
  let best: { d: number; id: number; p: Point } | null = null

  for (const b of input.balls) {
    if (b.id === 0 || b.status !== 'ON_TABLE') continue
    const ox = b.p.x - cue.x
    const oy = b.p.y - cue.y
    const proj = ox * dir.x + oy * dir.y
    if (proj <= 0) continue // 在身后
    const perp2 = ox * ox + oy * oy - proj * proj
    const rr = 2 * BALL_R
    if (perp2 > rr * rr) continue // 打不中
    const d = proj - Math.sqrt(rr * rr - perp2)
    if (d < 0) continue
    if (best === null || d < best.d) best = { d, id: b.id, p: b.p }
  }

  if (best === null) return null
  const ghost = { x: cue.x + dir.x * best.d, y: cue.y + dir.y * best.d }
  const ox = best.p.x - ghost.x
  const oy = best.p.y - ghost.y
  const len = Math.sqrt(ox * ox + oy * oy) || 1
  // 切角：目标球被击出方向与母球入射方向的夹角余弦
  const cutCos = (ox * dir.x + oy * dir.y) / len
  return {
    ball: best.id,
    objectDir: { x: ox / len, y: oy / len },
    ghost,
    objectPos: best.p,
    cutCos,
  }
}
