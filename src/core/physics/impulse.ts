import type { SegmentCollider } from '../table/colliders'
import { applyRailTangential } from './spin'
import type { PhysicsConfig, PhysicsEvent, WorldState } from './types'
import { ballAt } from './types'

/**
 * 球-球：等质量、法向冲量 + 恢复系数。
 *
 * **不施加切向冲量**（GDD 01 §3：球-球无摩擦 → 无 throw），也**不注入旋转**。
 * 高杆/低杆的跟进与回拉由 `applyTraction` 的滑动相自然产生：
 * 碰撞后 vel 骤降而 wh 不变 → u_floor 反向 → 滑动相把 wh 的残余灌回 vel。
 * 这比"碰撞时按系数加一截速度"更真实，也少一个需要调参的旋钮。
 */
export function resolveBallBall(
  world: WorldState,
  ia: number,
  ib: number,
  tAbs: number,
  cfg: PhysicsConfig,
  out: PhysicsEvent[],
): void {
  const A = ballAt(world, ia)
  const B = ballAt(world, ib)

  let nx = B.pos.x - A.pos.x
  let ny = B.pos.y - A.pos.y
  const d = Math.sqrt(nx * nx + ny * ny)
  if (d === 0) {
    nx = 1
    ny = 0
  } else {
    nx /= d
    ny /= d
  }

  const rvx = B.vel.x - A.vel.x
  const rvy = B.vel.y - A.vel.y
  const vn = rvx * nx + rvy * ny
  if (vn >= 0) return // 已分离（相切不接近）

  const e = cfg.ballRestitution
  const j = (-(1 + e) * vn) / 2

  A.vel.x -= nx * j
  A.vel.y -= ny * j
  B.vel.x += nx * j
  B.vel.y += ny * j

  out.push({
    type: 'BallBallCollision',
    a: Math.min(ia, ib),
    b: Math.max(ia, ib),
    t: tAbs,
    vRel: -vn,
  })
}

/** 球-库（含袋唇圆头）：法向反弹 + 切向摩擦与侧塞耦合 */
export function resolveBallRail(
  world: WorldState,
  ballIdx: number,
  seg: SegmentCollider,
  tAbs: number,
  cfg: PhysicsConfig,
  out: PhysicsEvent[],
): void {
  const b = ballAt(world, ballIdx)
  const n = seg.normal
  const vn = b.vel.x * n.x + b.vel.y * n.y
  if (vn >= 0) return // 已离开库面

  // 1) 法向反弹
  const e = cfg.cushionRestitution
  b.vel.x -= n.x * (1 + e) * vn
  b.vel.y -= n.y * (1 + e) * vn

  // 2) 切向摩擦 + 侧塞（库仑夹住，只耗能不造能）
  applyRailTangential(b, n, vn, cfg)

  // EVT-2：vN = 砸库的法向力度（接近为正）
  out.push({ type: 'BallRailContact', ball: ballIdx, rail: seg.id, t: tAbs, vN: -vn })
}
