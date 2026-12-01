import type { Vec2 } from '../math/vec2'
import { createRng, shuffleInPlace } from '../rng/xorshift'
import { BALL_D, BALL_R, FOOT_SPOT, RACK_GAP, TABLE_LENGTH, TABLE_WIDTH } from './constants'

export interface RackSlot {
  /** 球号 1..15（母球不参与摆球） */
  readonly ball: number
  readonly pos: Vec2
}

/** sin60° 的常量写法（避免在摆球里调用 Math.sin；摆球是确定性的） */
const SIN60 = Math.sqrt(3) / 2

/**
 * 三角摆球（15 颗，紧密无缝隙）。
 *
 * - 顶点球位于脚点 `(0.75, 0.25)`，行沿 +x 方向展开
 * - 8 号球在第 3 排中点（i=2, j=1）
 * - 底排两角一实一花（concept §6.1）
 * - 其余由可播种 RNG 决定（同种子 → 同摆法，保证重放）
 *
 * 顶点球固定为 1 号（实色），符合美式 8 球惯例。
 */
export function rackPositions(seed = 0x9e3779b9): readonly RackSlot[] {
  const rng = createRng(seed)
  const step = BALL_D + RACK_GAP

  // 1) 生成 15 个格点（行优先）
  const slots: Vec2[] = []
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j <= i; j++) {
      slots.push({
        x: FOOT_SPOT.x + i * step * SIN60,
        y: FOOT_SPOT.y + (j - i / 2) * step,
      })
    }
  }

  // 2) 球号分配
  //    索引：0 = 顶点；4 = (2,1) 第 3 排中点；10 / 14 = 底排两角
  const solids = [2, 3, 4, 5, 6, 7]
  const stripes = [9, 10, 11, 12, 13, 14, 15]
  shuffleInPlace(solids, rng)
  shuffleInPlace(stripes, rng)

  const assignment = new Array<number>(15).fill(0)
  assignment[0] = 1 // 顶点：实色
  assignment[4] = 8 // 中心
  assignment[10] = solids[0] as number // 底排一角：实色
  assignment[14] = stripes[0] as number // 底排另一角：花色

  const rest = [...solids.slice(1), ...stripes.slice(1)]
  shuffleInPlace(rest, rng)

  let k = 0
  for (let idx = 0; idx < 15; idx++) {
    if (assignment[idx] === 0) {
      assignment[idx] = rest[k] as number
      k++
    }
  }

  return slots.map((pos, idx) => ({ ball: assignment[idx] as number, pos }))
}

/** 开球时母球的初始位置（开球区内、中线偏下一点，避开球堆） */
export function cueBallStart(): Vec2 {
  return { x: 0.25 * 0.6, y: TABLE_WIDTH / 2 }
}

/** 校验用：摆球是否全部落在活动域内且两两不重叠 */
export function isRackValid(rack: readonly RackSlot[]): boolean {
  const minX = BALL_R
  const maxX = TABLE_LENGTH - BALL_R
  const minY = BALL_R
  const maxY = TABLE_WIDTH - BALL_R
  for (const s of rack) {
    if (s.pos.x < minX || s.pos.x > maxX || s.pos.y < minY || s.pos.y > maxY) return false
  }
  for (let i = 0; i < rack.length; i++) {
    for (let j = i + 1; j < rack.length; j++) {
      const a = rack[i] as RackSlot
      const b = rack[j] as RackSlot
      const dx = a.pos.x - b.pos.x
      const dy = a.pos.y - b.pos.y
      if (dx * dx + dy * dy < BALL_D * BALL_D - 1e-12) return false
    }
  }
  return true
}
