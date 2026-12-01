/**
 * 装配层：唯一允许 import 全部层的地方。
 *
 * 每帧顺序（ADR v2 §3）：物理步 → 场景同步 → 相机 → 渲染 → HUD。
 * 音频只订阅事件，绝不在物理步进里调用。
 */

import { AudioEngine } from '../audio/engine'
import { computeAim } from '../game/aim'
import { chooseShot, thinkTimeOf } from '../game/ai'
import { MatchController } from '../game/match'
import { clampBreakPower } from '../game/power'
import type { AiLevel, MatchMode } from '../game/state'
import {
  boardKeyOf,
  loadBoard,
  loadSettings,
  recordResult,
  clearBoard,
  saveSettings,
  type BoardMode,
  type Settings,
} from '../meta/storage'
import { Render3D } from '../render3d/scene'
import { Hud } from '../ui/hud'
import { BadgeLayer } from '../ui/badges'
import { InputController } from '../ui/input'
import { Screens } from '../ui/screens'
import { ruleBalls } from '../game/match'

const BOARD_NAMES: Record<BoardMode, string> = {
  AI_EASY: '单人 · 简单',
  AI_NORMAL: '单人 · 普通',
  AI_HARD: '单人 · 困难',
  LOCAL: '本地双人',
}

const CAMERA_ORDER = ['TOP', 'OBLIQUE', 'FOLLOW', 'CLOSEUP'] as const

export class App {
  private readonly render: Render3D
  private readonly match: MatchController
  private readonly hud: Hud
  private readonly badges: BadgeLayer
  private readonly input: InputController
  private readonly screens: Screens
  private readonly audio: AudioEngine
  private settings: Settings

  private angle = 0
  private power = 0
  private charging = false
  private topSpin = 0.4
  private sideSpin = 0
  private aiTimer = 0
  private startedAt = 0
  private shots = 0
  private pottedByPlayer = 0
  private inMenu = true
  private lastT = 0
  private resultRecorded = false
  private verdictHandled = false

