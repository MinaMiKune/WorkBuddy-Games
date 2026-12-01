import type { MutableVec2, Vec2 } from '../math/vec2'
import type { RailId } from '../table/colliders'
import type { PocketId } from '../table/pockets'

/** 0 = 母球；1..15 = 目标球。数组下标 == id */
export type BallId = number
export const CUE_BALL: BallId = 0
export const BALL_COUNT = 16

export interface SpinState {
  /** +1 高杆跟进 / -1 低杆回拉 */
  readonly topSpin: number
  /** +1 右塞 / -1 左塞 */
  readonly sideSpin: number
}

export const NO_SPIN: SpinState = { topSpin: 0, sideSpin: 0 }

export interface BallState {
  readonly id: BallId
  pos: MutableVec2
  /** 渲染插值用；不参与物理 */
  prevPos: MutableVec2
  vel: MutableVec2
  /**
   * 水平轴角速度（滚动自旋），单位 rad/s（归一化长度）。
   * GDD 01 §3 的滑动/滚动两相模型的核心状态：`u_floor` 由它与 vel 共同决定。
   * 高杆/低杆**不是补丁**，而是它残余量的自然结果。
   */
  wh: MutableVec2
  /** 垂直轴角速度（侧旋），只影响撞库后的反弹角 */
  ws: number
  pocketed: boolean
  /** 滚动角（纯表现量，物理不读；但参与确定性重放） */
  rollAngle: number
}

export interface PhysicsStats {
  /** 单步 TOI 迭代触顶次数（测试要求恒为 0） */
  toiOverflow: number
  /** 越界兜底被触发的次数（测试要求恒为 0） */
  safetyClamp: number
  /**
   * 重叠修正被触发的次数 —— **诊断量，不是不变量**。
   * 密堆（开球瞬间十几颗球同时接触）时顺序冲量解会让已算好的 TOI 失效，
   * 位置修正必然介入（实测一次满力开球约 100 次推移），这是正常行为。
   * 它用来抓"CCD 整体失效"级别退化成千次的情况。
   * 真正守住的是：P1 残差 ≤ 1e-6，且推移只改位置不改速度（不注入能量）。
   */
  overlapCorrections: number
}

export interface WorldState {
  readonly balls: BallState[]
  /** 本杆已模拟秒数（事件时间戳的基准） */
  time: number
  /** 连续静止固定步计数 */
  restSteps: number
  readonly stats: PhysicsStats
}

/**
 * 物理事件 —— **与 GDD 00 §6 契约3 逐字一致**（冻结命名，不得改名）。
 *
 * `t` = 该杆开始以来的**模拟时间，单位秒**（= stepIndex × dt + toi），单调不减。
 * **不是帧号、不是 performance.now()**：音频层用 `playAt(id, ctxTimeAtFire + t)` 排程，
 * 基准写死在这里，禁止任何调用方换成别的时钟。
 *
 * 强度字段（EVT-1 / EVT-2，音频层唯一的上游需求）：
 * - `vRel`：球-球碰撞的**法向相对速度标量**（接近速度为正值，单位：台面长/秒）
 * - `vN`  ：球-库碰撞的**法向速度标量**（正值为砸库力度）
 * 两者都是施加冲量那一步已经算出来的量，不改物理行为；规则层**不得读取**。
 */
export type PhysicsEvent =
  | {
      readonly type: 'BallBallCollision'
      readonly a: BallId
      readonly b: BallId
      readonly t: number
      readonly vRel: number
    }
  | {
      readonly type: 'BallRailContact'
      readonly ball: BallId
      readonly rail: RailId
      readonly t: number
      readonly vN: number
    }
  | {
      readonly type: 'BallPocketed'
      readonly ball: BallId
      readonly pocket: PocketId
      readonly t: number
      /**
       * 入袋瞬间球速标量（台面长/秒）。**可选**：只服务音频
       * （"轻轻滚进" vs "砸进袋" 的增益与下坠音时长插值），
       * 缺失时音频回落固定电平，不影响任何判定。
       */
      readonly vAtPocket?: number
    }

export interface StepResult {
  readonly world: WorldState
  readonly events: readonly PhysicsEvent[]
  readonly allAtRest: boolean
}

export interface PhysicsConfig {
  readonly dt: number
  readonly ballRadius: number

  /** 滚动摩擦减速度（纯滚动阻力，不是 μ·g）。GDD 01 §3：0.118110 = 0.30 m/s² */
  readonly rollingDecel: number
  /** 滑动摩擦减速度（= μ_s·g）。GDD 01 §3：0.772441 = 0.20×9.81 m/s² */
  readonly slidingDecel: number
  /** 滑动/滚动判定阈值（|u_floor| 低于此值转滚动）。GDD：0.01 */
  readonly slideEps: number

  readonly ballRestitution: number
  readonly cushionRestitution: number
  /** 库边切向摩擦系数 */
  readonly cushionFriction: number

  /**
   * 侧旋每步衰减因子（**编译期算好的常量**）。
   * GDD 公式是 `ws *= exp(-dt/τ)`，τ=6.0s，dt=1/120 → 0.998612074…
   * 运行时只做乘法：Math.exp 属超越函数，跨引擎尾数不一致会破坏位级确定性。
   */
  readonly spinDecayPerStep: number
  /** 全局唯一的"右塞往哪边拐"定义；实机发现反了就翻这个符号，不要动公式 */
  readonly sideSpinSign: number

  readonly restSpeedEps: number
  readonly restStepsRequired: number
  readonly maxToiIterationsPerStep: number
  /** 单杆最大模拟步数（T_SHOT_MAX 强制停止） */
  readonly maxStepsPerShot: number
}

export function ballAt(world: WorldState, id: number): BallState {
  const b = world.balls[id]
  if (!b) throw new Error(`[physics] invalid ball id: ${id}`)
  return b
}

export function makeBall(id: BallId, pos: Vec2): BallState {
  return {
    id,
    pos: { x: pos.x, y: pos.y },
    prevPos: { x: pos.x, y: pos.y },
    vel: { x: 0, y: 0 },
    wh: { x: 0, y: 0 },
    ws: 0,
    pocketed: false,
    rollAngle: 0,
  }
}
