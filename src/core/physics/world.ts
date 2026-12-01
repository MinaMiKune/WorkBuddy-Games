import { BALL_COUNT, CUE_BALL, ballAt, makeBall, type BallState, type WorldState } from './types'
import type { PhysicsConfig } from './types'
import { rackPositions, cueBallStart } from '../table/rack'

export function emptyStats() {
  return { toiOverflow: 0, safetyClamp: 0, overlapCorrections: 0 }
}

export function createWorld(balls: BallState[]): WorldState {
  return { balls, time: 0, restSteps: 0, stats: emptyStats() }
}

/**
 * 从摆球构造一杆的起始世界。
 * 数组长度固定 16，母球在 index 0（性能与确定性都依赖"下标 == 球号"）。
 */
export function worldFromRack(seed = 0x9e3779b9): WorldState {
  const balls: BallState[] = new Array<BallState>(BALL_COUNT)
  balls[CUE_BALL] = makeBall(CUE_BALL, cueBallStart())
  for (const slot of rackPositions(seed)) {
    balls[slot.ball] = makeBall(slot.ball, slot.pos)
  }
  for (let i = 0; i < BALL_COUNT; i++) {
    if (!balls[i]) throw new Error(`[physics] missing ball slot ${i}`)
  }
  return createWorld(balls)
}

/** 单球世界（物理性质测试用） */
export function worldWithOnlyCue(pos = { x: 0.5, y: 0.25 }): WorldState {
  const balls: BallState[] = []
  balls[CUE_BALL] = makeBall(CUE_BALL, pos)
  for (let i = 1; i < BALL_COUNT; i++) {
    const b = makeBall(i, { x: 5, y: 5 })
    b.pocketed = true
    balls[i] = b
  }
  return createWorld(balls)
}

/** 深度克隆（重放/多驱动方式对比用） */
export function cloneWorld(w: WorldState): WorldState {
  return {
    balls: w.balls.map((b) => ({
      id: b.id,
      pos: { x: b.pos.x, y: b.pos.y },
      prevPos: { x: b.prevPos.x, y: b.prevPos.y },
      vel: { x: b.vel.x, y: b.vel.y },
      wh: { x: b.wh.x, y: b.wh.y },
      ws: b.ws,
      pocketed: b.pocketed,
      rollAngle: b.rollAngle,
    })),
    time: w.time,
    restSteps: w.restSteps,
    stats: { ...w.stats },
  }
}

/**
 * 击球冲量（物理侧只接受**已换算好的速度**）。
 *
 * power → speed 的幂律曲线属于输入映射（`game/power.ts`），不在这里：
 * `core/` 禁用超越函数，而 `power^1.20` 需要 pow。物理层只收 speed。
 *
 * 初始角速度按 GDD 01 §3：
 *   wh = (5/2)·(topSpin·v0/r)·t̂,  ws = SIDE_SIGN·(5/2)·(sideSpin·v0/r)
 * 注意 topSpin = 0.4 时 wh 恰好等于滚动值 v/r —— 所以 0.4 是"纯滚动"的归一化点，
 * 大于它是跟进、小于它（含负值）是回拉，**不需要任何额外系数**。
 */
export function launchCue(
  world: WorldState,
  impulse: {
    readonly dirX: number
    readonly dirY: number
    readonly speed: number
    readonly topSpin: number
    readonly sideSpin: number
  },
  cfg: PhysicsConfig,
): void {
  const cue = ballAt(world, CUE_BALL)
  const r = cfg.ballRadius
  const len = Math.sqrt(impulse.dirX * impulse.dirX + impulse.dirY * impulse.dirY) || 1
  const nx = impulse.dirX / len
  const ny = impulse.dirY / len

  cue.vel.x = nx * impulse.speed
  cue.vel.y = ny * impulse.speed

  // 切向基 t̂ = (−n̂.y, n̂.x)
  const tx = -ny
  const ty = nx
  const k = (5 / 2) * (impulse.speed / r)
  cue.wh.x = k * impulse.topSpin * tx
  cue.wh.y = k * impulse.topSpin * ty
  cue.ws = cfg.sideSpinSign * k * impulse.sideSpin
}

/**
 * 台呢作用：滑动/滚动两相 + 侧旋衰减（GDD 01 §3）。
 *
 * ```
 * u_floor = (v.x − r·wh.y,  v.y + r·wh.x)     // 接触点的滑移速度
 * 滑动相 (|u_floor| > ε): v 沿 −û 减速 a_slide；wh 反向累积
 * 滚动相 (|u_floor| ≤ ε): wh 强制耦合到 v；v 沿 −v̂ 减速 a_roll
 * ```
 *
 * 这就是"高杆跟进、低杆回拉"的**唯一**来源：撞球后 vel 骤降而 wh 不变，
 * u_floor 立刻变成反向滑移 → 滑动相把 wh 的残余重新灌回 vel。
 * 所以**不需要**任何 topSpin 注入补丁（ADR-0002 里那条已作废）。
 */
export function applyTraction(world: WorldState, cfg: PhysicsConfig): void {
  const r = cfg.ballRadius
  const dt = cfg.dt

  for (const b of world.balls) {
    if (b.pocketed) continue
    if (b.vel.x === 0 && b.vel.y === 0 && b.wh.x === 0 && b.wh.y === 0) continue

    const ux = b.vel.x - r * b.wh.y
    const uy = b.vel.y + r * b.wh.x
    const uMag = Math.sqrt(ux * ux + uy * uy)

    if (uMag > cfg.slideEps) {
      // ── 滑动相
      const uxN = ux / uMag
      const uyN = uy / uMag
      b.vel.x -= cfg.slidingDecel * uxN * dt
      b.vel.y -= cfg.slidingDecel * uyN * dt
      const kw = ((5 * cfg.slidingDecel) / (2 * r)) * dt
      b.wh.x += -uyN * kw
      b.wh.y += uxN * kw
    } else {
      // ── 滚动相：wh 强耦合到滚动条件
      b.wh.x = -b.vel.y / r
      b.wh.y = b.vel.x / r
      const sp = Math.sqrt(b.vel.x * b.vel.x + b.vel.y * b.vel.y)
      if (sp > 0) {
        const next = sp - cfg.rollingDecel * dt
        if (next <= 0) {
          b.vel.x = 0
          b.vel.y = 0
          b.wh.x = 0
          b.wh.y = 0
        } else {
          const k = next / sp
          b.vel.x *= k
          b.vel.y *= k
        }
      }
    }

    // 侧旋：只在撞库时生效，此处仅衰减（编译期常量，运行时只做乘法）
    if (b.ws !== 0) b.ws *= cfg.spinDecayPerStep

    // 纯表现量：滚动角（物理不读，但参与确定性重放）
    const sp2 = Math.sqrt(b.vel.x * b.vel.x + b.vel.y * b.vel.y)
    b.rollAngle += (sp2 * dt) / r
  }
}
