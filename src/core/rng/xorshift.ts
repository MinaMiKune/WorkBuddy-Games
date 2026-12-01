/**
 * 可播种 PRNG（xorshift32）—— **只允许 AI 决策噪声使用**。
 * 物理层禁止任何随机数（ADR-0002 §12）。
 */

export interface Rng {
  /** 下一个 uint32 */
  next(): number
  /** [0,1) 均匀 */
  nextFloat(): number
  /** 整数 [0, n) */
  nextInt(n: number): number
  /** 当前内部状态（用于快照/复现） */
  state(): number
}

export function createRng(seed: number): Rng {
  // 避免 0 状态（xorshift 的固定点）
  let s = seed >>> 0 || 0x9e3779b9

  const next = (): number => {
    s ^= s << 13
    s >>>= 0
    s ^= s >>> 17
    s ^= s << 5
    s >>>= 0
    return s
  }

  return {
    next,
    nextFloat: () => next() / 0x100000000,
    nextInt: (n: number) => (n <= 0 ? 0 : next() % n),
    state: () => s,
  }
}

/** 原地 Fisher–Yates（确定性，供摆球与 AI 候选排序用） */
export function shuffleInPlace<T>(arr: T[], rng: Rng): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.nextInt(i + 1)
    const a = arr[i] as T
    const b = arr[j] as T
    arr[i] = b
    arr[j] = a
  }
  return arr
}
