/**
 * AI（GDD 04 §2.7）：一套候选生成 + 档位参数，**与人类走同一个 beginShot()**。
 *
 * 三档的差异同时落在「误差」和「认知」两个维度：
 * 只调误差的三档会被玩家感觉成"同一个 AI 换了运气"，
 * 所以 Easy 会**看漏遮挡球**（SAMPLE 粗糙 → 性格化失误），Hard 才做遮挡检查与安全球。
 */

import { BALL_R } from '../core/table/constants'
import { buildPockets } from '../core/table/pockets'
import type { WorldState } from '../core/physics/types'
import { createRng } from '../core/rng/xorshift'
import { groupOf } from '../rules/groups'
import type { GameState, PlayerId } from '../rules/types'
import type { ShotCommand } from './match'
import type { AiLevel } from './state'

interface AiParams {
  readonly angleSigmaDeg: number
  readonly powerSigma: number
  readonly maxCutDeg: number
  /** 遮挡采样：越大越粗糙，Easy 会看漏遮挡球 */
  readonly checkObstruction: boolean
  readonly maxPower: number
  readonly thinkTime: number
}

export const AI_PARAMS: Record<AiLevel, AiParams> = {
  EASY: { angleSigmaDeg: 3.2, powerSigma: 0.12, maxCutDeg: 55, checkObstruction: false, maxPower: 0.85, thinkTime: 0.8 },
  NORMAL: { angleSigmaDeg: 1.6, powerSigma: 0.07, maxCutDeg: 70, checkObstruction: true, maxPower: 0.8, thinkTime: 1.2 },
  HARD: { angleSigmaDeg: 0.7, powerSigma: 0.03, maxCutDeg: 80, checkObstruction: true, maxPower: 0.75, thinkTime: 1.8 },
}

interface Candidate {
  readonly angle: number
  readonly score: number
  readonly distance: number
}

const POCKETS = buildPockets()

function legalTargets(world: WorldState, state: GameState, player: PlayerId): number[] {
  const g = state.group[player]
  const out: number[] = []
  for (const b of world.balls) {
    if (b.id === 0 || b.pocketed) continue
    if (g === null) {
      if (b.id !== 8) out.push(b.id) // OPEN：黑 8 不可作为首触
    } else {
      const remaining = world.balls.filter((x) => !x.pocketed && groupOf(x.id) === g).length
      if (remaining === 0) {
        if (b.id === 8) out.push(b.id) // 只剩黑 8
      } else if (groupOf(b.id) === g) out.push(b.id)
    }
  }
  return out
}

function segmentBlocked(world: WorldState, from: { x: number; y: number }, to: { x: number; y: number }, ignore: Set<number>): boolean {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-9) return false
  const min = 2 * BALL_R * 0.98 // 稍微放宽，避免"自己贴着自己"误判
  for (const b of world.balls) {
    if (b.pocketed || ignore.has(b.id)) continue
    let u = ((b.pos.x - from.x) * dx + (b.pos.y - from.y) * dy) / len2
    u = u < 0 ? 0 : u > 1 ? 1 : u
    const px = from.x + u * dx - b.pos.x
    const py = from.y + u * dy - b.pos.y
    if (px * px + py * py < min * min) return true
  }
  return false
}

export function chooseShot(
  world: WorldState,
  state: GameState,
  level: AiLevel,
  seed: number,
): ShotCommand | null {
  const p = AI_PARAMS[level]
  const rng = createRng(seed)
  const cue = world.balls[0]
  if (!cue || cue.pocketed) return null

  const targets = legalTargets(world, state, state.turn)
  const candidates: Candidate[] = []

  for (const id of targets) {
    const obj = world.balls[id]!
    for (const pocket of POCKETS) {
      // 目标球 → 袋口的方向
      const px = pocket.captureCenter.x - obj.pos.x
      const py = pocket.captureCenter.y - obj.pos.y
      const plen = Math.hypot(px, py)
      if (plen < 1e-6) continue
      const dir = { x: px / plen, y: py / plen }
      // 幽灵球 = 目标球沿该方向后退 2r
      const ghost = { x: obj.pos.x - dir.x * 2 * BALL_R, y: obj.pos.y - dir.y * 2 * BALL_R }
      const cx = ghost.x - cue.pos.x
      const cy = ghost.y - cue.pos.y
      const clen = Math.hypot(cx, cy)
      if (clen < 1e-6) continue
      const shotDir = { x: cx / clen, y: cy / clen }
      // 切角：出杆方向与"目标球→袋口"的夹角
      const cutCos = shotDir.x * dir.x + shotDir.y * dir.y
      if (cutCos <= 0) continue // 超过 90°，打不了
      const cutDeg = (Math.acos(Math.min(1, cutCos)) * 180) / Math.PI
      if (cutDeg > p.maxCutDeg) continue

      if (p.checkObstruction) {
        if (segmentBlocked(world, cue.pos, ghost, new Set([0, id]))) continue
        if (segmentBlocked(world, obj.pos, pocket.captureCenter, new Set([0, id]))) continue
      }

      // 评分：越正越好、越近越好、母球走位越短越好
      const score = cutCos * 2 - clen * 0.6 - plen * 0.35
      candidates.push({ angle: Math.atan2(cy, cx), score, distance: clen + plen })
    }
  }

  let angle: number
  let power: number
  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score)
    const best = candidates[0]!
    angle = best.angle
    power = Math.min(p.maxPower, 0.42 + best.distance * 0.5)
  } else {
    // 没有可进的球：朝最近的一颗合法球打（Easy 也经常落到这个分支 → 犯规率自然更高）
    let nearest: { id: number; d: number } | null = null
    for (const id of targets) {
      const b = world.balls[id]!
      const d = Math.hypot(b.pos.x - cue.pos.x, b.pos.y - cue.pos.y)
      if (!nearest || d < nearest.d) nearest = { id, d }
    }
    if (!nearest) return null
    const b = world.balls[nearest.id]!
    angle = Math.atan2(b.pos.y - cue.pos.y, b.pos.x - cue.pos.x)
    power = 0.5
  }

  // 高斯噪声（Box-Muller；game 层允许 log/cos，core 禁用）
  const gauss = (): number => {
    const u = Math.max(rng.nextFloat(), 1e-9)
    const v = rng.nextFloat()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }
  angle += (gauss() * p.angleSigmaDeg * Math.PI) / 180
  power = Math.max(0.2, Math.min(1, power * (1 + gauss() * p.powerSigma)))
  if (state.isBreakShot) power = Math.max(power, 0.75)

  return { angle, power, topSpin: 0.4, sideSpin: 0 }
}

export function thinkTimeOf(level: AiLevel): number {
  return AI_PARAMS[level].thinkTime
}
