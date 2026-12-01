import type { Vec2 } from '../math/vec2'
import { toiCircleCircle, toiCircleEnterDisc, toiCircleSegment } from '../math/geom'
import type { RailId, SegmentCollider } from '../table/colliders'
import type { Pocket, PocketId } from '../table/pockets'
import type { PhysicsConfig, WorldState } from './types'

/** 与 GDD 契约3 的事件名对齐；数字只用于内部稳定排序 */
export const KIND_ORDER = {
  BallBallCollision: 0,
  BallRailContact: 1,
  BallPocketed: 2,
} as const

export type Candidate =
  | { readonly kind: 0; readonly t: number; readonly ia: number; readonly ib: number }
  | { readonly kind: 1; readonly t: number; readonly ball: number; readonly rail: RailId }
  | { readonly kind: 2; readonly t: number; readonly ball: number; readonly pocket: PocketId }

export interface TableGeometry {
  readonly cushions: readonly SegmentCollider[]
  readonly pockets: readonly Pocket[]
}

function aabb(minX: number, minY: number, maxX: number, maxY: number) {
  return { minX, minY, maxX, maxY }
}

function sweptAabb(p: Vec2, v: Vec2, dt: number, pad: number) {
  const x2 = p.x + v.x * dt
  const y2 = p.y + v.y * dt
  return aabb(
    Math.min(p.x, x2) - pad,
    Math.min(p.y, y2) - pad,
    Math.max(p.x, x2) + pad,
    Math.max(p.y, y2) + pad,
  )
}

function overlaps(
  a: ReturnType<typeof aabb>,
  b: ReturnType<typeof aabb>,
): boolean {
  return !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY)
}

/**
 * 收集本子步内的"首次接触"候选，按 (t, kind, ids) 稳定排序。
 *
 * 宽相（AABB）只做剪枝，不改变结果；窄相用精确 TOI。
 * 顺序固定是确定性要求：同一个 t 上多个事件时，靠 kind 与 id 升序决出唯一顺序。
 */
export function collectCandidates(
  world: WorldState,
  remaining: number,
  cfg: PhysicsConfig,
  geom: TableGeometry,
): Candidate[] {
  const out: Candidate[] = []
  const r = cfg.ballRadius
  const balls = world.balls

  // ── 球-球
  for (let i = 0; i < balls.length; i++) {
    const A = balls[i]
    if (!A || A.pocketed) continue
    const boxA = sweptAabb(A.pos, A.vel, remaining, r)
    for (let j = i + 1; j < balls.length; j++) {
      const B = balls[j]
      if (!B || B.pocketed) continue
      const boxB = sweptAabb(B.pos, B.vel, remaining, r)
      if (!overlaps(boxA, boxB)) continue
      const t = toiCircleCircle(A.pos, A.vel, B.pos, B.vel, r)
      if (t !== null && t <= remaining) out.push({ kind: 0, t, ia: i, ib: j })
    }
  }

  // ── 球-库（含袋唇圆头）
  for (let i = 0; i < balls.length; i++) {
    const A = balls[i]
    if (!A || A.pocketed) continue
    const boxA = sweptAabb(A.pos, A.vel, remaining, r)
    for (const seg of geom.cushions) {
      const segBox = aabb(
        Math.min(seg.a.x, seg.b.x) - r,
        Math.min(seg.a.y, seg.b.y) - r,
        Math.max(seg.a.x, seg.b.x) + r,
        Math.max(seg.a.y, seg.b.y) + r,
      )
      if (!overlaps(boxA, segBox)) continue
      const t = toiCircleSegment(A.pos, A.vel, seg.a, seg.b, r)
      if (t !== null && t <= remaining) out.push({ kind: 1, t, ball: i, rail: seg.id })
    }
  }
  // ── 入袋（圆形判定）。放在候选里按 TOI 参与排序：
  //    贴库滚向袋口的球不会被库边"弹走"（库边在该处已让位），
  //    也不会被越界兜底拉回（兜底在这一步之后）。
  for (let i = 0; i < balls.length; i++) {
    const A = balls[i]
    if (!A || A.pocketed) continue
    for (const p of geom.pockets) {
      const t = toiCircleEnterDisc(A.pos, A.vel, p.captureCenter, p.captureRadius)
      if (t !== null && t <= remaining) out.push({ kind: 2, t, ball: i, pocket: p.id })
    }
  }

  out.sort((x, y) => {
    if (x.t !== y.t) return x.t - y.t
    if (x.kind !== y.kind) return x.kind - y.kind
    if (x.kind === 0 && y.kind === 0) return x.ia - y.ia || x.ib - y.ib
    const xb = x.kind === 0 ? x.ia : x.ball
    const yb = y.kind === 0 ? y.ia : y.ball
    if (xb !== yb) return xb - yb
    // 同一颗球的 rail / pocket 事件：用 id 字符串定序，保证完全确定
    const xs = x.kind === 1 ? x.rail : x.kind === 2 ? x.pocket : ''
    const ys = y.kind === 1 ? y.rail : y.kind === 2 ? y.pocket : ''
    return xs < ys ? -1 : xs > ys ? 1 : 0
  })

  return out
}
