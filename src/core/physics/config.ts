import { BALL_R, FIXED_DT, REST_STEPS_REQUIRED } from '../table/constants'
import { buildCushions } from '../table/colliders'
import { buildPockets } from '../table/pockets'
import type { TableGeometry } from './sweep'
import type { PhysicsConfig } from './types'

/**
 * 物理参数 —— **数值唯一真源是 GDD 01 §3**，此处只做落地。
 * 改数值不需要改任何逻辑代码。
 */

/**
 * 侧旋每步衰减因子 = exp(-dt/τ)，τ = 6.0s，dt = 1/120。
 * **编译期算好的字面量**：运行时绝不调用 Math.exp（超越函数跨引擎尾数不一致，
 * 会破坏"重放 100 次逐位相等"）。与 GDD 公式等价。
 */
export const SPIN_DECAY_PER_STEP = 0.9986120746085267

export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = {
  dt: FIXED_DT,
  ballRadius: BALL_R,

  /** 0.118110 = 0.30 m/s²（纯滚动阻力，不是 μ·g） */
  rollingDecel: 0.118110,
  /** 0.772441 = μ_s·g = 0.20 × 9.81 m/s² */
  slidingDecel: 0.772441,
  /** |u_floor| 低于此值转滚动 */
  slideEps: 0.01,

  ballRestitution: 0.95,
  cushionRestitution: 0.75,
  cushionFriction: 0.2,

  spinDecayPerStep: SPIN_DECAY_PER_STEP,
  /** 全局唯一定义"右塞往哪边拐"；实机发现反了就翻它，不动公式 */
  sideSpinSign: 1,

  /** v_stop = 0.004 台面长/秒 ≈ 1 cm/s */
  restSpeedEps: 0.004,
  restStepsRequired: REST_STEPS_REQUIRED,

  maxToiIterationsPerStep: 16,
  /**
   * T_SHOT_MAX = 32s（策划裁决）。推导：两相模型下 a_roll 保持 0.118，
   * 满力自由滚停 ≈ 37–38s，取 32s 覆盖 95% 分位。
   * **不能为了压进计时器而抬 a_roll**——那会破坏"满力开球跑 3–4 个台面长"的真实感。
   * 我们实测的 V_MAX 单球自由滚停 = 27.79s（滑动 1.60 + 滚动 26.19），32s 有 4.2s 余量。
   */
  maxStepsPerShot: 32 * 120,
}

/** 台面几何（库边 + 袋口），全项目共用一份，只读 */
export const TABLE_GEOMETRY: TableGeometry = {
  cushions: buildCushions(),
  pockets: buildPockets(),
}
