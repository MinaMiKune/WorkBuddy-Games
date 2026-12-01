/**
 * 音频（ADR-0009）：**实时合成**，0 素材文件、0 授权风险，且能按 vRel/vN 连续变化。
 *
 * 总线顺序（顺序错了动态就反了）：
 *   sfxBus → comp1 → comp2 → masterGain → destination   ← master 必须在压缩**之后**
 *
 * iOS：AudioContext 只能在**用户手势内**创建并 resume；之后每次 pointerdown 都复查 state
 * （来电/锁屏会再次挂起）。加载期绝不创建。
 */

export interface AudioSettings {
  muted: boolean
  master: number
  music: number
  haptics: boolean
  reducedMotion: boolean
}

type Ctx = AudioContext

export class AudioEngine {
  private ctx: Ctx | null = null
  private master: GainNode | null = null
  private sfx: GainNode | null = null
  private noise: AudioBuffer | null = null
  private ambientNodes: AudioNode[] = []
  private settings: AudioSettings

  constructor(settings: AudioSettings) {
    this.settings = settings
  }

  get unlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running'
  }

  /** 必须在 pointerdown 里调用；可重复调用（用于锁屏后恢复） */
  unlock(): void {
    if (!this.ctx) {
      const AC = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AC) return
      this.ctx = new AC()
      this.buildGraph()
    }
    if (this.ctx.state !== 'running') void this.ctx.resume()
  }

  private buildGraph(): void {
    const ctx = this.ctx!
    this.sfx = ctx.createGain()
    this.sfx.gain.value = 1
    const comp1 = ctx.createDynamicsCompressor()
    comp1.threshold.value = -18
    comp1.ratio.value = 4
    const comp2 = ctx.createDynamicsCompressor()
    comp2.threshold.value = -8
    comp2.ratio.value = 8
    this.master = ctx.createGain()
    this.master.gain.value = this.settings.muted ? 0 : this.settings.master

    this.sfx.connect(comp1)
    comp1.connect(comp2)
    comp2.connect(this.master)
    this.master.connect(ctx.destination)

    // 预生成 2 秒白噪声，后续所有噪声类音色复用（不每杆新建 buffer）
    const len = ctx.sampleRate * 2
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    let seed = 22222
    for (let i = 0; i < len; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      data[i] = (seed / 0xffffffff) * 2 - 1
    }
  }

  setSettings(s: AudioSettings): void {
    this.settings = s
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(s.muted ? 0 : s.master, this.ctx.currentTime, 0.02)
    }
  }

  private now(): number {
    return this.ctx?.currentTime ?? 0
  }

  private noiseSource(): AudioBufferSourceNode | null {
    if (!this.ctx || !this.noise) return null
    const src = this.ctx.createBufferSource()
    src.buffer = this.noise
    src.loop = true
    return src
  }

  /** 通用一层：噪声 + 滤波 + 指数包络 */
  private burst(opts: {
    at?: number
    duration: number
    gain: number
    filter: BiquadFilterType
    freq: number
    q?: number
    bodyFreq?: number
    bodyGain?: number
  }): void {
    if (!this.ctx || !this.sfx || this.settings.muted) return
    const ctx = this.ctx
    const t = opts.at ?? this.now()
    const src = this.noiseSource()
    if (!src) return
    const filter = ctx.createBiquadFilter()
    filter.type = opts.filter
    filter.frequency.value = opts.freq
    filter.Q.value = opts.q ?? 1.2
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(opts.gain, t + 0.003)
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.duration)
    src.connect(filter)
    filter.connect(g)
    g.connect(this.sfx)
    src.start(t)
    src.stop(t + opts.duration + 0.02)

    if (opts.bodyFreq) {
      const osc = ctx.createOscillator()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(opts.bodyFreq, t)
      osc.frequency.exponentialRampToValueAtTime(opts.bodyFreq * 0.86, t + opts.duration)
      const og = ctx.createGain()
      og.gain.setValueAtTime(0, t)
      og.gain.linearRampToValueAtTime(opts.bodyGain ?? 0.2, t + 0.004)
      og.gain.exponentialRampToValueAtTime(0.0001, t + opts.duration)
      osc.connect(og)
      og.connect(this.sfx)
      osc.start(t)
      osc.stop(t + opts.duration + 0.02)
    }
  }

  // ── 事件 ────────────────────────────────────────────────
  cueStrike(power: number): void {
    const p = Math.max(0, Math.min(1, power))
    this.burst({
      duration: 0.07 + p * 0.05,
      gain: 0.12 + p * 0.4,
      filter: 'bandpass',
      freq: 860 + p * 1400,
      bodyFreq: 118 + p * 50,
      bodyGain: 0.16 + p * 0.16,
    })
    this.vibrate(8) // 输入反馈：发射，一杆一次
  }

  breakCrack(): void {
    this.burst({ duration: 0.42, gain: 0.75, filter: 'bandpass', freq: 2200, bodyFreq: 44, bodyGain: 0.5 })
    this.vibrate([0, 24, 45, 14]) // 开球：通道 A，不与发射叠加
  }

  ballCollide(vRel: number): void {
    const x = Math.min(1, vRel / 4)
    if (x < 0.02) return
    this.burst({ duration: 0.05 + x * 0.03, gain: 0.06 + x * 0.4, filter: 'bandpass', freq: 2500 + x * 900, q: 1.5 })
  }

  railHit(vN: number): void {
    const x = Math.min(1, vN / 4)
    if (x < 0.02) return
    // 撞库必须明显比撞球"闷"：这是 F3 唯一的听觉线索
    this.burst({ duration: 0.07 + x * 0.03, gain: 0.05 + x * 0.3, filter: 'lowpass', freq: 900, bodyFreq: 90, bodyGain: 0.1 })
  }

  pocket(vAtPocket?: number): void {
    const x = vAtPocket === undefined ? 0.6 : Math.min(1, vAtPocket / 4)
    this.burst({ duration: 0.16, gain: 0.28 + x * 0.2, filter: 'lowpass', freq: 700, bodyFreq: 150, bodyGain: 0.22 })
    // 回袋音：进袋后 260–520ms 的"俱乐部感"
    this.burst({ at: this.now() + 0.26 + x * 0.26, duration: 0.12, gain: 0.14, filter: 'lowpass', freq: 420, bodyFreq: 70, bodyGain: 0.12 })
    this.vibrate(12)
  }

  foul(): void {
    this.burst({ duration: 0.22, gain: 0.3, filter: 'bandpass', freq: 320, q: 2, bodyFreq: 96, bodyGain: 0.2 })
    this.vibrate([0, 30, 60, 30])
  }

  respot(): void {
    this.burst({ duration: 0.14, gain: 0.18, filter: 'bandpass', freq: 1200 })
  }

  turnSwitch(): void {
    this.burst({ duration: 0.08, gain: 0.1, filter: 'bandpass', freq: 1600 })
  }

  win(): void {
    for (const [i, f] of [392, 494, 587, 784].entries()) {
      this.burst({ at: this.now() + i * 0.11, duration: 0.3, gain: 0.16, filter: 'bandpass', freq: f, bodyFreq: f / 2, bodyGain: 0.12 })
    }
    this.vibrate([0, 40, 60, 40, 60, 80])
  }

  lose(): void {
    for (const [i, f] of [330, 262, 196].entries()) {
      this.burst({ at: this.now() + i * 0.14, duration: 0.34, gain: 0.16, filter: 'bandpass', freq: f, bodyFreq: f / 2, bodyGain: 0.12 })
    }
    this.vibrate([0, 60, 80, 60])
  }

  uiClick(): void {
    this.burst({ duration: 0.04, gain: 0.08, filter: 'bandpass', freq: 1400 })
  }

  // ── 底噪（"只有底噪没有音乐"是可接受的成品状态） ──────────
  startAmbience(): void {
    if (!this.ctx || !this.sfx || this.ambientNodes.length > 0) return
    const src = this.noiseSource()
    if (!src) return
    const lp = this.ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 6000
    const hp = this.ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 40
    const g = this.ctx.createGain()
    g.gain.value = 0.012 * this.settings.music
    src.connect(lp)
    lp.connect(hp)
    hp.connect(g)
    g.connect(this.sfx)
    src.start()
    this.ambientNodes = [src, g]
  }

  stopAll(): void {
    for (const n of this.ambientNodes) {
      if (n instanceof AudioBufferSourceNode) {
        try {
          n.stop()
        } catch {
          /* 已停止 */
        }
      }
      n.disconnect()
    }
    this.ambientNodes = []
  }

  // ── 触感（reducedMotion 时全关；muted 只关音频不关触感） ────
  private vibrate(pattern: number | number[]): void {
    if (!this.settings.haptics || this.settings.reducedMotion) return
    const nav = globalThis.navigator as Navigator & { vibrate?: (p: number | number[]) => boolean }
    nav.vibrate?.(pattern)
  }
}