  constructor(root: HTMLElement, canvas: HTMLCanvasElement) {
    this.settings = loadSettings()
    this.audio = new AudioEngine(this.settings)
    this.render = new Render3D(canvas)
    this.render.setQuality(this.settings.quality)
    this.render.setPreset(this.settings.camera)
    this.match = new MatchController(Date.now() >>> 0, 'AI', 'NORMAL')

    this.hud = new Hud(root, {
      onPause: () => this.pause(),
      onCamera: () => this.cycleCamera(),
      onQuit: () => this.quitToMenu(),
      onSpin: (top, side) => {
        this.topSpin = top
        this.sideSpin = side
      },
    })

    this.badges = new BadgeLayer(root)
    this.input = new InputController(canvas, this.render.rig, {
      onCharge: (angle, power) => this.onCharge(angle, power),
      onChargeStart: () => {
        this.charging = true
      },
      onChargeEnd: () => {
        this.charging = false
      },
      onFire: (angle, power) => this.fire(angle, power),
      onCancel: () => {
        this.power = 0
        this.hud.setPower(0, this.match.state.isBreakShot)
      },
      onPlace: (p) => this.place(p),
      onNudge: (d) => {
        this.angle += d
      },
      onPause: () => this.pause(),
      onAnyGesture: () => {
        this.audio.unlock()
      },
    })

    this.screens = new Screens(root, {
      startMatch: (mode, level) => this.startMatch(mode, level),
      resume: () => this.resume(),
      restart: () => this.restart(),
      quitToMenu: () => this.quitToMenu(),
      openSettings: () => this.screens.settings(this.settings, vibrateSupported()),
      openRules: () => this.screens.rules(),
      openBoard: () => this.screens.board(loadBoard(), BOARD_NAMES),
      openTutorial: () => this.screens.tutorial(),
      close: () => this.screens.hide(),
      updateSettings: (patch) => this.updateSettings(patch),
      clearBoard: () => clearBoard(),
    })

    globalThis.addEventListener('resize', () => this.resize())
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !this.inMenu) this.pause()
    })

    this.resize()
    void this.render.warmup()
    this.screens.mainMenu()
    this.lastT = performance.now()
    requestAnimationFrame(this.loop)
  }

  private resize(): void {
    this.render.resize(globalThis.innerWidth, globalThis.innerHeight)
  }

  private updateSettings(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch }
    saveSettings(this.settings)
    this.audio.setSettings(this.settings)
    if (patch.quality) this.render.setQuality(patch.quality)
    if (patch.camera) this.render.setPreset(patch.camera)
    this.screens.settings(this.settings, vibrateSupported())
  }

  private startMatch(mode: MatchMode, level: AiLevel): void {
    this.match.restart(mode, level)
    this.inMenu = false
    this.resultRecorded = false
    this.shots = 0
    this.pottedByPlayer = 0
    this.startedAt = performance.now()
    this.aiTimer = 0
    this.angle = 0
    this.power = 0
    this.charging = false
    this.screens.hide()
    this.audio.unlock()
    this.audio.startAmbience()
    this.hud.setStatus('开球：往后拖，力度至少 55%', 'normal', '松手出杆，拖回起点取消')
    this.hud.setPower(0, true)
  }

  private restart(): void {
    this.startMatch(this.match.mode, this.match.aiLevel)
  }

  private quitToMenu(): void {
    this.inMenu = true
    this.power = 0
    this.charging = false
    this.audio.stopAll()
    this.screens.mainMenu()
    this.hud.setPower(0, true)
  }

  private pause(): void {
    if (this.inMenu) return
    if (this.match.phase === 'GAME_OVER') return
    if (this.screens.isOpen) {
      this.screens.hide()
      this.match.resume()
      return
    }
    this.power = 0
    this.charging = false
    this.match.pause()
    this.screens.pause()
  }

  private resume(): void {
    this.screens.hide()
    this.match.resume()
  }

  private cycleCamera(): void {
    const i = CAMERA_ORDER.indexOf(this.render.rig.preset)
    const next = CAMERA_ORDER[(i + 1) % CAMERA_ORDER.length]!
    this.render.setPreset(next)
    this.settings = { ...this.settings, camera: next }
    saveSettings(this.settings)
  }

  private onCharge(angle: number, power: number): void {
    if (!this.match.canInteract || this.match.isAiTurn || this.screens.isOpen) return
    this.angle = angle
    this.power = clampBreakPower(power, this.match.state.isBreakShot)
    this.hud.setPower(this.power, this.match.state.isBreakShot)
    if (this.settings.autoTopDown && !this.render.rig.isTopDown) this.render.setPreset('TOP')
  }

  private fire(angle: number, power: number): void {
    if (!this.match.canInteract || this.match.isAiTurn || this.screens.isOpen) return
    const p = clampBreakPower(power, this.match.state.isBreakShot)
    const isBreak = this.match.state.isBreakShot
    const ok = this.match.beginShot({ angle, power: p, topSpin: this.topSpin, sideSpin: this.sideSpin })
    if (!ok) return
    this.verdictHandled = false
    this.shots += 1
    if (isBreak) this.audio.breakCrack()
    else this.audio.cueStrike(p)
    this.power = 0
    this.hud.setPower(0, false)
    this.hud.setStatus('球在走…', 'normal')
  }

  private place(p: { x: number; y: number }): void {
    if (this.match.phase !== 'AWAITING_PLACEMENT') return
    if (this.match.confirmPlacement(p)) {
      this.hud.setStatus('摆好了，继续击球', 'normal')
      this.input.setPlacementMode(false)
    } else {
      this.hud.setStatus('这里不能放', 'foul', '别压到别的球，也别放在袋口上')
    }
  }

  private handleVerdict(): void {
    // 一杆的结算只处理一次：否则每帧都会重放音效、并重建结算面板（按钮会点不动）
    if (this.verdictHandled) return
    const v = this.match.verdict
    if (!v) return
    this.verdictHandled = true
    this.match.pendingKeys = []

    if (v.fouls.length > 0) this.audio.foul()
    if (v.outcomeCode === 'E0-01') this.audio.respot()

    if (v.outcome === 'WIN' || v.outcome === 'LOSE') {
      const won = v.outcome === 'WIN'
      if (won) this.audio.win()
      else this.audio.lose()
      if (!this.resultRecorded) {
        this.resultRecorded = true
        recordResult({
          mode: boardKeyOf(this.match.mode, this.match.aiLevel),
          won,
          shots: this.shots,
          durationSec: (performance.now() - this.startedAt) / 1000,
          potted: this.pottedByPlayer,
        })
      }
      const detail = won
        ? '黑 8 落袋，台面清空。'
        : v.outcomeCode === 'F4-01'
          ? '黑 8 提前落袋，这一局判负。'
          : '打黑 8 时犯规，这一局判负。'
      this.screens.gameOver(won, this.shots, (performance.now() - this.startedAt) / 1000, detail)
      return
    }

    if (v.fouls[0]) {
      this.hud.setStatus(FOUL_TEXT[v.fouls[0]] ?? '犯规', 'foul', '对手获得自由球')
    } else if (v.outcomeCode === 'E0-01') {
      this.hud.setStatus('开球进黑 8，已归位', 'normal', '不算犯规，继续打')
    } else if (v.groupAssignment) {
      this.audio.turnSwitch()
      this.hud.setStatus(v.groupAssignment[0] === 'SOLIDS' ? '你分到实色球' : '你分到花色球', 'good')
    } else if (v.ballInHand) {
      this.hud.setStatus('自由球：点台面任意合法位置放母球', 'normal')
    } else if (v.continueTurn) {
      this.hud.setStatus('进球有效，继续击球', 'good')
    } else {
      this.audio.turnSwitch()
      this.hud.setStatus('换手', 'normal')
    }
  }

  private driveAi(dt: number): void {
    if (!this.match.isAiTurn || this.screens.isOpen) return
    if (this.match.phase === 'AWAITING_PLACEMENT') {
      for (let x = 0.2; x < 0.95; x += 0.04) {
        for (let y = 0.06; y < 0.46; y += 0.04) {
          if (this.match.confirmPlacement({ x, y })) return
        }
      }
      return
    }
    if (!this.match.canInteract) return
    this.aiTimer += dt
    if (this.aiTimer < thinkTimeOf(this.match.aiLevel)) return
    this.aiTimer = 0
    const cmd = chooseShot(this.match.world, this.match.state, this.match.aiLevel, (this.shots + 1) * 7919)
    if (!cmd) return
    if (this.match.beginShot(cmd)) {
      this.verdictHandled = false
      this.shots += 1
      if (this.match.state.isBreakShot) this.audio.breakCrack()
      else this.audio.cueStrike(cmd.power)
    }
  }

  private loop = (t: number): void => {
    const dt = Math.min((t - this.lastT) / 1000, 0.1)
    this.lastT = t

    if (!this.inMenu) {
      this.match.update(dt)
      this.driveAi(dt)
      if (this.match.verdict) this.handleVerdict()

      const cue = this.match.world.balls[0]
      const aiming = this.match.canInteract && !this.match.isAiTurn && !this.screens.isOpen && cue && !cue.pocketed
      const aim = aiming
        ? computeAim({
            cue: cue.pos,
            dir: { x: Math.cos(this.angle), y: Math.sin(this.angle) },
            balls: ruleBalls(this.match.world),
          })
        : null
      this.render.aim.update(
        aiming === true,
        cue ? cue.pos : null,
        this.angle,
        aim,
        this.power,
        this.charging,
      )
      this.input.setPlacementMode(this.match.phase === 'AWAITING_PLACEMENT')
      this.hud.update(this.match)
    }

    this.render.sync(this.match.world.balls, 1)
    this.render.render()
    this.badges.update(
      this.inMenu ? [] : this.match.world.balls,
      this.render.rig.active,
      globalThis.innerWidth,
      globalThis.innerHeight,
      this.render.rig.isTopDown,
      this.settings.showAllBadges,
      { left: 0, top: 0 },
    )
    requestAnimationFrame(this.loop)
  }
}

const FOUL_TEXT: Record<string, string> = {
  'F1-01': '母球落袋',
  'F2-01': '空杆：母球没碰到任何球',
  'F2-02': '先碰到了对方的球',
  'F2-03': '还没轮到打黑 8，就先碰了它',
  'F3-01': '碰球后没有球碰库，也没有球落袋',
}

function vibrateSupported(): boolean {
  return typeof (globalThis.navigator as Navigator & { vibrate?: unknown }).vibrate === 'function'
}

export function bootstrap(root: HTMLElement | null, canvas: HTMLCanvasElement | null): App {
  if (!root) throw new Error('[bootstrap] #app not found')
  if (!canvas) throw new Error('[bootstrap] #view not found')
  return new App(root, canvas)
}
