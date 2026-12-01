import { describe, expect, it } from 'vitest'
import {
  BALL_D,
  BALL_R,
  CORNER_CAPTURE_R,
  CORNER_JAW_CUT,
  CORNER_MOUTH,
  REF_TABLE_PX,
  SIDE_CAPTURE_R,
  SIDE_JAW_CUT,
  SIDE_MOUTH,
  TABLE_LENGTH,
  TABLE_WIDTH,
  ballDiameterInPx,
  pxSpec,
} from '../../../src/core/table/constants'
import { buildCushions } from '../../../src/core/table/colliders'
import { buildPockets, isInsidePocket, signedDistToChord } from '../../../src/core/table/pockets'
import { isRackValid, rackPositions } from '../../../src/core/table/rack'
import { pointSegmentDistance } from '../../../src/core/math/geom'

describe('M1 · 台面几何常量', () => {
  it('球径与 art-bible 冻结值逐位对齐（880px 台长 → 20px 球径）', () => {
    expect(ballDiameterInPx()).toBeCloseTo(20, 10)
    expect(BALL_D * REF_TABLE_PX).toBeCloseTo(20, 10)
  })

  it('px ↔ 归一化：开口宽与库边让位同源', () => {
    expect(pxSpec(42)).toBeCloseTo(CORNER_MOUTH, 12)
    expect(pxSpec(44)).toBeCloseTo(SIDE_MOUTH, 12)
    // 角袋：弦长 = a√2（a = 让位量）→ 令弦长 = m_c 得 a = m_c/√2
    expect(CORNER_JAW_CUT * Math.SQRT2).toBeCloseTo(CORNER_MOUTH, 12)
    // 中袋是直的：开口 = 2a
    expect(2 * SIDE_JAW_CUT).toBeCloseTo(SIDE_MOUTH, 12)
  })

  it('角袋实际开口宽度 == 42px（防止让位量取错的回归）', () => {
    const w = CORNER_JAW_CUT * Math.SQRT2 * REF_TABLE_PX
    expect(w).toBeCloseTo(42, 10)
    const s = 2 * SIDE_JAW_CUT * REF_TABLE_PX
    expect(s).toBeCloseTo(44, 10)
  })

  it('开口 = 2.1d / 2.2d（concept §10-11 锁定的宽容度）', () => {
    expect(CORNER_MOUTH).toBeCloseTo(2.1 * BALL_D, 12)
    expect(SIDE_MOUTH).toBeCloseTo(2.2 * BALL_D, 12)
  })
})

describe('M1 · 库边', () => {
  const cushions = buildCushions()

  it('恰好 6 条（袋唇由线段端点圆头提供，不需要额外 jaw 段）', () => {
    expect(cushions).toHaveLength(6)
  })

  it('全部非零长度，且法线指向台内', () => {
    for (const s of cushions) {
      const lx = s.b.x - s.a.x
      const ly = s.b.y - s.a.y
      expect(Math.sqrt(lx * lx + ly * ly)).toBeGreaterThan(0)
      // 沿法线走 1 个球半径后，点应当落在台面内部
      const inside = {
        x: (s.a.x + s.b.x) / 2 + s.normal.x * BALL_R,
        y: (s.a.y + s.b.y) / 2 + s.normal.y * BALL_R,
      }
      expect(inside.x).toBeGreaterThan(0)
      expect(inside.x).toBeLessThan(TABLE_LENGTH)
      expect(inside.y).toBeGreaterThan(0)
      expect(inside.y).toBeLessThan(TABLE_WIDTH)
    }
  })

  it('中袋两侧的库边缺口 == SIDE_MOUTH', () => {
    const byId = new Map(cushions.map((s) => [s.id, s]))
    const left = byId.get('TOP_L')!
    const right = byId.get('TOP_R')!
    expect(right.a.x - left.b.x).toBeCloseTo(SIDE_MOUTH, 12)
  })

  it('角袋让位：库边端点与角点的距离 == 角袋让位量', () => {
    const byId = new Map(cushions.map((s) => [s.id, s]))
    // 左上角：上库从 (c,0) 开始，左库从 (0,c) 开始
    expect(byId.get('TOP_L')!.a.x).toBeCloseTo(CORNER_JAW_CUT, 12)
    expect(byId.get('LEFT')!.a.y).toBeCloseTo(CORNER_JAW_CUT, 12)
  })
})

