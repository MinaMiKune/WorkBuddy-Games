/**
 * 对局控制器（04）：唯一的状态机与唯一的 `beginShot()`。
 *
 * 人类与 AI 产出**同一个** `ShotCommand`，走同一套前置校验 —— 不允许出现 AI 专用分支。
 * 敏感状态（group / turn / winner / pendingBallInHand）只在 `applyResolution()` 写入。
 */

import { DEFAULT_PHYSICS_CONFIG, TABLE_GEOMETRY } from '../core/physics/config'
import { stepWorld } from '../core/physics/step'
import type { PhysicsEvent, WorldState } from '../core/physics/types'
import { cloneWorld, launchCue, worldFromRack } from '../core/physics/world'
import { FIXED_DT } from '../core/table/constants'
import { resolveShot } from '../rules/resolve-shot'
import { isValidCuePlacement } from '../rules/placement'
import { groupOf } from '../rules/groups'
import { otherPlayer, type GameState, type Group, type PlayerId, type ShotSnapshot, type ShotVerdict } from '../rules/types'
import { clampBreakPower, powerToSpeed } from './power'
import { initialGameState, type AiLevel, type MatchMode, type Phase } from './state'

export interface ShotCommand {
  /** 击球方向（台面坐标，弧度） */
  readonly angle: number
  readonly power: number
  readonly topSpin: number
  readonly sideSpin: number
}

const CFG = DEFAULT_PHYSICS_CONFIG
const GEOM = TABLE_GEOMETRY

export class MatchController {
  world: WorldState
  state: GameState
  phase: Phase = 'AIMING'
  mode: MatchMode = 'AI'
  aiLevel: AiLevel = 'NORMAL'

  /** 本杆已产生的事件（RESOLVING 时一次性交给规则与音频） */
  events: PhysicsEvent[] = []
  verdict: ShotVerdict | null = null
  snapshot: ShotSnapshot | null = null
  /** 由 UI 读取后清空，用于状态条与音效 */
  pendingKeys: string[] = []

  private accumulator = 0
  private resumePhase: Phase = 'AIMING'
  private seed: number

  constructor(seed = 0x9e3779b9, mode: MatchMode = 'AI', aiLevel: AiLevel = 'NORMAL') {
    this.seed = seed
    this.mode = mode
    this.aiLevel = aiLevel
    this.world = worldFromRack(seed)
    this.state = initialGameState(ruleBalls(this.world))
  }

  // ── 只读视图 ──────────────────────────────────────────────
  get balls() {
    return this.world.balls
  }

  get isAiTurn(): boolean {
    return this.mode === 'AI' && this.state.turn === 1 && this.phase !== 'GAME_OVER'
  }

  groupRemaining(g: Group): number {
    return this.world.balls.filter((b) => !b.pocketed && groupOf(b.id) === g).length
  }

  onEight(player: PlayerId): boolean {
    const g = this.state.group[player]
    return g !== null && this.groupRemaining(g) === 0
  }

  get canInteract(): boolean {
    return this.phase === 'AIMING' || this.phase === 'CHARGING'
  }

  // ── 击球 ──────────────────────────────────────────────────
  beginShot(cmd: ShotCommand): boolean {
    if (!this.canInteract) return false
    if (this.world.balls[0]!.pocketed) return false

    this.snapshot = {
      shooter: this.state.turn,
      groupOfShooter: this.state.group[this.state.turn] ?? 'OPEN',
      onEight: this.onEight(this.state.turn),
      isBreakShot: this.state.isBreakShot,
      cueBallPos: { x: this.world.balls[0]!.pos.x, y: this.world.balls[0]!.pos.y },
    }

    const power = clampBreakPower(cmd.power, this.state.isBreakShot)
    launchCue(
      this.world,
      {
        dirX: Math.cos(cmd.angle),
        dirY: Math.sin(cmd.angle),
        speed: powerToSpeed(power),
        topSpin: cmd.topSpin,
        sideSpin: cmd.sideSpin,
      },
      CFG,
    )

    this.events = []
    this.accumulator = 0
    // 杆内计时必须清零：world.time 是本杆的模拟秒数（T_SHOT_MAX 的判据），
    // 跨杆累计会让第二杆起"一上来就超时"，只模拟一步就结算。
    this.world.time = 0
    this.world.restSteps = 0
    this.phase = 'SHOT_IN_FLIGHT'
    return true
  }

