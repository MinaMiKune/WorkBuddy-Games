/**
 * 规则矩阵的**自洽性验收**（不依赖 rules 层，现在就能跑）。
 *
 * 这一层解决的问题：矩阵本身写错了（球位与快照矛盾、`t` 逆序、`ballInHand` 与犯规打架、
 * 覆盖声明与实际用例不符），会让后面的规则测试「在错的基础上全绿」。
 * 因此矩阵必须先被当成被测对象。
 */

import { describe, expect, it } from 'vitest'
import rawMatrixJson from '../fixtures/rules-matrix.json'
import {
  BALL_R,
  FAIL_ON_UNKNOWN_KIND,
  RulesMatrixError,
  byId,
  countByPrefix,
  loadRulesMatrix,
  toPhysicsEvents,
  toPlacementBalls,
  validateRulesMatrix,
} from './load-rules-matrix'

type MutableRaw = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const cloneRaw = (): MutableRaw => structuredClone(rawMatrixJson) as unknown as MutableRaw

describe('rules-matrix · 加载与结构', () => {
  const matrix = loadRulesMatrix()

  it('严格模式加载成功，共 46 条', () => {
    expect(matrix.cases).toHaveLength(46)
  })

  it('id 唯一且符合 R-XXX-NN 命名', () => {
    const ids = matrix.cases.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^R-[A-Z0-9]+-\d{2}$/)
  })

  it('按类别的覆盖分布符合声明', () => {
    expect(countByPrefix(matrix)).toEqual({
      'R-BRK': 10,
      'R-GRP': 6,
      'R-CONT': 2,
      'R-F1': 1,
      'R-F2': 5,
      'R-F3': 2,
      'R-MULTI': 2,
      'R-E1': 1,
      'R-F4': 4,
      'R-NEG': 3,
      'R-RESPOT': 1,
      'R-PLACE': 9,
    })
  })

  it('判定类 37 条 / 放置类 9 条', () => {
    expect(matrix.cases.filter((c) => c.kind === 'rules')).toHaveLength(37)
    expect(matrix.cases.filter((c) => c.kind === 'placement')).toHaveLength(9)
  })

  it('_meta.coverage 声明的 id 与实际用例**双向相等**（防「声明覆盖了但用例没写」）', () => {
    const coverage = matrix.meta['coverage'] as Record<string, string[]>
    const declared = new Set(Object.values(coverage).flat())
    const actual = new Set(matrix.cases.map((c) => c.id))
    expect([...declared].filter((id) => !actual.has(id))).toEqual([])
    expect([...actual].filter((id) => !declared.has(id))).toEqual([])
  })

  it('每条用例都有可反查的依据（basis），不是「照抄实现输出」', () => {
    for (const c of matrix.cases) {
      expect(c.basis.length).toBeGreaterThan(4)
      expect(c.desc.length).toBeGreaterThan(4)
    }
  })
})

