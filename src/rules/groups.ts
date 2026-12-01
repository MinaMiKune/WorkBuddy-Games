/**
 * 球组归属与定组（03 §2.3 / §2.11.3 四分支）。
 */

import { otherGroup, type Group, type ShotEvent, type ShotSnapshot } from './types'

/** 0 = 母球、8 = 黑 8，都返回 null（D-Q14：不得返回 STRIPES） */
export function groupOf(ballId: number): Group | null {
  if (ballId >= 1 && ballId <= 7) return 'SOLIDS'
  if (ballId >= 9 && ballId <= 15) return 'STRIPES'
  return null
}

/**
 * 定组。返回 `[Group, Group]`（下标 = 玩家号），或 null（不定组）。
 *
 * 四个分支（顺序即规范）：
 *  1. 非 OPEN 台面 → 不定组（已经定过了）
 *  2. 开球杆 → 永不分配
 *  3. 犯规杆 → 不分配
 *  4. 无合法落袋 → 不分配；否则取**落袋时间最早**的那颗（同 t 取球号小者）
 */
export function assignGroups(
  snapshot: ShotSnapshot,
  events: readonly ShotEvent[],
  hasFoul: boolean,
): [Group, Group] | null {
  if (snapshot.groupOfShooter !== 'OPEN') return null
  if (snapshot.isBreakShot) return null
  if (hasFoul) return null

  const pocketed = events
    .filter(
      (e): e is Extract<ShotEvent, { type: 'BallPocketed' }> =>
        e.type === 'BallPocketed' && e.ball !== 0 && e.ball !== 8,
    )
    .slice()
    .sort((x, y) => (x.t !== y.t ? x.t - y.t : x.ball - y.ball))

  const first = pocketed[0]
  if (first === undefined) return null
  const g = groupOf(first.ball)
  if (g === null) return null
  return snapshot.shooter === 0 ? [g, otherGroup(g)] : [otherGroup(g), g]
}
