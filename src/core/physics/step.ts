import { ballAt, type PhysicsConfig, type PhysicsEvent, type StepResult, type WorldState } from './types'
import type { PocketId } from '../table/pockets'
import { collectCandidates, type Candidate, type TableGeometry } from './sweep'
import { resolveBallBall, resolveBallRail } from './impulse'
import { updateRest } from './rest'
import { applyBounds, correctOverlaps } from './safety'
import { sortEvents } from './events'
import { applyTraction } from './world'

/**
 * 单个固定步（1/120s）。**纯函数式推进**：只改 world，返回本步事件。
 *
 * 子步内的判定顺序（team-lead 裁决，与 concept「球心硬约束」的张力已在此消解）：
 *
 *   积分位移 → [球-球 | 球-库 | 入袋]（按 TOI 时间先后，最先的先生效）
 *            → 台呢摩擦 → 重叠修正 → 越界兜底 → 静止判定
 *
 * 三条关键理由：
 *  1. 入袋与库边**共用同一个 TOI 排序**：贴库滚向袋口的球，在袋口处库边已让位，
 *     不会产生"反弹"事件；因此它必然先入袋，不会被库边弹走。
 *  2. 入袋在**越界兜底之前**：球心越过袋口弦后立刻判入袋，兜底不会把它拉回台面。
 *  3. 摩擦在**碰撞之后**：不用上一子步的速度去算本子步的碰撞。
 */

function advanceAll(world: WorldState, dt: number): void {
  if (dt === 0) return
  for (const b of world.balls) {
    if (b.pocketed) continue
    b.pos.x += b.vel.x * dt
    b.pos.y += b.vel.y * dt
  }
}

function keyOf(c: Candidate): string {
  if (c.kind === 0) return `bb:${c.ia}-${c.ib}`
  if (c.kind === 1) return `br:${c.ball}-${c.rail}`
  return `bp:${c.ball}-${c.pocket}`
}

/** 与 rest.ts 保持一致：只看速度，不看旋转 */
function isResting(world: WorldState): boolean {
  for (const b of world.balls) {
    if (b.pocketed) continue
    if (b.vel.x !== 0 || b.vel.y !== 0) return false
  }
  return true
}

function pocketBall(
  world: WorldState,
  ballIdx: number,
  pocketId: PocketId,
  tAbs: number,
  out: PhysicsEvent[],
): void {
  const b = ballAt(world, ballIdx)
  // 入袋瞬间的球速：清速度之前先取（只服务音频，可选字段）
  const vAtPocket = Math.sqrt(b.vel.x * b.vel.x + b.vel.y * b.vel.y)
  b.pocketed = true
  b.vel.x = 0
  b.vel.y = 0
  b.wh.x = 0
  b.wh.y = 0
  b.ws = 0
  out.push({ type: 'BallPocketed', ball: ballIdx, pocket: pocketId, t: tAbs, vAtPocket })
}

export function stepWorld(
  world: WorldState,
  cfg: PhysicsConfig,
  geom: TableGeometry,
): StepResult {
  const dt = cfg.dt
  const t0 = world.time
  const events: PhysicsEvent[] = []

  // 渲染插值基准（prevPos 不参与物理）
  for (const b of world.balls) {
    b.prevPos.x = b.pos.x
    b.prevPos.y = b.pos.y
  }

  // 已经静止：不做任何几何计算，只累计静止计数
  if (isResting(world)) {
    world.restSteps = Math.min(world.restSteps + 1, cfg.restStepsRequired)
    world.time = t0 + dt
    return { world, events, allAtRest: world.restSteps >= cfg.restStepsRequired }
  }

  let remaining = dt
  let iter = 0
  const zeroSolved = new Set<string>()

  // 极小的 TOI 会被浮点反复返回成 ~1e-18（永远不是精确 0），
  // 若不夹零就会把 16 次迭代全部耗在同一个"已经解过"的接触上 → toiOverflow。
  const T_EPS = 1e-9

  while (remaining > 1e-12 && iter < cfg.maxToiIterationsPerStep) {
    const cands = collectCandidates(world, remaining, cfg, geom)
    if (cands.length === 0) {
      advanceAll(world, remaining)
      remaining = 0
      break
    }

    // 取最早的、且本步内还没在 t=0 解过的候选
    let pickIdx = -1
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i] as Candidate
      const t = c.t < T_EPS ? 0 : c.t
      if (t === 0 && zeroSolved.has(keyOf(c))) continue
      pickIdx = i
      break
    }
    if (pickIdx < 0) {
      advanceAll(world, remaining)
      remaining = 0
      break
    }

    const pick = cands[pickIdx] as Candidate
    const tMin = pick.t < T_EPS ? 0 : pick.t
    const tAbs = t0 + (dt - remaining) + tMin

    advanceAll(world, tMin)
    remaining -= tMin

    // **批量解析**：同一时刻的所有候选一次性处理完。
    // 密堆（开球）下这是把迭代次数压下来的关键；逐个解会让 16 次迭代远远不够。
    for (let i = pickIdx; i < cands.length; i++) {
      const c = cands[i] as Candidate
      const t = c.t < T_EPS ? 0 : c.t
      if (t - tMin > T_EPS) break
      const key = keyOf(c)
      if (t === 0 && zeroSolved.has(key)) continue
      if (t === 0) zeroSolved.add(key)

      if (c.kind === 0) {
        resolveBallBall(world, c.ia, c.ib, tAbs, cfg, events)
      } else if (c.kind === 1) {
        const seg = geom.cushions.find((s) => s.id === c.rail)
        if (seg) resolveBallRail(world, c.ball, seg, tAbs, cfg, events)
      } else {
        pocketBall(world, c.ball, c.pocket, tAbs, events)
      }
    }

    iter += 1
  }

  if (iter >= cfg.maxToiIterationsPerStep && remaining > 1e-12) {
    world.stats.toiOverflow += 1
    advanceAll(world, remaining)
    remaining = 0
  }

  // 台呢作用（在碰撞之后）：滑动/滚动两相 + 侧旋衰减
  applyTraction(world, cfg)

  // 位置保险
  correctOverlaps(world, cfg, geom)
  applyBounds(world, geom)

  const allAtRest = updateRest(world, cfg)
  world.time = t0 + dt

  return { world, events: sortEvents(events), allAtRest }
}