describe('rules-matrix · 判定语义的自洽性', () => {
  const matrix = loadRulesMatrix()

  it('ballInHand === hasFoul（03 §2.11.3 第 7 步）', () => {
    for (const c of matrix.cases.filter((x) => x.kind === 'rules')) {
      expect(c.expected.ballInHand).toBe(c.expected.fouls.length > 0)
    }
  })

  it('终局（WIN/LOSE）不声明 continueTurn / nextTurn（04 T16 直接 GAME_OVER，不读该字段）', () => {
    const terminal = matrix.cases.filter((c) => c.expected.outcome === 'WIN' || c.expected.outcome === 'LOSE')
    expect(terminal).toHaveLength(5)
    for (const c of terminal) {
      expect(c.expected.continueTurn).toBeNull()
      expect(c.expected.nextTurn).toBeNull()
    }
  })

  it('非终局的 nextTurn 与 continueTurn 一致', () => {
    for (const c of matrix.cases.filter((x) => x.kind === 'rules' && x.id.startsWith('R-'))) {
      const { continueTurn, nextTurn, outcome } = c.expected
      if (outcome === 'WIN' || outcome === 'LOSE') continue
      const shooter = c.setup.snapshot.shooter
      if (continueTurn === true) expect(nextTurn).toBe(shooter)
      if (continueTurn === false) expect(nextTurn).toBe(shooter === 0 ? 1 : 0)
    }
  })

  it('RESPOT_EIGHT 共 4 条且都给出归位点，归位点与台面球 ≥2r', () => {
    const respot = matrix.cases.filter((c) => c.expected.outcome === 'RESPOT_EIGHT')
    expect(respot.map((c) => c.id)).toEqual(['R-BRK-06', 'R-BRK-07', 'R-BRK-08', 'R-RESPOT-01'])
    for (const c of respot) {
      expect(c.expected.respot).toBeDefined()
      const pos = c.expected.respot!.expectedPos
      const pocketed = new Set(
        c.events.filter((e) => e.type === 'BallPocketed').map((e) => (e as { ball: number }).ball),
      )
      for (const [k, p] of Object.entries(c.setup.balls)) {
        if (Number(k) === 8 || pocketed.has(Number(k))) continue
        expect(Math.hypot(pos[0] - p[0], pos[1] - p[1])).toBeGreaterThanOrEqual(2 * BALL_R - 1e-9)
      }
    }
  })

  it('R-RESPOT-01 验证「+d 顺延」而不是随手取一个位置', () => {
    const c = byId(matrix, 'R-RESPOT-01')
    const d = 2 * BALL_R
    expect(c.expected.respot!.expectedPos[0]).toBeCloseTo(0.75 + 2 * d, 6)
  })

  it('开球杆用例一律不定组（A.3.1 分支1）', () => {
    for (const c of matrix.cases.filter((x) => x.setup.snapshot?.isBreakShot === true)) {
      expect(c.expected.groupAssignment).toBeNull()
    }
  })

  it('F2-03 / F2-02 的归属符合 D-Q1 裁决（判据 = 首触球身份）', () => {
    // 未到打黑 8 时首触黑 8 → F2-03（含 OPEN）
    expect(byId(matrix, 'R-BRK-05').expected.fouls).toEqual(['F2-03'])
    expect(byId(matrix, 'R-F2-03').expected.fouls).toEqual(['F2-03'])
    expect(byId(matrix, 'R-F2-05').expected.fouls).toEqual(['F2-03'])
    expect(byId(matrix, 'R-F4-03').expected.fouls).toEqual(['F2-03'])
    // 已有球组 + 首触对方球组 → F2-02（含 onEight 状态）
    expect(byId(matrix, 'R-F2-02').expected.fouls).toEqual(['F2-02'])
    expect(byId(matrix, 'R-F2-04').expected.fouls).toEqual(['F2-02'])
  })
})

describe('rules-matrix · 放置类', () => {
  const matrix = loadRulesMatrix()
  const placements = matrix.cases.filter((c) => c.kind === 'placement')

  it('5 条非法 + 4 条合法，非法必带 rejectReason', () => {
    const invalid = placements.filter((c) => c.expected.placementValid === false)
    const valid = placements.filter((c) => c.expected.placementValid === true)
    expect(invalid).toHaveLength(5)
    expect(valid).toHaveLength(4)
    for (const c of invalid) expect(c.expected.rejectReason).toMatch(/^[A-Z_]+$/)
    for (const c of valid) expect(c.expected.rejectReason).toBeNull()
  })

  it('覆盖 §2.7 的四类拒绝理由', () => {
    const reasons = new Set(placements.map((c) => c.expected.rejectReason).filter(Boolean))
    expect(reasons).toEqual(new Set(['POCKET_CAPTURE', 'OVERLAP', 'NOT_IN_KITCHEN']))
    // OUT_OF_BOUNDS 目前无专用用例：R-PLACE-06 只验了「边界含等号」的合法侧，
    // 越界侧的等价值由 R-PLACE-04（x=0.3 → NOT_IN_KITCHEN）与 R-PLACE-01（袋口）间接覆盖。
    // 该缺口登记在 test-plan §11 的批次说明里，不在此处放宽断言。
  })
})

