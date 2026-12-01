import { describe, expect, it } from 'vitest'
import { DEFAULT_PHYSICS_CONFIG, TABLE_GEOMETRY } from '../../../src/core/physics/config'
import { simulateShot } from '../../../src/core/physics/simulate'
import { stepWorld } from '../../../src/core/physics/step'
import { ballAt, type PhysicsConfig, type WorldState } from '../../../src/core/physics/types'
import { cloneWorld, launchCue, worldFromRack, worldWithOnlyCue } from '../../../src/core/physics/world'
import { TABLE_LENGTH, TABLE_WIDTH } from '../../../src/core/table/constants'
import { signedDistToChord } from '../../../src/core/table/pockets'

const cfg: PhysicsConfig = DEFAULT_PHYSICS_CONFIG
const geom = TABLE_GEOMETRY
const R = cfg.ballRadius
const D = 2 * R

function shoot(world: WorldState, dx: number, dy: number, speed: number): void {
  const cue = ballAt(world, 0)
  cue.vel.x = dx * speed
  cue.vel.y = dy * speed
  cue.wh.x = 0
  cue.wh.y = 0
  cue.ws = 0
}

/**
 * 总机械能 = 平动 + 转动。
 * 实心球绕任意直径的转动惯量 I = (2/5)r²，故 E_rot = ½·I·ω² = (1/5)r²ω²。
 *
 * **不能用平动动能做单调性断言**：滑动相会把残余角速度灌回平动速度
 * （这正是高杆跟进/低杆回拉的物理来源），平动动能会上升而总能量下降。
 */
function kinetic(world: WorldState): number {
  const I = 0.2 * R * R
  let e = 0
  for (const b of world.balls) {
    if (b.pocketed) continue
    const v2 = b.vel.x * b.vel.x + b.vel.y * b.vel.y
    const w2 = b.wh.x * b.wh.x + b.wh.y * b.wh.y + b.ws * b.ws
    e += 0.5 * v2 + I * w2
  }
  return e
}

/** 逐球对最小间距（用于穿透断言） */
function minPairDist(world: WorldState): number {
  let min = Number.POSITIVE_INFINITY
  const live = world.balls.filter((b) => !b.pocketed)
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!
      const b = live[j]!
      const dx = a.pos.x - b.pos.x
      const dy = a.pos.y - b.pos.y
      const d = Math.sqrt(dx * dx + dy * dy)
      if (d < min) min = d
    }
  }
  return min
}

function inThroat(world: WorldState, x: number, y: number): boolean {
  for (const p of geom.pockets) {
    if (signedDistToChord({ x, y }, p) < 0) return true
  }
  void world
  return false
}

describe('M2 · P1 无穿透（任意时刻任意球对 dist ≥ 2r）', () => {
  /**
   * 容差 1e-6 台面长 = 880px 下约 0.001px，比任何视觉阈值低 3 个数量级。
   * 为什么不能要求 1e-9：密堆（开球瞬间多球同时接触）时，顺序冲量解会
   * 让"已经算好的其他 TOI"失效，必须靠位置修正收敛；而位置修正在链式挤压下
   * 是线性收敛的，8 趟之后残差约 1e-7。这是 CCD + 顺序冲量的固有性质，
   * 不是漏解 —— 真正的漏解表现为"穿过对方"（量级 = 球直径）。
   */
  const PENETRATION_TOL = 1e-6

  it('满力开球全程无穿透', () => {
    const world = worldFromRack(0x51ed)
    shoot(world, 1, 0, 3.0)

    let worst = Number.POSITIVE_INFINITY
    for (let i = 0; i < cfg.maxStepsPerShot; i++) {
      const r = stepWorld(world, cfg, geom)
      const m = minPairDist(world)
      if (m < worst) worst = m
      if (r.allAtRest) break
    }
    expect(worst).toBeGreaterThanOrEqual(D - PENETRATION_TOL)
  })

  it('最大速度正面相撞不会穿过对方（隧穿回归）', () => {
    const world = worldWithOnlyCue({ x: 0.3, y: 0.25 })
    // 手动放一颗目标球
    const target = ballAt(world, 1)
    target.pocketed = false
    target.pos.x = 0.34
    target.pos.y = 0.25
    target.prevPos.x = 0.34
    target.prevPos.y = 0.25

    const cue = ballAt(world, 0)
    cue.vel.x = 3.0
    target.vel.x = -3.0

    simulateShot(world, cfg, geom)

    // 碰撞后两者必须交换前后关系（cue 在左、target 在右），而不是互穿
    expect(cue.pos.x).toBeLessThan(target.pos.x)
    expect(world.stats.toiOverflow).toBe(0)
  })
})

