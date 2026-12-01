import type { Vec2 } from '../math/vec2'
import { CORNER_JAW_CUT, SIDE_JAW_CUT, TABLE_LENGTH, TABLE_WIDTH } from './constants'

/**
 * 库边 = 线段集合（统一碰撞体模型）。
 *
 * 修正（相对 architecture.md v1 §5.3）：**不需要单独的 jaw 线段**。
 * 库边线段的两端按"半径 r 的圆头"处理（见 geom.ts 的胶囊语义），
 * 袋唇的圆角与弹性由此自然产生 —— 6 条库边即可，不是 20 条。
 *
 * `RailId` 与 GDD 00 §6 契约3 完全一致（QA rules-matrix 直接使用这组名字）。
 */
export type RailId = 'TOP_L' | 'TOP_R' | 'BOTTOM_L' | 'BOTTOM_R' | 'LEFT' | 'RIGHT'

export interface SegmentCollider {
  readonly id: RailId
  readonly a: Vec2
  readonly b: Vec2
  /** 指向台内的单位法线 */
  readonly normal: Vec2
  readonly kind: 'cushion'
}

const L = TABLE_LENGTH
const W = TABLE_WIDTH
const C = CORNER_JAW_CUT
const S = SIDE_JAW_CUT

/**
 * 6 条库边（顺序固定，确定性依赖它）。
 * 每条的两端都停在袋口让位处，端点圆头即袋唇。
 */
export function buildCushions(): readonly SegmentCollider[] {
  return [
    {
      id: 'TOP_L',
      a: { x: C, y: 0 },
      b: { x: 0.5 - S, y: 0 },
      normal: { x: 0, y: 1 },
      kind: 'cushion',
    },
    {
      id: 'TOP_R',
      a: { x: 0.5 + S, y: 0 },
      b: { x: L - C, y: 0 },
      normal: { x: 0, y: 1 },
      kind: 'cushion',
    },
    {
      id: 'BOTTOM_L',
      a: { x: C, y: W },
      b: { x: 0.5 - S, y: W },
      normal: { x: 0, y: -1 },
      kind: 'cushion',
    },
    {
      id: 'BOTTOM_R',
      a: { x: 0.5 + S, y: W },
      b: { x: L - C, y: W },
      normal: { x: 0, y: -1 },
      kind: 'cushion',
    },
    {
      id: 'LEFT',
      a: { x: 0, y: C },
      b: { x: 0, y: W - C },
      normal: { x: 1, y: 0 },
      kind: 'cushion',
    },
    {
      id: 'RIGHT',
      a: { x: L, y: C },
      b: { x: L, y: W - C },
      normal: { x: -1, y: 0 },
      kind: 'cushion',
    },
  ]
}