describe('rules-matrix · 严格校验（failOnUnknownKind）', () => {
  it('未知事件 type 必须抛错，不能静默跳过', () => {
    const raw = cloneRaw()
    raw.cases[0].events[0].type = 'ball-pocketed' // 故意写成旧的 kind 值
    expect(() => validateRulesMatrix(raw)).toThrow(RulesMatrixError)
    expect(() => validateRulesMatrix(raw)).toThrow(/未知/)
  })

  it('严格模式没有关闭开关（不给门禁留逃生门）', () => {
    expect(FAIL_ON_UNKNOWN_KIND).toBe(true)
    const raw = cloneRaw()
    raw.cases[0].events[0].type = 'ball-pocketed'
    // 即便传入任意选项对象，也必须仍然抛错
    const validateAny = validateRulesMatrix as unknown as (r: unknown, o?: unknown) => unknown
    expect(() => validateAny(raw, { failOnUnknownKind: false })).toThrow(/未知/)
    expect(() => validateAny(raw, { strict: false })).toThrow(/未知/)
  })

  it('重复 id 必须抛错', () => {
    const raw = cloneRaw()
    raw.cases[1].id = raw.cases[0].id
    expect(() => validateRulesMatrix(raw)).toThrow(/重复/)
  })

  it('事件时间逆序必须抛错', () => {
    const raw = cloneRaw()
    raw.cases[0].events = [
      { type: 'BallBallCollision', a: 0, b: 11, t: 0.5 },
      { type: 'BallRailContact', ball: 11, rail: 'TOP_R', t: 0.2 },
    ]
    expect(() => validateRulesMatrix(raw)).toThrow(/时间单调/)
  })

  it('ballInHand 与 fouls 不一致必须抛错', () => {
    const raw = cloneRaw()
    const c = raw.cases.find((x: MutableRaw) => x.id === 'R-BRK-02') // 无犯规 → ballInHand false
    c.expected.ballInHand = true
    expect(() => validateRulesMatrix(raw)).toThrow(/ballInHand/)
  })

  it('snapshot 与 state 球组不一致必须抛错', () => {
    const raw = cloneRaw()
    const c = raw.cases.find((x: MutableRaw) => x.id === 'R-GRP-01')
    c.setup.state.group = ['SOLIDS', 'STRIPES'] // 但 snapshot 写的是 OPEN
    expect(() => validateRulesMatrix(raw)).toThrow(/快照与球组不一致/)
  })

  it('onEight 与台面剩余球矛盾必须抛错', () => {
    const raw = cloneRaw()
    const c = raw.cases.find((x: MutableRaw) => x.id === 'R-F2-04') // onEight=true，SOLIDS 已清空
    c.setup.balls['3'] = [0.6, 0.2] // 又塞回一颗实色 → 与 onEight 矛盾
    c.setup.snapshot.ballsRemaining += 1
    expect(() => validateRulesMatrix(raw)).toThrow(/onEight/)
  })
})

describe('rules-matrix · 与工程类型的对接', () => {
  const matrix = loadRulesMatrix()

  it('fixture 事件可无损转成 PhysicsEvent（编译期已断言形状一致）', () => {
    for (const c of matrix.cases) {
      const events = toPhysicsEvents(c)
      expect(events).toHaveLength(c.events.length)
      events.forEach((e, i) => {
        expect(e.type).toBe(c.events[i]!.type)
        expect(e.t).toBe(c.events[i]!.t)
      })
    }
  })

  it('规则矩阵不提供物理量 vRel / vN（03 判定不读它们，避免用物理数值掩盖规则错误）', () => {
    const withPhysicsMagnitude = matrix.cases.filter((c) =>
      c.events.some((e) => e.type !== 'BallPocketed' && ('vRel' in e || 'vN' in e)),
    )
    expect(withPhysicsMagnitude.map((c) => c.id)).toEqual([])
  })

  it('toPlacementBalls 返回 16 球视图，未列出的球为 POCKETED', () => {
    const c = byId(matrix, 'R-PLACE-01')
    const balls = toPlacementBalls(c)
    expect(balls).toHaveLength(16)
    expect(balls[0]!.status).toBe('ON_TABLE')
    expect(balls[15]!.status).toBe('POCKETED')
  })
})