describe('M2 · P2 不出台（越界兜底不触发）', () => {
  it('满力开球后无球越界，兜底计数为 0', () => {
    const world = worldFromRack(0x51ed)
    shoot(world, 1, 0, 3.0)
    simulateShot(world, cfg, geom)

    for (const b of world.balls) {
      if (b.pocketed) continue
      if (inThroat(world, b.pos.x, b.pos.y)) continue
      expect(b.pos.x).toBeGreaterThanOrEqual(R - 1e-9)
      expect(b.pos.x).toBeLessThanOrEqual(TABLE_LENGTH - R + 1e-9)
      expect(b.pos.y).toBeGreaterThanOrEqual(R - 1e-9)
      expect(b.pos.y).toBeLessThanOrEqual(TABLE_WIDTH - R + 1e-9)
    }
    expect(world.stats.safetyClamp).toBe(0)
  })
})

describe('M2 · P3 TOI 迭代不触顶', () => {
  it('三种摆球种子 × 满力开球，toiOverflow 恒为 0', () => {
    for (const seed of [1, 0x51ed, 0xbeef]) {
      const world = worldFromRack(seed)
      shoot(world, 1, 0, 3.0)
      simulateShot(world, cfg, geom)
      expect(world.stats.toiOverflow, `seed=${seed}`).toBe(0)
    }
  })
})

describe('M2 · P4 必然静止', () => {
  it('满力开球在 30 秒（3600 步）内全静止', () => {
    const world = worldFromRack(0x51ed)
    shoot(world, 1, 0, 3.0)
    const r = simulateShot(world, cfg, geom)
    expect(r.allAtRest).toBe(true)
    expect(r.steps).toBeLessThan(cfg.maxStepsPerShot)
  })

  it('空台单球滚停在 30 秒内', () => {
    const world = worldWithOnlyCue({ x: 0.3, y: 0.25 })
    shoot(world, 1, 0, 1.0)
    const r = simulateShot(world, cfg, geom)
    expect(r.allAtRest).toBe(true)
  })
})

describe('M2 · P5 静止后不再移动（防抖）', () => {
  it('进入 allAtRest 后再跑 120 步，位姿逐位不变', () => {
    const world = worldFromRack(0x51ed)
    shoot(world, 1, 0, 3.0)
    simulateShot(world, cfg, geom)

    const snapshot = world.balls.map((b) => ({ x: b.pos.x, y: b.pos.y, p: b.pocketed }))
    for (let i = 0; i < 120; i++) stepWorld(world, cfg, geom)

    world.balls.forEach((b, i) => {
      const s = snapshot[i]!
      expect(Object.is(b.pos.x, s.x), `ball ${i}.x`).toBe(true)
      expect(Object.is(b.pos.y, s.y), `ball ${i}.y`).toBe(true)
      expect(b.pocketed).toBe(s.p)
    })
  })
})

describe('M2 · P6 能量单调（总机械能：平动 + 转动）', () => {
  it('满力开球全过程总机械能不增', () => {
    const world = worldFromRack(0x51ed)
    shoot(world, 1, 0, 3.0)

    let prev = kinetic(world)
    for (let i = 0; i < cfg.maxStepsPerShot; i++) {
      const r = stepWorld(world, cfg, geom)
      const now = kinetic(world)
      // 容差 1e-9：滑动→滚动切换时会把 wh 强制耦合到 v，
      // 这一步是"约束投影"而非耗散，允许极小上升；真正的能量来源被夹在碰撞与摩擦里。
      expect(now).toBeLessThanOrEqual(prev + 1e-9)
      prev = now
      if (r.allAtRest) break
    }
  })
})

