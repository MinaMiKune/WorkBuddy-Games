import type { Vec2 } from './vec2'
import { dot, sub, perp, len, lenSq, addScaled } from './vec2'

/**
 * 几何与"扫掠首次接触时间（TOI）"求解。
 *
 * 全部只用 `+ - * /` 与 `Math.sqrt`（IEEE 精确），**不使用 sin/cos/atan2/hypot**
 * —— 超越函数在不同引擎的尾数不一致，会破坏"重放 100 次位级一致"（ADR-0002 §12）。
 *
 * TOI 约定的返回值为 `number | null`：
 *  - `null` = 在本步内不会发生"接近式"接触
 *  - `0`    = 已经有接触/重叠且仍在接近
 */

const EPS = 1e-12

/** 点到线段最近点（闭区间） */
export function segmentClosestPoint(a: Vec2, b: Vec2, p: Vec2): Vec2 {
  const ab = sub(b, a)
  const l2 = lenSq(ab)
  if (l2 <= 0) return a
  let u = dot(sub(p, a), ab) / l2
  u = u < 0 ? 0 : u > 1 ? 1 : u
  return addScaled(a, ab, u)
}

export function pointSegmentDistance(a: Vec2, b: Vec2, p: Vec2): number {
  const q = segmentClosestPoint(a, b, p)
  return len(sub(p, q))
}

/** 有符号距离：正侧 = 逆时针法线方向 */
export function signedDistanceToLine(a: Vec2, b: Vec2, p: Vec2): number {
  const ab = sub(b, a)
  const l = len(ab)
  if (l <= 0) return len(sub(p, a))
  const n = perp(ab)
  return dot(sub(p, a), n) / l
}

/** 动点 p+t·v 与静点 e 半径 r 的首次接触 */
function toiPointPoint(p: Vec2, v: Vec2, e: Vec2, r: number): number | null {
  const d = sub(p, e)
  const a = lenSq(v)
  if (a <= EPS) return null
  const b = dot(d, v)
  if (b >= 0) return null // 正在远离（或相切不接近）
  const c = lenSq(d) - r * r
  const disc = b * b - a * c
  if (disc < 0) return null
  const t = (-b - Math.sqrt(disc)) / a
  if (t < -1e-9) return null
  return t < 0 ? 0 : t
}

/**
 * 两个运动圆（半径均为 r）的首次接触。
 * 解 |Δp + Δv·t| = 2r。
 */
export function toiCircleCircle(p1: Vec2, v1: Vec2, p2: Vec2, v2: Vec2, r: number): number | null {
  const d = sub(p2, p1)
  const dv = sub(v2, v1)
  const a = lenSq(dv)
  if (a <= EPS) return null
  const b = dot(d, dv) // (d²)'/2，b<0 表示接近
  if (b >= 0) return null
  const R = 2 * r
  const c = lenSq(d) - R * R
  const disc = b * b - a * c
  if (disc < 0) return null
  const t = (-b - Math.sqrt(disc)) / a
  if (t < -1e-9) return null
  return t < 0 ? 0 : t
}

/**
 * 运动圆 vs **线段**（库边/袋唇）的首次接触。
 * 线段是"胶囊"语义：两端点按半径 r 的圆头处理 —— 袋唇的圆角由此自然产生，
 * 无需额外的 jaw 线段（见 architecture.md §5.3 的修正）。
 */
export function toiCircleSegment(p: Vec2, v: Vec2, a: Vec2, b: Vec2, r: number): number | null {
  let best: number | null = toiPointPoint(p, v, a, r)
  const tb = toiPointPoint(p, v, b, r)
  if (tb !== null && (best === null || tb < best)) best = tb

  const ab = sub(b, a)
  const l = len(ab)
  if (l > EPS) {
    const n = perp(ab)
    // 单位法线方向的投影
    const s0 = dot(sub(p, a), n) / l
    const sv = dot(v, n) / l
    if (sv !== 0) {
      const target = s0 >= 0 ? r : -r
      const t = (target - s0) / sv
      if (t > 0 && (best === null || t < best)) {
        const q = addScaled(p, v, t)
        const u = dot(sub(q, a), ab) / (l * l)
        if (u >= 0 && u <= 1) best = t
      }
    }
  }
  return best
}

/**
 * 运动圆心**进入**静圆（袋口捕获圆）的首次时刻。
 * 已经在圆内 → 0（立即入袋）。
 */
export function toiCircleEnterDisc(p: Vec2, v: Vec2, c: Vec2, R: number): number | null {
  const d = sub(p, c)
  const d2 = lenSq(d)
  if (d2 < R * R) return 0
  const a = lenSq(v)
  if (a <= EPS) return null
  const b = dot(d, v)
  if (b >= 0) return null // 远离袋心
  const disc = b * b - a * (d2 - R * R)
  if (disc < 0) return null
  const t = (-b - Math.sqrt(disc)) / a
  if (t < -1e-9) return null
  return t < 0 ? 0 : t
}
