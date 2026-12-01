/**
 * 台面几何常量 —— **全项目唯一数字来源**（architecture.md §5.2）。
 * 归一化单位：台面长度 = 1.0。
 *
 * px 规格来自 art-bible（以 880px 台长为基准），只允许经 pxSpec() 换算。
 * 禁止在渲染或物理代码里出现 880 / 20 / 42 这类像素魔数。
 */

export const TABLE_LENGTH = 1.0 as const
export const TABLE_WIDTH = 0.5 as const

/** art-bible 的 px 基准（可玩区台长 880px） */
export const REF_TABLE_PX = 880 as const

/** px（art-bible 规格）→ 归一化单位 */
export function pxSpec(px: number): number {
  return px / REF_TABLE_PX
}

/**
 * 球半径 = 1/88 → 直径 = 1/44。
 * 与 art-bible 冻结的「可玩区 880 × 440、球径 20px」逐位一致（880/44 = 20）。
 * concept §6.1 应写「球**直径** : 台面长 = 1 : 44.0」。
 */
export const BALL_R = 1 / 88
export const BALL_D = 2 * BALL_R // = 1/44

/** 球直径的像素值（测试用，验证与 art-bible 对齐） */
export function ballDiameterInPx(refPx: number = REF_TABLE_PX): number {
  return BALL_D * refPx
}

/** 开球区（厨房）右边界 */
export const HEAD_STRING_X = 0.25

/** 脚点 */
export const FOOT_SPOT = { x: 0.75, y: 0.25 } as const

/**
 * 袋口开口宽（= 通过宽度，玩家的"洞有多宽"就是它）：
 *   角袋 m_c = 2.1 × 球径 = 42px；中袋 m_s = 2.2 × 球径 = 44px（concept §10-11 锁定）
 */
export const CORNER_MOUTH = 2.1 * BALL_D
export const SIDE_MOUTH = 2.2 * BALL_D

/**
 * 库边端点距角点的**让位量**。
 *
 * ⚠️ 角袋是 `m_c / √2`，**不是** `m_c / 2`。
 * 因为弦的两个端点在 (a,0) 与 (0,a)，弦长 = a√2。
 * 令弦长 = m_c ⇒ a = m_c/√2 = 29.70px。
 * 若误取 m_c/2 = 21px，实际开口只有 29.70px，比标称窄 29.3%，所有角袋都会难进 —— 这是实测抓到的 bug。
 *
 * 中袋是直的，两端在 (0.5±a_s, 0)，开口 = 2·a_s ⇒ a_s = m_s/2 = 22px。
 */
export const CORNER_JAW_CUT = CORNER_MOUTH / Math.SQRT2
export const SIDE_JAW_CUT = SIDE_MOUTH / 2

/**
 * 捕获圆半径 = 开口宽 / 2（语义自洽：开口宽度就是通行宽度，无隐藏宽容度）。
 *
 * 圆心由切点不变量确定（见 pockets.ts 与 architecture.md §5.4）：
 *   captureCenter = mouthMid + outwardNormal × R
 * 代入 a = m_c/√2、R = m_c/2 后可验算：角袋的圆心**恰好收敛到角点**，
 * 即"圆心在角点、半径 = 半开口"与"切点圆心"是同一个解（两条路径收敛，不是两个候选）。
 */
export const CORNER_CAPTURE_R = CORNER_MOUTH / 2
export const SIDE_CAPTURE_R = SIDE_MOUTH / 2

/** 三角摆球：相切，无缝隙 */
export const RACK_GAP = 0 as const

/** 全静止判定：连续固定步数（冻结 = 12） */
export const REST_STEPS_REQUIRED = 12 as const

/** 物理固定步长（冻结 = 1/120 s） */
export const FIXED_DT = 1 / 120

/** 球心活动域（不含袋口喉部） */
export const ACTIVITY_MIN_X = BALL_R
export const ACTIVITY_MAX_X = TABLE_LENGTH - BALL_R
export const ACTIVITY_MIN_Y = BALL_R
export const ACTIVITY_MAX_Y = TABLE_WIDTH - BALL_R