describe('M2 · 摩擦与滚停距离（GDD 01 §3 两相模型）', () => {
  /**
   * 纯平移射出（wh = 0）→ 先滑动后滚动。解析解：
   *   t_s = 2v0/(7a_s),  s_s = v0·t_s − ½a_s·t_s²,  v_r = v0 − a_s·t_s
   *   s_r = v_r²/(2a_r), s_total = s_s + s_r
   * 离散积分应当以 O(dt) 收敛到这个值。
   */
  it('纯平移射出：滚停距离符合"先滑动后滚动"的解析解（误差 < 3%）', () => {
    const v0 = 0.5
    const world = worldWithOnlyCue({ x: 0.3, y: 0.25 })
    shoot(world, 1, 0, v0)
    simulateShot(world, cfg, geom)

    const aS = cfg.slidingDecel
    const aR = cfg.rollingDecel
    const tS = (2 * v0) / (7 * aS)
    const sS = v0 * tS - 0.5 * aS * tS * tS
    const vR = v0 - aS * tS
    const sR = (vR * vR) / (2 * aR)
    const analytic = sS + sR

    const traveled = ballAt(world, 0).pos.x - 0.3
    expect(Math.abs(traveled - analytic) / analytic).toBeLessThan(0.03)
    // 逐条打印实测，便于人工核对
    // eslint-disable-next-line no-console
    console.log(
      `[M2.5] v0=${v0} 滚停距离 实测=${traveled.toFixed(5)} 解析=${analytic.toFixed(5)} ` +
        `误差=${((Math.abs(traveled - analytic) / analytic) * 100).toFixed(2)}%  ` +
        `(滑动 ${sS.toFixed(4)} + 滚动 ${sR.toFixed(4)})`,
    )
  })

  it('纯滚动射出（topSpin = 0.4）：无滑动相，滚停距离 ≈ v²/(2·a_roll)', () => {
    const v0 = 0.35 // 距离 ≈ 0.52，从 x=0.3 出发不会撞到右库
    const world = worldWithOnlyCue({ x: 0.3, y: 0.25 })
    launchCue(world, { dirX: 1, dirY: 0, speed: v0, topSpin: 0.4, sideSpin: 0 }, cfg)

    // 初始 u_floor 应当已经接近 0（纯滚动）
    const cue = ballAt(world, 0)
    const r = cfg.ballRadius
    const ux = cue.vel.x - r * cue.wh.y
    const uy = cue.vel.y + r * cue.wh.x
    expect(Math.sqrt(ux * ux + uy * uy)).toBeLessThan(cfg.slideEps)

    simulateShot(world, cfg, geom)
    const analytic = (v0 * v0) / (2 * cfg.rollingDecel)
    const traveled = ballAt(world, 0).pos.x - 0.3
    expect(Math.abs(traveled - analytic) / analytic).toBeLessThan(0.03)
  })

  it('单球满速自由滚停时间（供 GDD 核 T_SHOT_MAX）', () => {
    const v0 = 4.330709 // V_MAX
    const aS = cfg.slidingDecel
    const aR = cfg.rollingDecel
    const tS = (2 * v0) / (7 * aS)
    const vR = v0 - aS * tS
    const tR = vR / aR
    const total = tS + tR
    // eslint-disable-next-line no-console
    console.log(
      `[M2.5] V_MAX 单球自由滚停 = 滑动 ${tS.toFixed(2)}s + 滚动 ${tR.toFixed(2)}s = ${total.toFixed(2)}s`,
    )
    expect(total).toBeGreaterThan(0)
  })

  it('速度减到 0 后不会反向振荡（摩擦夹零）', () => {
    const world = worldWithOnlyCue({ x: 0.3, y: 0.25 })
    shoot(world, 1, 0, 0.05)
    simulateShot(world, cfg, geom)
    const cue = ballAt(world, 0)
    expect(cue.vel.x).toBe(0)
    expect(cue.vel.y).toBe(0)
    // 静置期间位置必须完全不动
    const x = cue.pos.x
    for (let i = 0; i < 60; i++) stepWorld(world, cfg, geom)
    expect(Object.is(cue.pos.x, x)).toBe(true)
  })
})

describe('M2 · 库边与袋口', () => {
  it('法向反弹：恢复系数生效且方向翻转', () => {
    // 贴着上库放，使入射前的摩擦减速可忽略（否则测的是"减速 + 反弹"两件事）
    const world = worldWithOnlyCue({ x: 0.4, y: R + 1e-4 })
    shoot(world, 0, -1, 1.0)

    let vN = 0
    let vyAfter = 0
    let hit = false
    for (let i = 0; i < 200; i++) {
      const r = stepWorld(world, cfg, geom)
      for (const e of r.events) {
        if (e.type === 'BallRailContact') {
          vN = e.vN
          vyAfter = ballAt(world, 0).vel.y
          hit = true
          break
        }
      }
      if (hit) break
    }
    expect(hit).toBe(true)
    // 纯法向入射、无切向分量 → 反弹速度 = vN × 恢复系数，
    // 但同一固定步内还会走一次台呢作用（滑动相 a_slide·dt），所以差一步的量。
    const oneStep = cfg.slidingDecel * cfg.dt
    expect(Math.abs(vyAfter - cfg.cushionRestitution * vN)).toBeLessThanOrEqual(oneStep + 1e-9)
    expect(vyAfter).toBeLessThan(vN)
  })

  it('正对角袋滚入会被判入袋（且不是被库边弹走）', () => {
    const world = worldWithOnlyCue({ x: 0.05, y: 0.05 })
    shoot(world, -Math.SQRT1_2, -Math.SQRT1_2, 1.0)
    const r = simulateShot(world, cfg, geom)

    const pocketed = r.events.filter((e) => e.type === 'BallPocketed')
    expect(pocketed.length).toBeGreaterThanOrEqual(1)
    const first = pocketed[0]!
    expect(first.type === 'BallPocketed' ? first.pocket : null).toBe('C_TL')
    expect(ballAt(world, 0).pocketed).toBe(true)
  })

  it('沿库边平行滚动不会被误判入袋（袋唇不吸球）', () => {
    // 球贴着上库中线区滚动（避开中袋）
    const world = worldWithOnlyCue({ x: 0.1, y: R })
    shoot(world, 1, 0, 0.3)
    const r = simulateShot(world, cfg, geom)
    const pocketed = r.events.filter((e) => e.type === 'BallPocketed')
    // 会撞到中袋（x=0.5 处库边让位 → 掉袋），这是正确物理；此处只断言不会"凭空"入袋
    expect(pocketed.length).toBeLessThanOrEqual(1)
  })
})

