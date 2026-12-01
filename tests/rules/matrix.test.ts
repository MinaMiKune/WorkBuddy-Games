/// <reference types="vite/client" />
/**
 * 规则矩阵 × 规则引擎的**契约执行器**。
 *
 * 行为约定（防「跑完全绿但其实一条没执行」）：
 *  - `src/rules/index.ts` 不存在 → 46 条登记为 `it.todo`，在报告里显示为 **todo**（不是 pass）。
 *  - 文件存在但导出形状不对（缺 `resolveShot`）→ **立即失败**，不允许静默降级。
 *  - 已接入 → 46 条逐条执行，任一 verdict 字段不符即失败。
 *
 * 契约来源：03 §6.2 `resolveShot(snapshot, events, state) → { verdict, nextState }`。
 * 若工程实际签名不同，本文件会以「缺 resolveShot / 调用抛错」的形式失败并打印用例 id，
 * 这是有意为之：签名漂移必须在 CI 里被看见，而不是让矩阵悄悄不跑。
 */

import { beforeAll, describe, expect, it } from 'vitest'
import {
  FAIL_ON_UNKNOWN_KIND,
  loadRulesMatrix,
  toPhysicsEvents,
  toPlacementBalls,
  type RulesCase,
} from './load-rules-matrix'

interface VerdictLike {
  fouls: string[]
  groupAssignment: [string, string] | null
  continueTurn?: boolean
  nextTurn?: number
  ballInHand: boolean
  outcome: string
  outcomeCode: string | null
  winner: number | null
}

interface EngineLike {
  resolveShot: (
    snapshot: unknown,
    events: unknown,
    state: unknown,
  ) => VerdictLike | { verdict: VerdictLike; nextState?: unknown }
  isValidCuePlacement?: (p: { x: number; y: number }, balls: unknown, isSetupBreak: boolean) => boolean
}

const engineModules = import.meta.glob('/src/rules/index.ts')
const ENGINE_PRESENT = Object.keys(engineModules).length > 0

let engine: EngineLike | null = null
let engineError: string | null = null

function isEngineLike(v: unknown): v is EngineLike {
  return typeof v === 'object' && v !== null && typeof (v as { resolveShot?: unknown }).resolveShot === 'function'
}

function verdictOf(returned: unknown): VerdictLike {
  if (typeof returned === 'object' && returned !== null && 'verdict' in returned) {
    return (returned as { verdict: VerdictLike }).verdict
  }
  return returned as VerdictLike
}

function buildState(c: RulesCase): unknown {
  return {
    ...c.setup.state,
    balls: toPlacementBalls(c).map((b) => ({ id: b.id, p: b.p, status: b.status })),
  }
}

beforeAll(async () => {
  if (!ENGINE_PRESENT) return
  try {
    const loader = Object.values(engineModules)[0]
    const mod = (await loader!()) as unknown
    if (!isEngineLike(mod)) {
      engineError =
        'src/rules/index.ts 存在但未导出 resolveShot —— 契约要求 03 §6.2 的 resolveShot(snapshot, events, state)'
      return
    }
    engine = mod
  } catch (e) {
    engineError = `加载 src/rules/index.ts 失败：${e instanceof Error ? e.message : String(e)}`
  }
})

const matrix = loadRulesMatrix()
const allCases = matrix.cases
const ruleCases = allCases.filter((c) => c.kind === 'rules')
const placementCases = allCases.filter((c) => c.kind === 'placement')
const EXECUTED = ENGINE_PRESENT ? allCases.length : 0
const PENDING = allCases.length - EXECUTED

describe('rules-matrix · 执行状态自检', () => {
  it('不存在「部分执行」：每条用例要么执行、要么显式登记为 todo', () => {
    expect(EXECUTED + PENDING).toBe(allCases.length)
    expect(PENDING).toBe(ENGINE_PRESENT ? 0 : allCases.length)
  })

  it('严格模式开启（未知事件判别值一律失败）', () => {
    expect(FAIL_ON_UNKNOWN_KIND).toBe(true)
  })

  it('引擎文件存在时导出形状必须正确（不允许「文件在但跑不了」）', () => {
    if (!ENGINE_PRESENT) return
    expect(engineError).toBeNull()
    expect(engine).not.toBeNull()
  })
})

if (ENGINE_PRESENT) {
  describe('rules-matrix · 判定（37 条）', () => {
    for (const c of ruleCases) {
      it(`${c.id} ${c.desc}`, () => {
        if (!engine) throw new Error(engineError ?? '引擎未就绪')
        const verdict = verdictOf(engine.resolveShot(c.setup.snapshot, toPhysicsEvents(c), buildState(c)))

        expect(verdict.fouls).toEqual(c.expected.fouls)
        expect(verdict.groupAssignment).toEqual(c.expected.groupAssignment)
        expect(verdict.ballInHand).toBe(c.expected.ballInHand)
        expect(verdict.outcome).toBe(c.expected.outcome)
        expect(verdict.outcomeCode).toBe(c.expected.outcomeCode)
        expect(verdict.winner).toBe(c.expected.winner)
        // 终局不读 continueTurn / nextTurn（04 T16）
        if (c.expected.continueTurn !== null) expect(verdict.continueTurn).toBe(c.expected.continueTurn)
        if (c.expected.nextTurn !== null) expect(verdict.nextTurn).toBe(c.expected.nextTurn)
      })
    }
  })

  describe('rules-matrix · 自由球放置（9 条）', () => {
    it('引擎必须导出 isValidCuePlacement（03 §2.7）', () => {
      expect(typeof engine?.isValidCuePlacement).toBe('function')
    })
    for (const c of placementCases) {
      it(`${c.id} ${c.desc}`, () => {
        if (!engine?.isValidCuePlacement) throw new Error('引擎未导出 isValidCuePlacement')
        const placement = c.setup.placement!
        const got = engine.isValidCuePlacement(
          { x: placement.pos[0], y: placement.pos[1] },
          toPlacementBalls(c),
          placement.isSetupBreak,
        )
        expect(got).toBe(c.expected.placementValid)
      })
    }
  })
} else {
  describe('rules-matrix · 引擎未接入（46 条显式待执行）', () => {
    for (const c of allCases) {
      it.todo(`${c.id} ${c.desc.slice(0, 40)}`)
    }
  })
}
