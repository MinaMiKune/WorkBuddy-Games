import type { Vec2 } from '../math/vec2'
import type { BallState, PhysicsConfig } from './types'

/**
 * 库边切向摩擦 + 侧塞耦合（GDD 01 §3）。
 *
 * 必须在**法向反弹之后**调用。切向分量不受法向反射影响，所以 `vt` 用反弹前后的值等价。
 *
 * ```
 * t  = (−n.y, n.x)
 * vt = v·t
 * u_t    = vt − r·ws              // 接触点切向滑移（负号来自接触点 rc = −r·n̂ 的推导）
 * Jt_max = μ_c · |vn| · (1 + e_c) // 库仑上界：摩擦冲量不得大于法向冲量的这个倍数
 * Jt     = clamp(−u_t, −Jt_max, +Jt_max)
 * v  += Jt·t ;  ws += −(5·Jt)/(2r)
 * ```
 *
 * 两个性质必须保持（有测试把守）：
 * 1. `ws = 0` 时 `Jt` 仍按 `−u_t` 作用 → 这是**库边不是镜面**的来源（切向会被磨掉一部分）；
 * 2. `Jt` 被 `Jt_max` 夹住 → 摩擦只耗能、不造能（P6 能量单调）。
 */
export function applyRailTangential(
  ball: BallState,
  normal: Vec2,
  vn: number,
  cfg: PhysicsConfig,
): void {
  const r = cfg.ballRadius
  const e = cfg.cushionRestitution
  const tx = -normal.y
  const ty = normal.x

  const vt = ball.vel.x * tx + ball.vel.y * ty
  const uT = vt - r * ball.ws

  const jMax = cfg.cushionFriction * Math.abs(vn) * (1 + e)
  let jt = -uT
  if (jt > jMax) jt = jMax
  else if (jt < -jMax) jt = -jMax

  ball.vel.x += tx * jt
  ball.vel.y += ty * jt
  ball.ws += (-(5 * jt)) / (2 * r)
}
