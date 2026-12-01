/**
 * 本地持久化（ADR-0010）：只存 localStorage，**不采集任何个人信息、不上传**。
 * 所有读取都做字段级校验：损坏/旧版本数据一律回落默认值，不抛异常。
 */

import type { AiLevel, MatchMode } from '../game/state'
import type { CameraPreset } from '../render3d/camera-rig'
import type { Quality } from '../render3d/scene'

const SETTINGS_KEY = 'midnight8.settings.v1'
const BOARD_KEY = 'midnight8.leaderboard.v1'

export interface Settings {
  muted: boolean
  master: number
  music: number
  haptics: boolean
  reducedMotion: boolean
  quality: Quality
  camera: CameraPreset
  autoTopDown: boolean
  showAllBadges: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  muted: false,
  master: 0.86,
  music: 0.6,
  haptics: true,
  reducedMotion: false,
  quality: 'MEDIUM',
  camera: 'TOP',
  autoTopDown: true,
  showAllBadges: false,
}

function readJson<T>(key: string): Partial<T> | null {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (!raw) return null
    const v: unknown = JSON.parse(raw)
    return typeof v === 'object' && v !== null ? (v as Partial<T>) : null
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
  } catch {
    /* 隐私模式写不进去就静默：设置不持久不影响本局 */
  }
}

const clamp01 = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback

export function loadSettings(): Settings {
  const raw = readJson<Settings>(SETTINGS_KEY) ?? {}
  return {
    muted: raw.muted === true,
    master: clamp01(raw.master, DEFAULT_SETTINGS.master),
    music: clamp01(raw.music, DEFAULT_SETTINGS.music),
    haptics: raw.haptics !== false,
    reducedMotion: raw.reducedMotion === true,
    quality: raw.quality === 'LOW' || raw.quality === 'HIGH' ? raw.quality : 'MEDIUM',
    camera:
      raw.camera === 'OBLIQUE' || raw.camera === 'FOLLOW' || raw.camera === 'CLOSEUP' ? raw.camera : 'TOP',
    autoTopDown: raw.autoTopDown !== false,
    showAllBadges: raw.showAllBadges === true,
  }
}

export function saveSettings(s: Settings): void {
  writeJson(SETTINGS_KEY, s)
}

// ── 排行榜（本地，按模式分榜） ──────────────────────────────

export interface BoardEntry {
  wins: number
  losses: number
  bestStreak: number
  currentStreak: number
  fewestShots: number | null
  fastestWinSec: number | null
  potted: number
  shots: number
}

export type BoardMode = 'AI_EASY' | 'AI_NORMAL' | 'AI_HARD' | 'LOCAL'

export function boardKeyOf(mode: MatchMode, level: AiLevel): BoardMode {
  return mode === 'LOCAL' ? 'LOCAL' : (`AI_${level}` as BoardMode)
}

export const EMPTY_ENTRY: BoardEntry = {
  wins: 0,
  losses: 0,
  bestStreak: 0,
  currentStreak: 0,
  fewestShots: null,
  fastestWinSec: null,
  potted: 0,
  shots: 0,
}

export function loadBoard(): Record<BoardMode, BoardEntry> {
  const raw = readJson<Record<BoardMode, BoardEntry>>(BOARD_KEY) ?? {}
  const out = {} as Record<BoardMode, BoardEntry>
  for (const k of ['AI_EASY', 'AI_NORMAL', 'AI_HARD', 'LOCAL'] as const) {
    const e = raw[k]
    out[k] = {
      wins: num(e?.wins),
      losses: num(e?.losses),
      bestStreak: num(e?.bestStreak),
      currentStreak: num(e?.currentStreak),
      fewestShots: e?.fewestShots == null ? null : num(e.fewestShots),
      fastestWinSec: e?.fastestWinSec == null ? null : num(e.fastestWinSec),
      potted: num(e?.potted),
      shots: num(e?.shots),
    }
  }
  return out
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0
}

export interface MatchResult {
  readonly mode: BoardMode
  readonly won: boolean
  readonly shots: number
  readonly durationSec: number
  readonly potted: number
}

export function recordResult(result: MatchResult): Record<BoardMode, BoardEntry> {
  const board = loadBoard()
  const e = board[result.mode]
  e.shots += result.shots
  e.potted += result.potted
  if (result.won) {
    e.wins += 1
    e.currentStreak += 1
    e.bestStreak = Math.max(e.bestStreak, e.currentStreak)
    e.fewestShots = e.fewestShots === null ? result.shots : Math.min(e.fewestShots, result.shots)
    e.fastestWinSec =
      e.fastestWinSec === null ? result.durationSec : Math.min(e.fastestWinSec, result.durationSec)
  } else {
    e.losses += 1
    e.currentStreak = 0
  }
  writeJson(BOARD_KEY, board)
  return board
}

export function clearBoard(): void {
  writeJson(BOARD_KEY, {})
}