describe('M1 · 袋口捕获圆（切点不变量）', () => {
  const pockets = buildPockets()

  it('6 个袋，半径与冻结值一致', () => {
    expect(pockets).toHaveLength(6)
    for (const p of pockets) {
      const expected = p.kind === 'corner' ? CORNER_CAPTURE_R : SIDE_CAPTURE_R
      expect(p.captureRadius).toBeCloseTo(expected, 12)
    }
  })

  it('切点不变量：圆心到袋口弦的距离 == 半径（与弦相切）', () => {
    for (const p of pockets) {
      expect(signedDistToChord(p.captureCenter, p)).toBeCloseTo(-p.captureRadius, 12)
    }
  })

  it('角袋的切点圆心恰好收敛到角点（两条推导路径同一个解）', () => {
    const cornerOf: Record<string, { x: number; y: number }> = {
      C_TL: { x: 0, y: 0 },
      C_TR: { x: TABLE_LENGTH, y: 0 },
      C_BL: { x: 0, y: TABLE_WIDTH },
      C_BR: { x: TABLE_LENGTH, y: TABLE_WIDTH },
    }
    for (const p of pockets) {
      if (p.kind !== 'corner') continue
      const want = cornerOf[p.id]!
      expect(Math.abs(p.captureCenter.x - want.x) * REF_TABLE_PX).toBeLessThan(1e-9)
      expect(Math.abs(p.captureCenter.y - want.y) * REF_TABLE_PX).toBeLessThan(1e-9)
      expect(p.captureRadius * REF_TABLE_PX).toBeCloseTo(21, 10)
    }
  })

  /**
   * I-2：合法静置域 ∩ 弦的台面侧，任一点到捕获圆心都 ≥ R。
   * 这条一次性覆盖"贴近角袋的静止球被误吸进袋"这一整类错误。
   * 只在袋口邻域采样（远处的距离必然更大，全台扫描没有额外判别力，只会拖慢测试）。
   */
  it('I-2：台面侧的合法静置点上不存在任何一点落在捕获圆内', () => {
    const step = 0.002
    const span = 0.12
    for (const p of pockets) {
      const x0 = Math.max(BALL_R, p.captureCenter.x - span)
      const x1 = Math.min(TABLE_LENGTH - BALL_R, p.captureCenter.x + span)
      const y0 = Math.max(BALL_R, p.captureCenter.y - span)
      const y1 = Math.min(TABLE_WIDTH - BALL_R, p.captureCenter.y + span)
      for (let x = x0; x <= x1; x += step) {
        for (let y = y0; y <= y1; y += step) {
          const pt = { x, y }
          if (signedDistToChord(pt, p) <= 0) continue // 已在袋口内，不属于静置域
          const dx = pt.x - p.captureCenter.x
          const dy = pt.y - p.captureCenter.y
          const d = Math.sqrt(dx * dx + dy * dy)
          expect(d).toBeGreaterThanOrEqual(p.captureRadius - 1e-12)
        }
      }
    }
  })

  it('捕获圆整体位于台面之外（弦的袋口侧）', () => {
    for (const p of pockets) {
      // 在圆上采样 64 点，全部不能落在台面侧（signed > 0）
      for (let i = 0; i < 64; i++) {
        const a = (i / 64) * Math.PI * 2
        const sample = {
          x: p.captureCenter.x + Math.cos(a) * p.captureRadius,
          y: p.captureCenter.y + Math.sin(a) * p.captureRadius,
        }
        expect(signedDistToChord(sample, p)).toBeLessThan(1e-12)
      }
    }
  })

  it('关键回归：贴近角袋的静止球**不会**被误判入袋', () => {
    // 一颗球合法地停在角袋旁的台面上（沿两条库边内缩 r 的位置）
    for (const p of pockets) {
      if (p.kind !== 'corner') continue
      // 沿袋口法线往台内退 2r 的点：一定在台面侧
      const inX = p.mouthMid.x - p.outwardNormal.x * (2 * BALL_R)
      const inY = p.mouthMid.y - p.outwardNormal.y * (2 * BALL_R)
      const pos = { x: inX, y: inY }
      // 该点在台面内，且不应被判入袋
      if (signedDistToChord(pos, p) > 0) {
        expect(isInsidePocket(pos, p)).toBe(false)
      }
    }
  })

  it('六个捕获圆两两不相交', () => {
    for (let i = 0; i < pockets.length; i++) {
      for (let j = i + 1; j < pockets.length; j++) {
        const a = pockets[i]!
        const b = pockets[j]!
        const dx = a.captureCenter.x - b.captureCenter.x
        const dy = a.captureCenter.y - b.captureCenter.y
        const d = Math.sqrt(dx * dx + dy * dy)
        expect(d).toBeGreaterThan(a.captureRadius + b.captureRadius)
      }
    }
  })
})

describe('M1 · 三角摆球', () => {
  it('15 颗、无重叠、全部在活动域内', () => {
    const rack = rackPositions(12345)
    expect(rack).toHaveLength(15)
    expect(isRackValid(rack)).toBe(true)
  })

  it('球号 1..15 各出现一次', () => {
    const rack = rackPositions(999)
    const nums = rack.map((s) => s.ball).sort((a, b) => a - b)
    expect(nums).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
  })

  it('8 号球在第 3 排中点（i=2, j=1）', () => {
    const rack = rackPositions(7)
    const eight = rack.find((s) => s.ball === 8)
    expect(eight).toBeDefined()
    const apex = rack[0]!
    const stepX = BALL_D * (Math.sqrt(3) / 2)
    expect(eight!.pos.x).toBeCloseTo(apex.pos.x + 2 * stepX, 12)
    expect(eight!.pos.y).toBeCloseTo(apex.pos.y, 12)
  })

  it('顶点球位于脚点，底排两角一实一花', () => {
    const rack = rackPositions(42)
    expect(rack[0]!.pos.x).toBeCloseTo(0.75, 12)
    expect(rack[0]!.pos.y).toBeCloseTo(0.25, 12)
    const cornerA = rack[10]!.ball
    const cornerB = rack[14]!.ball
    const isSolid = (n: number) => n >= 1 && n <= 7
    expect(isSolid(cornerA)).not.toBe(isSolid(cornerB))
  })

  it('同种子 → 同摆法；不同种子 → 可能不同（可复现）', () => {
    const a = rackPositions(2024).map((s) => s.ball).join(',')
    const b = rackPositions(2024).map((s) => s.ball).join(',')
    expect(a).toBe(b)
  })

  it('每颗球到任意库边的距离不小于球半径（不嵌进库里）', () => {
    const cushions = buildCushions()
    for (const slot of rackPositions(5)) {
      for (const seg of cushions) {
        expect(pointSegmentDistance(seg.a, seg.b, slot.pos)).toBeGreaterThanOrEqual(BALL_R - 1e-9)
      }
    }
  })
})
