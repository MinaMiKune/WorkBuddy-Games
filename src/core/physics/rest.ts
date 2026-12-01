import { len } from '../math/vec2'
import type { PhysicsConfig, WorldState } from './types'

/**
 * 全静止判定（concept 附录 B / ADR-0002 §4）。
 *
 * 关键：低于阈值时**直接把速度与旋转置 0**。
 * 否则残余的微小速度会让 restSteps 永远归零 —— 画面早已不动，但状态机
 * 永远进不了 RESOLVING，玩家只能刷新页面（台球游戏最常见的致命 bug）。
 */
export function updateRest(world: WorldState, cfg: PhysicsConfig): boolean {
  for (const b of world.balls) {
    if (b.pocketed) continue
    if (len(b.vel) >= cfg.restSpeedEps) {
      world.restSteps = 0
      return false
    }
  }

  // 全部低于阈值 → 速度与角速度一起夹零（防"永不磨损的残余自旋"）
  for (const b of world.balls) {
    if (b.pocketed) continue
    b.vel.x = 0
    b.vel.y = 0
    b.wh.x = 0
    b.wh.y = 0
    b.ws = 0
  }

  world.restSteps += 1
  return world.restSteps >= cfg.restStepsRequired
}
