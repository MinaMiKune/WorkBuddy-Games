import { KIND_ORDER } from './sweep'
import type { PhysicsEvent } from './types'

/**
 * 事件稳定排序（冻结契约，ADR-0003 §3）。
 * 规则层拿到的数组一定**已经排好序**，规则层不得再排。
 *
 * 排序键：(t, 类别优先级, 球 id 升序, 库边/袋口 id)
 * 类别优先级：BallBallCollision < BallRailContact < BallPocketed
 */
export function sortEvents(events: PhysicsEvent[]): PhysicsEvent[] {
  return events.sort((x, y) => {
    if (x.t !== y.t) return x.t - y.t
    const kx = KIND_ORDER[x.type]
    const ky = KIND_ORDER[y.type]
    if (kx !== ky) return kx - ky
    const ix = x.type === 'BallBallCollision' ? x.a : x.ball
    const iy = y.type === 'BallBallCollision' ? y.a : y.ball
    if (ix !== iy) return ix - iy
    const sx = x.type === 'BallRailContact' ? x.rail : x.type === 'BallPocketed' ? x.pocket : ''
    const sy = y.type === 'BallRailContact' ? y.rail : y.type === 'BallPocketed' ? y.pocket : ''
    return sx < sy ? -1 : sx > sy ? 1 : 0
  })
}
