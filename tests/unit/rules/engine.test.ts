/**
 * 规则层的**结构性护栏**与模糊测试（03 §8 R-21/R-22/R-34/R-35）。
 * 行为正确性由 tests/rules/matrix.test.ts 的 46 条矩阵负责，这里只守矩阵抓不住的东西。
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { resolveShot } from '../../../src/rules/resolve-shot'
import { respotEight } from '../../../src/rules/respot'
import type { GameState, RuleBall, ShotEvent, ShotSnapshot } from '../../../src/rules/types'

function snap(over: Partial<ShotSnapshot> = {}): ShotSnapshot {
  return {
    shooter: 0,
    groupOfShooter: 'OPEN',
    onEight: false,
    isBreakShot: false,
    cueBallPos: [0.25, 0.25],
    ...over,
  }
}

function state(balls: RuleBall[] = [], over: Partial<GameState> = {}): GameState {
  return {
    balls,
    group: [null, null],
    turn: 0,
    isBreakShot: false,
    winner: null,
    pendingBallInHand: false,
    shotIndex: 0,
    ...over,
  }
}

const pot = (ball: number, t: number): ShotEvent => ({ type: 'BallPocketed', ball, pocket: 'S_T', t })
const hit = (b: number, t = 0.01): ShotEvent => ({ type: 'BallBallCollision', a: 0, b, t, vRel: 1 })

describe('规则执行顺序护栏（R-34 / R-35）', () => {
  it('OPEN 台面定组后，延续判定必须看到非 OPEN 球组（否则永远拿不到连击）', () => {
    const { verdict } = resolveShot(snap(), [hit(9), pot(9, 0.4)], state())
    expect(verdict.groupAssignment).toEqual(['STRIPES', 'SOLIDS'])
    expect(verdict.continueTurn).toBe(true)
    expect(verdict.nextTurn).toBe(0)
  })

  it('源码层面：turn.ts 不得调用 assignGroups（防止出现第二条定组路径）', () => {
    const src = readFileSync(new URL('../../../src/rules/turn.ts', import.meta.url), 'utf8')
    expect(src).not.toMatch(/assignGroups\s*\(/)
  })

  it('规则层不出现 Math.random / Date.now / 定时器', () => {
    for (const f of ['fouls', 'groups', 'turn', 'game-over', 'placement', 'respot', 'resolve-shot', 'types', 'index']) {
      const src = readFileSync(new URL(`../../../src/rules/${f}.ts`, import.meta.url), 'utf8')
      expect(src).not.toMatch(/Math\.random|Date\.now|performance\.now|setTimeout|setInterval/)
    }
  })
})

describe('黑 8 归位（03 §2.6）', () => {
  const at = (id: number, x: number, y = 0.25): RuleBall => ({ id, p: { x, y }, status: 'ON_TABLE' })

  it('脚点空着 → 落脚本点', () => {
    expect(respotEight([at(1, 0.2)], new Set()).pos.x).toBeCloseTo(0.75, 10)
  })

  it('脚点与 +d 均被占 → 顺延到 +2d', () => {
    const d = 1 / 44
    const r = respotEight([at(1, 0.75), at(2, 0.75 + d)], new Set([8]))
    expect(r.pos.x).toBeCloseTo(0.75 + 2 * d, 8)
    expect(r.overflow).toBe(false)
  })

  it('归位点不与任何在台球重叠', () => {
    const d = 1 / 44
    const balls = [at(1, 0.75), at(2, 0.75 + d), at(3, 0.75 + 2 * d)]
    const r = respotEight(balls, new Set([8]))
    for (const b of balls) {
      expect(Math.hypot(r.pos.x - b.p.x, r.pos.y - b.p.y)).toBeGreaterThanOrEqual(2 / 88 - 1e-9)
    }
  })
})

describe('模糊测试（R-21）：随机事件流不得抛异常、verdict 必须自洽', () => {
  it('2000 条伪造事件流', () => {
    let seed = 12345
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0xffffffff
    }
    const kinds = ['BallBallCollision', 'BallRailContact', 'BallPocketed'] as const
    const groups = ['OPEN', 'SOLIDS', 'STRIPES'] as const
    for (let i = 0; i < 2000; i += 1) {
      const n = Math.floor(rnd() * 8)
      const events: ShotEvent[] = []
      let t = 0
      for (let j = 0; j < n; j += 1) {
        t += rnd() * 0.2
        const k = kinds[Math.floor(rnd() * 3)]!
        const ball = Math.floor(rnd() * 16)
        if (k === 'BallBallCollision') {
          const other = Math.floor(rnd() * 16)
          events.push({ type: k, a: Math.min(ball, other), b: Math.max(ball, other), t, vRel: rnd() })
        } else if (k === 'BallRailContact') {
          events.push({ type: k, ball, rail: 'TOP_L', t, vN: rnd() })
        } else {
          events.push({ type: k, ball, pocket: 'C_TL', t })
        }
      }
      const g = groups[Math.floor(rnd() * 3)]!
      const s = snap({
        shooter: rnd() > 0.5 ? 1 : 0,
        groupOfShooter: g,
        onEight: rnd() > 0.8,
        isBreakShot: rnd() > 0.9,
      })
      const { verdict } = resolveShot(s, events, state())
      expect(verdict).toBeDefined()
      expect(verdict.ballInHand).toBe(verdict.fouls.length > 0)
      expect(verdict.fouls.length).toBeLessThanOrEqual(3)
      if (verdict.outcome === 'WIN') expect(verdict.winner).toBe(s.shooter)
      if (verdict.outcome === 'LOSE') expect(verdict.winner).toBe(1 - s.shooter)
      if (verdict.outcome === 'RESPOT_EIGHT') expect(s.isBreakShot).toBe(true)
      if (verdict.outcome === 'NONE') expect(verdict.outcomeCode).toBeNull()
    }
  })
})
