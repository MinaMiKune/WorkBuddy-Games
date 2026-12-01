/**
 * 犯规判定（03 §2.2）：F1 / F2 / F3 **三类独立全量计算**，优先级只决定文案。
 *
 * 为什么不能"命中即止"：F4-02（已在打黑 8 但本杆犯规且黑 8 落袋）需要知道全部三类，
 * 写成短路就判不出"打黑 8 时犯规"，而那是判负的前提。
 */

import { groupOf } from './groups'
import { FOUL_MESSAGE_PRIORITY, type FoulCode, type ShotEvent, type ShotSnapshot } from './types'

export interface FirstContact {
  readonly obj: number
  readonly t: number
}

/** 事件流中第一条母球参与的 BallBallCollision（事件已按 t 单调排序） */
export function findFirstContact(events: readonly ShotEvent[]): FirstContact | null {
  for (const e of events) {
    if (e.type === 'BallBallCollision' && (e.a === 0 || e.b === 0)) {
      return { obj: e.a === 0 ? e.b : e.a, t: e.t }
    }
  }
  return null
}

export function evaluateFouls(snapshot: ShotSnapshot, events: readonly ShotEvent[]): FoulCode[] {
  const fouls = new Set<FoulCode>()

  // F1 母球落袋
  if (events.some((e) => e.type === 'BallPocketed' && e.ball === 0)) fouls.add('F1-01')

  const first = findFirstContact(events)
  if (first === null) {
    // F2-01 空杆。注意：F3 此时**必须跳过**——没有首触就没有"碰球之后"可言（03 §2.2）
    fouls.add('F2-01')
  } else {
    const obj = first.obj
    const legal =
      snapshot.groupOfShooter === 'OPEN'
        ? obj !== 8
        : snapshot.onEight
          ? obj === 8
          : groupOf(obj) === snapshot.groupOfShooter
    // 编号由「首触球是不是黑 8」决定，**不是**由「自己是否在打黑 8」决定（D-Q1）
    if (!legal) fouls.add(obj === 8 ? 'F2-03' : 'F2-02')

    // F3：首触之后，没有任何球碰库、也没有任何球落袋
    const satisfied = events.some(
      (e) => e.t > first.t && (e.type === 'BallRailContact' || e.type === 'BallPocketed'),
    )
    if (!satisfied) fouls.add('F3-01')
  }

  return FOUL_MESSAGE_PRIORITY.filter((f) => fouls.has(f))
}
