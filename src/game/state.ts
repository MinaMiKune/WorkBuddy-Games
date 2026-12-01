import type { GameState, RuleBall } from '../rules/types'

/** 对局阶段。AI_THINKING 是 AIMING 的子状态（由 aiDriver 表达），不是顶层状态 */
export type Phase =
  | 'AIMING'
  | 'CHARGING'
  | 'SHOT_IN_FLIGHT'
  | 'AWAITING_PLACEMENT'
  | 'GAME_OVER'
  | 'PAUSED'

export type MatchMode = 'AI' | 'LOCAL'
export type AiLevel = 'EASY' | 'NORMAL' | 'HARD'

export function initialGameState(balls: readonly RuleBall[]): GameState {
  return {
    balls,
    group: [null, null],
    turn: 0,
    isBreakShot: true,
    winner: null,
    pendingBallInHand: false,
    shotIndex: 0,
  }
}
