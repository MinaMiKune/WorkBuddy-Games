/**
 * 黑 8 归位（03 §2.6，E0 专用）。
 *
 * 候选序列：脚点 → 沿 +x 每次 +d → 若无空位改沿 −x。
 * "空位" = 与任何仍在台面上的球（不含已落袋者）球心距 ≥ 2r。
 */

import { BALL_D, BALL_R, FOOT_SPOT, TABLE_LENGTH } from '../core/table/constants'
import type { Point, RuleBall } from './types'

export interface RespotResult {
  readonly pos: Point
  readonly overflow: boolean
}

function isFree(pos: Point, occupied: readonly Point[]): boolean {
  const min = 2 * BALL_R
  for (const o of occupied) {
    const dx = pos.x - o.x
    const dy = pos.y - o.y
    if (dx * dx + dy * dy < min * min - 1e-12) return false
  }
  return true
}

export function respotEight(
  balls: readonly RuleBall[],
  pocketedThisShot: ReadonlySet<number>,
): RespotResult {
  const occupied = balls
    .filter((b) => b.status === 'ON_TABLE' && b.id !== 8 && !pocketedThisShot.has(b.id))
    .map((b) => b.p)

  const maxX = TABLE_LENGTH - 2 * BALL_R
  const minX = 2 * BALL_R
  const y = FOOT_SPOT.y

  // 1) 脚点 → +x 方向
  for (let x = FOOT_SPOT.x; x <= maxX + 1e-12; x += BALL_D) {
    const pos = { x, y }
    if (isFree(pos, occupied)) return { pos, overflow: false }
  }
  // 2) 脚点 → −x 方向
  let last: Point = { x: FOOT_SPOT.x, y }
  for (let x = FOOT_SPOT.x - BALL_D; x >= minX - 1e-12; x -= BALL_D) {
    last = { x, y }
    if (isFree(last, occupied)) return { pos: last, overflow: false }
  }
  // 3) 全满（理论上不可能）：取最后一个候选点，记录 overflow，不阻塞对局
  return { pos: last, overflow: true }
}
