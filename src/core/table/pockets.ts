import type { Vec2 } from '../math/vec2'
import { addScaled, sub } from '../math/vec2'
import {
  CORNER_CAPTURE_R,
  CORNER_JAW_CUT,
  SIDE_CAPTURE_R,
  SIDE_JAW_CUT,
  TABLE_LENGTH,
  TABLE_WIDTH,
} from './constants'

/** 袋口 id —— 与 GDD 00 §6 契约3 完全一致（QA rules-matrix 直接使用这组名字） */
export type PocketId = 'C_TL' | 'C_TR' | 'C_BL' | 'C_BR' | 'S_T' | 'S_B'
export type PocketKind = 'corner' | 'side'

export interface Pocket {
  readonly id: PocketId
  readonly kind: PocketKind
  /** 袋口弦的两个端点（= 两侧库边的断口位置） */
  readonly chordA: Vec2
  readonly chordB: Vec2
  readonly mouthMid: Vec2
  /** 由台面指向台外的单位法线 */
  readonly outwardNormal: Vec2
  /** 捕获圆圆心：mouthMid + outwardNormal × captureRadius（切点不变量） */
  readonly captureCenter: Vec2
  readonly captureRadius: number
}

const W = TABLE_WIDTH
const L = TABLE_LENGTH
const C = CORNER_JAW_CUT
const S = SIDE_JAW_CUT
const R_CORNER = CORNER_CAPTURE_R
const R_SIDE = SIDE_CAPTURE_R

/** 对角方向的单位外法线（1/√2 = Math.SQRT1_2，是常量不是超越函数调用） */
const D = Math.SQRT1_2

/** 切点不变量：圆心沿外法线推出 R，使捕获圆与袋口弦相切、整体位于台外 */
function makePocket(
  id: PocketId,
  kind: PocketKind,
  chordA: Vec2,
  chordB: Vec2,
  outwardNormal: Vec2,
  captureRadius: number,
): Pocket {
  const mouthMid = { x: (chordA.x + chordB.x) / 2, y: (chordA.y + chordB.y) / 2 }
  const captureCenter = addScaled(mouthMid, outwardNormal, captureRadius)
  return { id, kind, chordA, chordB, mouthMid, outwardNormal, captureCenter, captureRadius }
}

/**
 * 六个袋。**顺序固定**（确定性依赖它）。
 *
 * 关键约束（architecture.md §5.4）：`captureCenter` 由弦中点沿外法线推出 R，
 * 因此捕获圆与弦线相切、且**整体位于弦的台外侧**。
 * 推论：球心进入捕获圆 ⟺ 已越过袋口弦 —— 台面侧的静止球永远不会被误吸。
 */
export function buildPockets(): readonly Pocket[] {
  return [
    // 角袋：弦端点 (c,0) 与 (0,c)
    makePocket('C_TL', 'corner', { x: C, y: 0 }, { x: 0, y: C }, { x: -D, y: -D }, R_CORNER),
    makePocket('C_TR', 'corner', { x: L - C, y: 0 }, { x: L, y: C }, { x: D, y: -D }, R_CORNER),
    makePocket('C_BL', 'corner', { x: C, y: W }, { x: 0, y: W - C }, { x: -D, y: D }, R_CORNER),
    makePocket('C_BR', 'corner', { x: L - C, y: W }, { x: L, y: W - C }, { x: D, y: D }, R_CORNER),
    // 中袋：弦沿库边，端点 (0.5±s, 0) / (0.5±s, W)
    makePocket('S_T', 'side', { x: 0.5 - S, y: 0 }, { x: 0.5 + S, y: 0 }, { x: 0, y: -1 }, R_SIDE),
    makePocket(
      'S_B',
      'side',
      { x: 0.5 - S, y: W },
      { x: 0.5 + S, y: W },
      { x: 0, y: 1 },
      R_SIDE,
    ),
  ]
}

/** 球心是否已进入捕获圆（圆形入袋判定，无随机） */
export function isInsidePocket(pos: Vec2, pocket: Pocket): boolean {
  const d = sub(pos, pocket.captureCenter)
  return d.x * d.x + d.y * d.y < pocket.captureRadius * pocket.captureRadius
}

/**
 * 球心到袋口弦的有符号距离：**正 = 台面侧，负 = 已越入袋口**。
 * 用外法线取负作为"台内侧"方向，不依赖弦的绕向（六个袋的绕向各不相同，靠绕向容易写错）。
 *
 * 切点不变量的直接推论：`signedDistToChord(captureCenter) === -captureRadius`，
 * 即捕获圆与弦相切、整体位于台外。
 */
export function signedDistToChord(p: Vec2, pocket: Pocket): number {
  return -(
    (p.x - pocket.mouthMid.x) * pocket.outwardNormal.x +
    (p.y - pocket.mouthMid.y) * pocket.outwardNormal.y
  )
}
