import {
  ACTIVITY_MAX_X,
  ACTIVITY_MAX_Y,
  ACTIVITY_MIN_X,
  ACTIVITY_MIN_Y,
} from '../table/constants'
import { signedDistToChord } from '../table/pockets'
import type { TableGeometry } from './sweep'
import type { PhysicsConfig, WorldState } from './types'

/**
 * 重叠修正（**诊断量，不是不变量**）。CCD 下不该出现，但密堆同时接触时
 * 顺序冲量解会让已算好的 TOI 失效，位置修正是必要的兜底。
 *
 * 为什么需要**多趟**：三球互相重叠时，解开 (0,1) 会重新压坏 (1,2)，
 * 单趟无法收敛。趟数固定（确定性），且只推移位置、不改速度 → 不注入动能。
 *
 * 推移后会**就地夹回活动域**（袋口喉部除外），这样最后一道 applyBounds
 * 几乎不会真的触发 —— 否则它会把球的速度清零，等于凭空吃掉能量。
 */
export function correctOverlaps(world: WorldState, cfg: PhysicsConfig, geom: TableGeometry): void {
  const balls = world.balls
  const minD = 2 * cfg.ballRadius
  const minD2 = minD * minD
  const MAX_PASSES = 8

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let changed = false
    for (let i = 0; i < balls.length; i++) {
      const A = balls[i]
      if (!A || A.pocketed) continue
      for (let j = i + 1; j < balls.length; j++) {
        const B = balls[j]
        if (!B || B.pocketed) continue
        const dx = B.pos.x - A.pos.x
        const dy = B.pos.y - A.pos.y
        const d2 = dx * dx + dy * dy
        if (d2 >= minD2 - 1e-14) continue
        const d = Math.sqrt(d2)
        const push = (minD - d) / 2
        if (d === 0) {
          A.pos.x -= push
          B.pos.x += push
        } else {
          const nx = dx / d
          const ny = dy / d
          A.pos.x -= nx * push
          A.pos.y -= ny * push
          B.pos.x += nx * push
          B.pos.y += ny * push
        }
        changed = true
        world.stats.overlapCorrections += 1
      }
    }
    if (!changed) break
    clampToDomain(balls, geom)
  }
}

/** 只修位置、不动速度、不计数（correctOverlaps 的内部辅助） */
function clampToDomain(balls: WorldState['balls'], geom: TableGeometry): void {
  for (const b of balls) {
    if (b.pocketed) continue
    let inThroat = false
    for (const p of geom.pockets) {
      if (signedDistToChord(b.pos, p) < 0) {
        inThroat = true
        break
      }
    }
    if (inThroat) continue
    if (b.pos.x < ACTIVITY_MIN_X) b.pos.x = ACTIVITY_MIN_X
    else if (b.pos.x > ACTIVITY_MAX_X) b.pos.x = ACTIVITY_MAX_X
    if (b.pos.y < ACTIVITY_MIN_Y) b.pos.y = ACTIVITY_MIN_Y
    else if (b.pos.y > ACTIVITY_MAX_Y) b.pos.y = ACTIVITY_MAX_Y
  }
}

/**
 * 越界兜底（concept §10-6：球永不离开台面）。
 *
 * **袋口喉部豁免**：若球心已越过某个袋口弦（signedDistToChord < 0），
 * 它正处在袋口内、即将被判入袋，此时绝不能把它拉回台面 ——
 * 否则"贴库滚向角袋的球永远进不去"。
 * 这正是 team-lead 裁决的"硬约束只作用于有库边的段"。
 */
export function applyBounds(world: WorldState, geom: TableGeometry): void {
  for (const b of world.balls) {
    if (b.pocketed) continue

    let inThroat = false
    for (const p of geom.pockets) {
      if (signedDistToChord(b.pos, p) < 0) {
        inThroat = true
        break
      }
    }
    if (inThroat) continue

    let clamped = false
    if (b.pos.x < ACTIVITY_MIN_X) {
      b.pos.x = ACTIVITY_MIN_X
      clamped = true
    } else if (b.pos.x > ACTIVITY_MAX_X) {
      b.pos.x = ACTIVITY_MAX_X
      clamped = true
    }
    if (b.pos.y < ACTIVITY_MIN_Y) {
      b.pos.y = ACTIVITY_MIN_Y
      clamped = true
    } else if (b.pos.y > ACTIVITY_MAX_Y) {
      b.pos.y = ACTIVITY_MAX_Y
      clamped = true
    }
    if (clamped) {
      b.vel.x = 0
      b.vel.y = 0
      world.stats.safetyClamp += 1
    }
  }
}