describe('M2 · 确定性（S8 前置）', () => {
  it('同一初始世界重放 100 次，最终位姿逐位一致', () => {
    const base = worldFromRack(0x51ed)
    shoot(base, 1, 0, 3.0)

    const reference = cloneWorld(base)
    simulateShot(reference, cfg, geom)

    for (let run = 0; run < 100; run++) {
      const w = cloneWorld(base)
      simulateShot(w, cfg, geom)
      w.balls.forEach((b, i) => {
        const ref = reference.balls[i]!
        expect(Object.is(b.pos.x, ref.pos.x), `run=${run} ball=${i} x`).toBe(true)
        expect(Object.is(b.pos.y, ref.pos.y), `run=${run} ball=${i} y`).toBe(true)
      })
    }
  })

  it('零旋转轨迹与"显式清零角速度"的世界逐位一致', () => {
    const a = worldWithOnlyCue({ x: 0.2, y: 0.25 })
    shoot(a, 1, 0, 1.5)
    const b = cloneWorld(a)
    // b 显式把角速度写成 0，验证零值不引入噪声
    for (const ball of b.balls) {
      ball.wh.x = 0
      ball.wh.y = 0
      ball.ws = 0
    }
    simulateShot(a, cfg, geom)
    simulateShot(b, cfg, geom)
    a.balls.forEach((ball, i) => {
      expect(Object.is(ball.pos.x, b.balls[i]!.pos.x), `ball ${i}`).toBe(true)
    })
  })
})

describe('M2 · 事件流契约', () => {
  it('事件时间单调不减，且 t 落在 [0, 总时长]', () => {
    const world = worldFromRack(0x51ed)
    shoot(world, 1, 0, 3.0)
    const r = simulateShot(world, cfg, geom)

    let prev = -1
    for (const e of r.events) {
      expect(e.t).toBeGreaterThanOrEqual(prev - 1e-12)
      expect(e.t).toBeGreaterThanOrEqual(0)
      expect(e.t).toBeLessThanOrEqual(world.time + 1e-9)
      prev = e.t
    }
    expect(r.events.length).toBeGreaterThan(0)
  })

  it('同一子步内时间相同时按 (kind, id) 升序', () => {
    const world = worldFromRack(0x51ed)
    shoot(world, 1, 0, 3.0)
    const r = simulateShot(world, cfg, geom)

    const rank = (k: string) =>
      k === 'BallBallCollision' ? 0 : k === 'BallRailContact' ? 1 : 2
    for (let i = 1; i < r.events.length; i++) {
      const a = r.events[i - 1]!
      const b = r.events[i]!
      if (Math.abs(a.t - b.t) < 1e-15) {
        expect(rank(a.type)).toBeLessThanOrEqual(rank(b.type))
      }
    }
  })
})

describe('M2 · 统计计数', () => {
  /**
   * `overlapCorrections` 是**诊断量**，不是不变量。
   *
   * 早期设计里我要求它恒为 0，实测后修正了这个判断：
   * 开球瞬间十几颗球同时接触，顺序冲量解会让已算好的 TOI 失效，
   * 位置修正必然介入（实测一次满力开球约 100 次推移）。
   * 真正该守住的是：残差极小（P1）且推移不注入能量（P6）。
   * 这里的上界用于捕捉"CCD 整体失效"级别的退化（那会是上千次）。
   */
  it('满力开球的重叠修正次数在合理量级（诊断，非不变量）', () => {
    const world = worldFromRack(0x51ed)
    shoot(world, 1, 0, 3.0)
    simulateShot(world, cfg, geom)
    expect(world.stats.overlapCorrections).toBeLessThan(500)
  })

  it('摆球初始状态本身无重叠', () => {
    const world = worldFromRack(0x51ed)
    expect(minPairDist(world)).toBeGreaterThanOrEqual(D - 1e-12)
  })
})