  /** 每帧驱动；dt 为真实秒（内部转成固定步长，帧率不影响结果） */
  update(dt: number): void {
    if (this.phase !== 'SHOT_IN_FLIGHT') return
    this.accumulator += Math.min(dt, 0.1)
    let steps = 0
    while (this.accumulator >= FIXED_DT && steps < 8) {
      const r = stepWorld(this.world, CFG, GEOM)
      for (const e of r.events) this.events.push(e)
      this.accumulator -= FIXED_DT
      steps += 1
      if (r.allAtRest || this.world.time >= CFG.maxStepsPerShot * FIXED_DT) {
        this.applyResolution()
        return
      }
    }
  }

  /** RESOLVING：唯一的状态写入口 */
  private applyResolution(): void {
    if (!this.snapshot) return
    const { verdict, nextState } = resolveShot(this.snapshot, this.events, this.state)
    this.verdict = verdict

    if (verdict.respot) {
      const eight = this.world.balls[8]!
      eight.pos.x = verdict.respot.pos.x
      eight.pos.y = verdict.respot.pos.y
      eight.prevPos.x = eight.pos.x
      eight.prevPos.y = eight.pos.y
      eight.pocketed = false
      eight.vel.x = 0
      eight.vel.y = 0
      eight.wh.x = 0
      eight.wh.y = 0
    }

    this.state = nextState
    this.pendingKeys = messageKeysOf(verdict)
    this.events = []
    this.snapshot = null

    if (verdict.outcome === 'WIN' || verdict.outcome === 'LOSE') {
      this.phase = 'GAME_OVER'
    } else if (verdict.ballInHand) {
      this.phase = 'AWAITING_PLACEMENT'
    } else {
      this.phase = 'AIMING'
    }
  }

  // ── 自由球 ────────────────────────────────────────────────
  canPlaceAt(p: { x: number; y: number }): boolean {
    return isValidCuePlacement(p, ruleBalls(this.world), false)
  }

  confirmPlacement(p: { x: number; y: number }): boolean {
    if (this.phase !== 'AWAITING_PLACEMENT') return false
    if (!this.canPlaceAt(p)) return false
    const cue = this.world.balls[0]!
    cue.pos.x = p.x
    cue.pos.y = p.y
    cue.prevPos.x = p.x
    cue.prevPos.y = p.y
    cue.pocketed = false
    cue.vel.x = 0
    cue.vel.y = 0
    cue.wh.x = 0
    cue.wh.y = 0
    cue.ws = 0
    this.phase = 'AIMING'
    return true
  }

  // ── 暂停 / 退出 ───────────────────────────────────────────
  pause(): void {
    if (this.phase === 'SHOT_IN_FLIGHT' || this.phase === 'PAUSED' || this.phase === 'GAME_OVER') return
    this.resumePhase = this.phase
    this.phase = 'PAUSED'
  }

  resume(): void {
    if (this.phase !== 'PAUSED') return
    this.phase = this.resumePhase
  }

  resign(): void {
    if (this.phase === 'GAME_OVER') return
    this.state = { ...this.state, winner: otherPlayer(this.state.turn) }
    this.verdict = {
      fouls: [],
      groupAssignment: null,
      continueTurn: false,
      nextTurn: otherPlayer(this.state.turn),
      ballInHand: false,
      outcome: 'LOSE',
      outcomeCode: 'F4-01',
      winner: otherPlayer(this.state.turn),
      notes: ['RESIGN'],
    }
    this.phase = 'GAME_OVER'
  }

  restart(mode = this.mode, aiLevel = this.aiLevel): void {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0
    this.world = worldFromRack(this.seed)
    this.state = initialGameState(ruleBalls(this.world))
    this.mode = mode
    this.aiLevel = aiLevel
    this.phase = 'AIMING'
    this.events = []
    this.verdict = null
    this.snapshot = null
    this.pendingKeys = []
    this.accumulator = 0
  }

  /** 存档（暂停/切后台恢复用） */
  serialize(): string {
    return JSON.stringify({ world: cloneWorld(this.world), state: this.state, phase: this.phase })
  }
}

export function ruleBalls(world: WorldState) {
  return world.balls.map((b) => ({
    id: b.id,
    p: { x: b.pos.x, y: b.pos.y },
    status: (b.pocketed ? 'POCKETED' : 'ON_TABLE') as 'ON_TABLE' | 'POCKETED',
  }))
}

function messageKeysOf(v: ShotVerdict): string[] {
  const keys: string[] = []
  if (v.fouls[0]) keys.push(v.fouls[0])
  if (v.outcomeCode) keys.push(v.outcomeCode)
  if (v.groupAssignment) keys.push(v.groupAssignment[0] === 'SOLIDS' ? 'GROUP_SOLIDS' : 'GROUP_STRIPES')
  if (v.ballInHand) keys.push('BIH_GRANTED')
  return keys
}
