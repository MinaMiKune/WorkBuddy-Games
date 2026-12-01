/**
 * 二维向量与标量工具 —— 纯函数，零依赖，禁止超越函数（确定性要求，见 ADR-0002）。
 * 单位：台面长度 = 1.0。
 */

export interface Vec2 {
  readonly x: number
  readonly y: number
}

export interface MutableVec2 {
  x: number
  y: number
}

export const ZERO: Vec2 = { x: 0, y: 0 }

export function vec(x: number, y: number): Vec2 {
  return { x, y }
}

export function mutable(x = 0, y = 0): MutableVec2 {
  return { x, y }
}

export function copy(a: Vec2): Vec2 {
  return { x: a.x, y: a.y }
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y }
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y }
}

export function scale(a: Vec2, k: number): Vec2 {
  return { x: a.x * k, y: a.y * k }
}

export function addScaled(a: Vec2, b: Vec2, k: number): Vec2 {
  return { x: a.x + b.x * k, y: a.y + b.y * k }
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y
}

/** 叉积的标量分量（z 分量） */
export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x
}

/** 模长。用 sqrt(x²+y²)，**禁止 Math.hypot**（尾数差异会破坏位级确定性） */
export function len(a: Vec2): number {
  return Math.sqrt(a.x * a.x + a.y * a.y)
}

export function lenSq(a: Vec2): number {
  return a.x * a.x + a.y * a.y
}

export function dist(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return Math.sqrt(dx * dx + dy * dy)
}

export function distSq(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return dx * dx + dy * dy
}

/** 单位化；零向量返回 ZERO（不做 NaN 传播） */
export function normalize(a: Vec2): Vec2 {
  const l = len(a)
  return l > 0 ? { x: a.x / l, y: a.y / l } : ZERO
}

/** 逆时针旋转 90°（用于取法线） */
export function perp(a: Vec2): Vec2 {
  return { x: -a.y, y: a.x }
}

export function lerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}
