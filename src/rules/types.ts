/**
 * 规则层的类型契约 —— 与 GDD 03 §3、QA `tests/rules/load-rules-matrix.ts` 逐字段一致。
 *
 * 本层**只做判定**：不积分物理、不读球速/摩擦相位、不知道渲染帧率与输入时间戳。
 * 输入是「击球瞬间快照 + 有序事件流」，输出是唯一确定的状态变更。
 */

import type { PhysicsEvent } from '../core/physics/types'

export type Group = 'SOLIDS' | 'STRIPES'
export type Groupish = Group | 'OPEN'
export type PlayerId = 0 | 1

export type FoulCode = 'F1-01' | 'F2-01' | 'F2-02' | 'F2-03' | 'F3-01'
export type Outcome = 'NONE' | 'WIN' | 'LOSE' | 'RESPOT_EIGHT'
export type OutcomeCode = 'E0-01' | 'E1-01' | 'F4-01' | 'F4-02'

export interface Point {
  readonly x: number
  readonly y: number
}
/** fixture 里位置是 [x, y]，运行时是 {x,y}；两种都接受 */
export type PointLike = Point | readonly [number, number]

export function toPoint(p: PointLike): Point {
  return Array.isArray(p) ? { x: p[0], y: p[1] } : (p as Point)
}

/** 击球快照：在 FIRE 的同一帧采集、物理开始之前，之后整杆只读（03 §2.1） */
export interface ShotSnapshot {
  readonly shooter: PlayerId
  readonly groupOfShooter: Groupish
  readonly onEight: boolean
  readonly isBreakShot: boolean
  readonly cueBallPos: PointLike
  /** 派生字段，仅供自洽校验；判定不读它（D-Q9） */
  readonly ballsRemaining?: number
}

export type BallStatus = 'ON_TABLE' | 'POCKETED'

export interface RuleBall {
  readonly id: number
  readonly p: Point
  readonly status: BallStatus
}

export interface GameState {
  readonly balls: readonly RuleBall[]
  readonly group: readonly [Group | null, Group | null]
  readonly turn: PlayerId
  readonly isBreakShot: boolean
  readonly winner: PlayerId | null
  readonly pendingBallInHand: boolean
  readonly shotIndex: number
}

export type ShotEvent = PhysicsEvent

export interface ShotVerdict {
  /** 可多个；已按 §2.2 文案优先级排序（优先级只决定显示哪条，不决定算不算） */
  readonly fouls: readonly FoulCode[]
  /** 下标 = 玩家号。仅 OPEN 且未犯规且有合法落袋时非 null */
  readonly groupAssignment: readonly [Group, Group] | null
  readonly continueTurn: boolean
  readonly nextTurn: PlayerId
  /** = hasFoul（03 §2.11.3 第 7 步，无条件） */
  readonly ballInHand: boolean
  readonly outcome: Outcome
  readonly outcomeCode: OutcomeCode | null
  readonly winner: PlayerId | null
  readonly notes: readonly string[]
  /** E0 专用：黑 8 归位点（03 §2.6） */
  readonly respot?: { readonly ball: 8; readonly pos: Point }
}

export interface ShotResolution {
  readonly verdict: ShotVerdict
  readonly nextState: GameState
}

export const FOUL_MESSAGE_PRIORITY: readonly FoulCode[] = ['F2-01', 'F2-03', 'F2-02', 'F1-01', 'F3-01']

export function otherGroup(g: Group): Group {
  return g === 'SOLIDS' ? 'STRIPES' : 'SOLIDS'
}

export function otherPlayer(p: PlayerId): PlayerId {
  return p === 0 ? 1 : 0
}
