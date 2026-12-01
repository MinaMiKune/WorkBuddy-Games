/**
 * 输入 → 击球的映射（GDD 02 §2.2–2.3、01 §6.2）。
 *
 * 两层曲线是**刻意分开**的：
 *   拖拽距离 → power：**线性**（DRAG_GAMMA = 1.00）
 *   power → 母球初速：**幂律** POWER_EXP = 1.20
 * 低力度的精细控制由后者提供，不由拖拽曲线提供。
 */

export const DRAG_DEADZONE = 12 // px
export const DRAG_RANGE = 188 // px（D1 = 12 + 188 = 200px）
export const POWER_EXP = 1.2
export const V_MAX = 4.330709 // 台面长/秒 = 11 m/s
export const P_MIN_BREAK = 0.55
export const SPIN_MAX = 0.6
export const SPIN_DRAG_MAX = 16 // px

export function dragToPower(distancePx: number): number {
  const raw = (distancePx - DRAG_DEADZONE) / DRAG_RANGE
  return raw < 0 ? 0 : raw > 1 ? 1 : raw
}

/** 开球杆在**输入与显示两层**同时钳到 55%，玩家看到的百分比 == 传给物理的百分比 */
export function clampBreakPower(power: number, isBreakShot: boolean): number {
  return isBreakShot ? Math.max(power, P_MIN_BREAK) : power
}

export function powerToSpeed(power: number): number {
  return V_MAX * Math.pow(power, POWER_EXP)
}

/** 旋转控件位移 → 杆法量（±0.6） */
export function dragToSpin(offsetPx: number): number {
  const v = (offsetPx / SPIN_DRAG_MAX) * SPIN_MAX
  return v < -SPIN_MAX ? -SPIN_MAX : v > SPIN_MAX ? SPIN_MAX : v
}
