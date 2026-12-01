/**
 * 自由球放置合法性（03 §2.7）。
 *
 * 袋口圆心/半径**必须**来自 core/table（与入袋判定同源），
 * 否则会出现"放在这里合法、一放下就进袋"。
 */

import { BALL_R, HEAD_STRING_X, TABLE_LENGTH, TABLE_WIDTH } from '../core/table/constants'
import { buildPockets, isInsidePocket } from '../core/table/pockets'
import type { Point, RuleBall } from './types'

export type PlacementRejectReason = 'OUT_OF_BOUNDS' | 'POCKET_CAPTURE' | 'OVERLAP' | 'NOT_IN_KITCHEN'

export interface PlacementCheck {
  readonly valid: boolean
  readonly reason: PlacementRejectReason | null
}

const POCKETS = buildPockets()

/** 点到线段的最近距离（袋口弦是有限线段，不是无限直线） */
function distToSegment(p: Point, a: Point, b: Point): number {
  const vx = b.x - a.x
  const vy = b.y - a.y
  const len2 = vx * vx + vy * vy
  if (len2 === 0) return Math.sqrt((p.x - a.x) ** 2 + (p.y - a.y) ** 2)
  let u = ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2
  u = u < 0 ? 0 : u > 1 ? 1 : u
  const dx = p.x - (a.x + u * vx)
  const dy = p.y - (a.y + u * vy)
  return Math.sqrt(dx * dx + dy * dy)
}

export function validateCuePlacement(
  p: Point,
  balls: readonly RuleBall[],
  isSetupBreak: boolean,
): PlacementCheck {
  // 1. 可放置矩形（库边内缩 r），边界含等号
  if (p.x < BALL_R || p.x > TABLE_LENGTH - BALL_R || p.y < BALL_R || p.y > TABLE_WIDTH - BALL_R) {
    return { valid: false, reason: 'OUT_OF_BOUNDS' }
  }

  // 2. 不落在任何袋口捕获圆内
  for (const pk of POCKETS) {
    if (isInsidePocket(p, pk)) return { valid: false, reason: 'POCKET_CAPTURE' }
    // 2b. 也不得放在袋口**唇边**（球心距袋口弦 < r）。
    //     捕获圆与弦相切、整体在台外，所以"球心贴在弦上"并不在捕获圆内，
    //     但那意味着球被直接放在袋口开口上 —— 物理模拟几乎不会自己停在那里，
    //     而放置是唯一能凭空造出这个状态的入口，必须在这里挡住。
    // 容差 1e-8：fixture 的坐标只保留 8 位小数（0.01136364 vs 1/88=0.011363636…，差 3.6e-9）
    if (distToSegment(p, pk.chordA, pk.chordB) < BALL_R + 1e-8) {
      return { valid: false, reason: 'POCKET_CAPTURE' }
    }
  }

  // 3. 不与任何 ON_TABLE 球重叠（含黑 8；不含母球自身）
  for (const b of balls) {
    if (b.status !== 'ON_TABLE' || b.id === 0) continue
    const dx = p.x - b.p.x
    const dy = p.y - b.p.y
    if (dx * dx + dy * dy < 4 * BALL_R * BALL_R) return { valid: false, reason: 'OVERLAP' }
  }

  // 4. 仅开球初始摆球限制在厨房；**自由球全台可放**（用户已拍板）
  if (isSetupBreak && p.x > HEAD_STRING_X) return { valid: false, reason: 'NOT_IN_KITCHEN' }

  return { valid: true, reason: null }
}

export function isValidCuePlacement(
  p: Point,
  balls: readonly RuleBall[],
  isSetupBreak: boolean,
): boolean {
  return validateCuePlacement(p, balls, isSetupBreak).valid
}
