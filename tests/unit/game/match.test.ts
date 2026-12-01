/**
 * M4 的 DoD：**无渲染、无 DOM，在 node 里打完一局**。
 * 同时验证"帧率不影响结果"（同一串命令，不同 dt 切分 → 逐位一致）。
 */

import { describe, expect, it } from 'vitest'
import { MatchController } from '../../../src/game/match'
import { groupOf } from '../../../src/rules/groups'

/** 简单驱动：瞄一颗仍在台面的目标球，满力打出去 */
function driveShot(m: MatchController, rng: () => number): void {
  const targets = m.world.balls.filter((b) => b.id !== 0 && !b.pocketed)
  if (targets.length === 0) return
  const t = targets[Math.floor(rng() * targets.length)]!
  const cue = m.world.balls[0]!
  const angle = Math.atan2(t.pos.y - cue.pos.y, t.pos.x - cue.pos.x)
  m.beginShot({ angle, power: 0.6 + rng() * 0.4, topSpin: 0, sideSpin: 0 })
}

function settle(m: MatchController): void {
  let guard = 0
  while (m.phase === 'SHOT_IN_FLIGHT' && guard < 4000) {
    m.update(1 / 60)
    guard += 1
  }
  expect(guard, '一杆未能在限定步数内静止（静止判定失灵）').toBeLessThan(4000)
}

function placeIfNeeded(m: MatchController): void {
  if (m.phase !== 'AWAITING_PLACEMENT') return
  for (let x = 0.1; x < 1; x += 0.05) {
    for (let y = 0.05; y < 0.5; y += 0.05) {
      if (m.confirmPlacement({ x, y })) return
    }
  }
  throw new Error('自由球找不到合法放置点')
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff
  }
}

describe('M4 · 哑巴对局（无渲染无 DOM 打完一局）', () => {
  it('整局能分出胜负，且不卡死、不抛异常', () => {
    const rng = makeRng(20261202)
    const m = new MatchController(0x9e3779b9, 'LOCAL')
    let shots = 0
    while (m.phase !== 'GAME_OVER' && shots < 200) {
      if (m.phase === 'AWAITING_PLACEMENT') placeIfNeeded(m)
      driveShot(m, rng)
      settle(m)
      placeIfNeeded(m)
      shots += 1
    }
    expect(m.phase).toBe('GAME_OVER')
    expect([0, 1]).toContain(m.state.winner)
    expect(shots).toBeLessThan(200)
  })

  it('暂停/恢复不改变阶段语义', () => {
    const m = new MatchController(1, 'LOCAL')
    m.pause()
    expect(m.phase).toBe('PAUSED')
    m.resume()
    expect(m.phase).toBe('AIMING')
  })

  it('飞行中暂停会冻结球局，恢复后继续从同一阶段计时', () => {
    const m = new MatchController(11, 'LOCAL')
    driveShot(m, makeRng(11))
    expect(m.phase).toBe('SHOT_IN_FLIGHT')
    const before = m.world.balls.map((b) => [b.pos.x, b.pos.y])
    m.pause()
    expect(m.phase).toBe('PAUSED')
    m.update(1 / 60)
    expect(m.world.balls.map((b) => [b.pos.x, b.pos.y])).toEqual(before)
    m.resume()
    expect(m.phase).toBe('SHOT_IN_FLIGHT')
  })

  it('同一串命令在不同 dt 切分下结果逐位一致', () => {
    const run = (dt: number): number[] => {
      const m = new MatchController(7, 'LOCAL')
      const rng = makeRng(99)
      for (let i = 0; i < 6; i += 1) {
        driveShot(m, rng)
        let guard = 0
        while (m.phase === 'SHOT_IN_FLIGHT' && guard < 4000) {
          m.update(dt)
          guard += 1
        }
        placeIfNeeded(m)
      }
      return m.world.balls.flatMap((b) => [b.pos.x, b.pos.y])
    }
    const a = run(1 / 60)
    const b = run(1 / 30)
    expect(a.length).toBeGreaterThan(0)
    for (let i = 0; i < a.length; i += 1) {
      expect(Object.is(a[i], b[i]), `第 ${i} 个坐标在不同帧率下不一致：${a[i]} vs ${b[i]}`).toBe(true)
    }
  })

  it('开球后台面仍是 OPEN（开球杆不定组）', () => {
    const m = new MatchController(3, 'LOCAL')
    driveShot(m, makeRng(5))
    settle(m)
    expect(m.state.group).toEqual([null, null])
  })

  it('groupOf 对母球与黑 8 返回 null', () => {
    expect(groupOf(0)).toBeNull()
    expect(groupOf(8)).toBeNull()
  })
})
