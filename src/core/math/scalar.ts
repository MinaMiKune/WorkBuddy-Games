export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export function clamp01(v: number): number {
  return clamp(v, 0, 1)
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/**
 * 向零逼近一个固定步长且**不越过零点**。
 * 这是"球永远停不下来"的头号成因的解法（ADR-0002 §1）：
 * 绝不允许 v = v - sign(v)*k 这种写法跨越零点后反向振荡。
 */
export function approachZero(v: number, step: number): number {
  if (v > 0) return v - step > 0 ? v - step : 0
  if (v < 0) return v + step < 0 ? v + step : 0
  return 0
}

export function sign(v: number): number {
  return v > 0 ? 1 : v < 0 ? -1 : 0
}
