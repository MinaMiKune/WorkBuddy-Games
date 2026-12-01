/**
 * 位级相等 —— 确定性断言专用（ADR-0006 第 2 层）。
 * 用 Object.is 以区分 -0 与 +0：能区分才说明"真的逐位一致"。
 */
export function bitEqual(a: number, b: number): boolean {
  return Object.is(a, b)
}

export interface BitPoint {
  readonly x: number
  readonly y: number
}

export function bitsEqual(a: BitPoint, b: BitPoint): boolean {
  return Object.is(a.x, b.x) && Object.is(a.y, b.y)
}

/** 返回差异描述，便于断言失败时直接看到"哪一个分量、差多少 ULP" */
export function describeBitDiff(a: BitPoint, b: BitPoint): string {
  const parts: string[] = []
  if (!Object.is(a.x, b.x)) parts.push(`x: ${a.x} !== ${b.x} (Δ=${a.x - b.x})`)
  if (!Object.is(a.y, b.y)) parts.push(`y: ${a.y} !== ${b.y} (Δ=${a.y - b.y})`)
  return parts.join('; ')
}
