import { stepWorld } from './step'
import type { TableGeometry } from './sweep'
import type { PhysicsConfig, PhysicsEvent, WorldState } from './types'

export interface SimulateResult {
  readonly world: WorldState
  readonly events: readonly PhysicsEvent[]
  readonly steps: number
  readonly allAtRest: boolean
  /**
   * 整杆总模拟时长（秒）= world.time。
   * 音频在 `RESOLVING` 入口记下 `ctxT0`，用 `ctxT0 + event.t` 排程；
   * 这个字段用于**排程窗口校验**（确认所有 t 都落在 [0, duration] 内）。
   */
  readonly duration: number
}

/**
 * 同步跑完一杆（测试与重放专用）。
 *
 * **与生产路径等价性**（ADR-0002 §6）：用累加器"每帧 1/2/4 步"驱动与这里
 * 一次性跑完，必须得到逐位一致的结果。由 tests/unit/physics 的属性测试保证。
 *
 * 达到 maxStepsPerShot 仍未静止 = T_SHOT_MAX 强制停止。此时**必须已经把
 * 本步产生的 BallPocketed 事件收集进来**，否则规则层会少算一颗球。
 */
export function simulateShot(
  world: WorldState,
  cfg: PhysicsConfig,
  geom: TableGeometry,
): SimulateResult {
  const events: PhysicsEvent[] = []
  let steps = 0
  let allAtRest = false

  while (steps < cfg.maxStepsPerShot) {
    const r = stepWorld(world, cfg, geom)
    for (const e of r.events) events.push(e)
    steps += 1
    if (r.allAtRest) {
      allAtRest = true
      break
    }
  }

  return { world, events, steps, allAtRest, duration: world.time }
}
