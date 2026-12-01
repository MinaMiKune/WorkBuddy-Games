/**
 * 胜负判定（03 §2.5 / §2.11.1–2.11.2）。命中即止，顺序即优先级。
 *
 * E0（开球杆黑 8 落袋）**必须短路** E1 与 E2：
 * 开球杆同时母球落袋 + 黑 8 落袋时，若先判 E2 会得出"首杆即负"——玩家什么都没做错。
 */

import { otherPlayer, type Outcome, type OutcomeCode, type PlayerId, type ShotEvent, type ShotSnapshot } from './types'

export interface OutcomeResult {
  readonly outcome: Outcome
  readonly outcomeCode: OutcomeCode | null
  readonly winner: PlayerId | null
  readonly terminal: boolean
}

export function evaluateOutcome(
  snapshot: ShotSnapshot,
  events: readonly ShotEvent[],
  hasFoul: boolean,
): OutcomeResult {
  const eightPocketed = events.some((e) => e.type === 'BallPocketed' && e.ball === 8)
  if (!eightPocketed) return { outcome: 'NONE', outcomeCode: null, winner: null, terminal: false }

  // E0：开球杆进黑 8 → 归位，不判胜负（特殊事件，不是犯规）
  if (snapshot.isBreakShot) {
    return { outcome: 'RESPOT_EIGHT', outcomeCode: 'E0-01', winner: null, terminal: false }
  }

  // F4-01：还没清完己方组，黑 8 落袋 → 负。
  // 快照里的 onEight 是**击球瞬间**的值，所以"同杆打进最后一颗己方球 + 黑 8"必然落在这里，
  // 不需要判断两颗球谁先落袋。
  if (!snapshot.onEight) {
    return { outcome: 'LOSE', outcomeCode: 'F4-01', winner: otherPlayer(snapshot.shooter), terminal: true }
  }

  // F4-02：已在打黑 8 但本杆犯规且黑 8 落袋 → 负
  if (hasFoul) {
    return { outcome: 'LOSE', outcomeCode: 'F4-02', winner: otherPlayer(snapshot.shooter), terminal: true }
  }

  // E1：合法打进黑 8 → 胜
  return { outcome: 'WIN', outcomeCode: 'E1-01', winner: snapshot.shooter, terminal: true }
}
