/**
 * 回合延续（03 §2.4 / §2.9）。
 *
 * **必须在 assignGroups 之后调用**：本函数的核心问题是「本杆有没有合法打进**己方球**」，
 * 而"己方球"在定组之前并不存在。顺序反了，OPEN 台面恒返回 false，玩家永远拿不到连击——
 * 这个 bug 不崩溃，只表现为"手感不对"，极难定位。
 */

import { groupOf } from './groups'
import { otherPlayer, type Group, type PlayerId, type ShotEvent, type ShotSnapshot } from './types'

export function evaluateContinuation(
  snapshot: ShotSnapshot,
  events: readonly ShotEvent[],
  hasFoul: boolean,
  assigned: readonly [Group, Group] | null,
): boolean {
  if (hasFoul) return false // 犯规一律换手

  // 开球杆不走球组逻辑：进了 ≥1 颗非 8 号目标球即继续（03 §2.9 末行）
  if (snapshot.isBreakShot) {
    return events.some((e) => e.type === 'BallPocketed' && e.ball !== 0 && e.ball !== 8)
  }

  const g: Group | null = assigned
    ? assigned[snapshot.shooter]
    : snapshot.groupOfShooter === 'OPEN'
      ? null
      : snapshot.groupOfShooter
  if (g === null) return false // OPEN 且未定组 → 不存在"己方球"

  return events.some((e) => e.type === 'BallPocketed' && groupOf(e.ball) === g)
}

export function nextTurnOf(snapshot: ShotSnapshot, continueTurn: boolean): PlayerId {
  return continueTurn ? snapshot.shooter : otherPlayer(snapshot.shooter)
}
