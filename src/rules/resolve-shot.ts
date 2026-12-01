/**
 * 一杆的完整判定（03 §2.11.3 的执行顺序，顺序即规范，不可调换）。
 *
 *   fouls → assignGroups → evaluateContinuation → evaluateOutcome → grantBallInHand
 *
 * 唯一写入口：除本函数外，任何模块不得修改 group / turn / winner / pendingBallInHand。
 */

import { evaluateFouls } from './fouls'
import { evaluateOutcome } from './game-over'
import { assignGroups } from './groups'
import { respotEight } from './respot'
import { evaluateContinuation, nextTurnOf } from './turn'
import {
  otherPlayer,
  type GameState,
  type RuleBall,
  type ShotEvent,
  type ShotResolution,
  type ShotSnapshot,
  type ShotVerdict,
} from './types'

export function resolveShot(
  snapshot: ShotSnapshot,
  events: readonly ShotEvent[],
  state: GameState,
): ShotResolution {
  // 1–3. 犯规（F1/F2/F3 全量独立计算）
  const fouls = evaluateFouls(snapshot, events)
  const hasFoul = fouls.length > 0

  // 4. 定组（必须先于延续判定）
  const assigned = assignGroups(snapshot, events, hasFoul)

  // 6. 胜负（E0 短路 E1/E2）。先算它，只为知道终局后不再读 continueTurn/nextTurn
  const outcome = evaluateOutcome(snapshot, events, hasFoul)

  // 5. 延续（依赖第 4 步的输出）
  const continueTurn = outcome.terminal ? false : evaluateContinuation(snapshot, events, hasFoul, assigned)
  const nextTurn = outcome.terminal ? otherPlayer(snapshot.shooter) : nextTurnOf(snapshot, continueTurn)

  const notes: string[] = []
  if (assigned) notes.push('GROUP_ASSIGNED')

  // E0：黑 8 归位
  let respot: ShotVerdict['respot']
  let balls: readonly RuleBall[] = state.balls
  if (outcome.outcome === 'RESPOT_EIGHT') {
    const pocketed = new Set(events.filter((e) => e.type === 'BallPocketed').map((e) => e.ball))
    const r = respotEight(state.balls, pocketed)
    respot = { ball: 8, pos: r.pos }
    notes.push('E0_RESPOT')
    if (r.overflow) notes.push('RESPOT_OVERFLOW')
    balls = state.balls.map((b) => (b.id === 8 ? { ...b, p: r.pos, status: 'ON_TABLE' as const } : b))
  }

  const verdict: ShotVerdict = {
    fouls,
    groupAssignment: assigned,
    continueTurn,
    nextTurn,
    // 7. 授予自由球（= hasFoul，无条件；终局时其后果被 GAME_OVER 吸收）
    ballInHand: hasFoul,
    outcome: outcome.outcome,
    outcomeCode: outcome.outcomeCode,
    winner: outcome.winner,
    notes,
    ...(respot ? { respot } : {}),
  }

  const nextState: GameState = {
    balls,
    group: assigned ?? state.group,
    turn: outcome.terminal ? state.turn : nextTurn,
    isBreakShot: false,
    winner: outcome.winner,
    pendingBallInHand: hasFoul && !outcome.terminal,
    shotIndex: state.shotIndex + 1,
  }

  return { verdict, nextState }
}
