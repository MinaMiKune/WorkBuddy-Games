/**
 * rules-matrix 加载器与**严格**校验器。
 *
 * 设计约束（来自 team-lead 2026-12-02 裁决 + ADR-0006）：
 *  1. `failOnUnknownKind: true` —— 事件的判别字段必须是已知值，否则**立即抛错**并带上 case id 与事件下标。
 *     静默跳过会让矩阵"跑完全绿但其实一条没执行"，这是本文件存在的首要理由。
 *  2. 事件形状必须能赋值给 `PhysicsEvent` —— 用 TS 类型把它钉在编译期：
 *     若工程把 `type` 改名（例如改回 `kind`），`toPhysicsEvents()` 会让 `tsc --noEmit` 先失败，
 *     而不是等到运行时才发现矩阵喂不进去。
 *  3. QA 只读 JSON 就能审规则（ADR-0006）—— 因此校验器把"用例自洽性"也当测试：
 *     快照与台面自洽、`ballsRemaining` 计数、`nextTurn` 与终局的关系、`ballInHand === hasFoul`。
 */

import rawMatrixJson from '../fixtures/rules-matrix.json'
import type { PhysicsEvent } from '../../src/core/physics/types'

// ── 常量：与 GDD 真源对齐 ─────────────────────────────────────────────
export const BALL_R = 1 / 88
export const KNOWN_EVENT_TYPES = ['BallBallCollision', 'BallRailContact', 'BallPocketed'] as const
export const KNOWN_RAILS = ['TOP_L', 'TOP_R', 'BOTTOM_L', 'BOTTOM_R', 'LEFT', 'RIGHT'] as const
export const KNOWN_POCKETS = ['C_TL', 'C_TR', 'C_BL', 'C_BR', 'S_T', 'S_B'] as const
export const KNOWN_FOULS = ['F1-01', 'F2-01', 'F2-02', 'F2-03', 'F3-01'] as const
export const KNOWN_OUTCOMES = ['NONE', 'WIN', 'LOSE', 'RESPOT_EIGHT'] as const
export const KNOWN_OUTCOME_CODES = ['E0-01', 'E1-01', 'F4-01', 'F4-02'] as const
export const PLACEMENT_REJECT_REASONS = [
  'OUT_OF_BOUNDS',
  'POCKET_CAPTURE',
  'OVERLAP',
  'NOT_IN_KITCHEN',
] as const

/** 03 §2.2 的文案优先级（只影响显示哪一条，不影响判定） */
export const FOUL_MESSAGE_PRIORITY = ['F2-01', 'F2-03', 'F2-02', 'F1-01', 'F3-01'] as const

export type KnownEventType = (typeof KNOWN_EVENT_TYPES)[number]
export type KnownFoul = (typeof KNOWN_FOULS)[number]
export type KnownOutcome = (typeof KNOWN_OUTCOMES)[number]
export type KnownOutcomeCode = (typeof KNOWN_OUTCOME_CODES)[number]
export type Group = 'SOLIDS' | 'STRIPES'
export type Groupish = Group | 'OPEN'

export type MatrixEvent =
  | { type: 'BallBallCollision'; a: number; b: number; t: number; vRel?: number }
  | { type: 'BallRailContact'; ball: number; rail: (typeof KNOWN_RAILS)[number]; t: number; vN?: number }
  | { type: 'BallPocketed'; ball: number; pocket: (typeof KNOWN_POCKETS)[number]; t: number }

export interface CaseSetup {
  balls: Record<string, readonly [number, number]>
  state: {
    group: [Group | null, Group | null]
    turn: 0 | 1
    isBreakShot: boolean
    winner: 0 | 1 | null
    pendingBallInHand: boolean
    shotIndex: number
  }
  snapshot: {
    shooter: 0 | 1
    groupOfShooter: Groupish
    onEight: boolean
    isBreakShot: boolean
    cueBallPos: readonly [number, number]
    ballsRemaining: number
  }
  placement?: { pos: readonly [number, number]; isSetupBreak: boolean }
}

export interface CaseExpected {
  fouls: KnownFoul[]
  groupAssignment: [Group, Group] | null
  continueTurn: boolean | null
  nextTurn: 0 | 1 | null
  ballInHand: boolean
  outcome: KnownOutcome
  outcomeCode: KnownOutcomeCode | null
  winner: 0 | 1 | null
  respot?: { ball: 8; expectedPos: readonly [number, number] }
}

export interface RulesCase {
  id: string
  kind: 'rules' | 'placement'
  desc: string
  basis: string
  setup: CaseSetup
  events: MatrixEvent[]
  expected: CaseExpected & { placementValid?: boolean; rejectReason?: string | null }
}

export interface RulesMatrix {
  meta: Record<string, unknown>
  cases: RulesCase[]
}

export class RulesMatrixError extends Error {
  constructor(message: string) {
    super(`[rules-matrix] ${message}`)
    this.name = 'RulesMatrixError'
  }
}

// ── 小工具 ────────────────────────────────────────────────────────────
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function num(v: unknown, where: string): number {
  if (!isNum(v)) throw new RulesMatrixError(`${where} 必须是有限数字，实际为 ${String(v)}`)
  return v
}

function bool(v: unknown, where: string): boolean {
  if (typeof v !== 'boolean') throw new RulesMatrixError(`${where} 必须是 boolean，实际为 ${String(v)}`)
  return v
}

function str(v: unknown, where: string): string {
  if (typeof v !== 'string' || v.length === 0) throw new RulesMatrixError(`${where} 必须是非空字符串`)
  return v
}

function pair(v: unknown, where: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) throw new RulesMatrixError(`${where} 必须是 [x, y]`)
  return [num(v[0], `${where}[0]`), num(v[1], `${where}[1]`)]
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], where: string): T {
  if (typeof v !== 'string' || !allowed.includes(v as T)) {
    throw new RulesMatrixError(`${where} 必须是 ${allowed.join(' | ')} 之一，实际为 ${String(v)}`)
  }
  return v as T
}

// ── 校验器 ────────────────────────────────────────────────────────────
/**
 * 严格模式**没有关闭开关**（team-lead 裁决：「未知 kind 直接失败，不要静默跳过」）。
 * 刻意不提供 `failOnUnknownKind: false` 这类选项：一个能被关掉的门禁，迟早会被关掉，
 * 那时矩阵会"跑完全绿但一条没执行"，而这正是本文件要防的唯一失效模式。
 */
export const FAIL_ON_UNKNOWN_KIND = true as const

/** 对任意对象做全量校验并返回强类型矩阵；不合法立即抛 RulesMatrixError。 */
export function validateRulesMatrix(raw: unknown): RulesMatrix {
  if (!isObj(raw)) throw new RulesMatrixError('根节点必须是对象')
  const meta = isObj(raw._meta) ? raw._meta : {}
  if (meta.schemaVersion !== 1) throw new RulesMatrixError('_meta.schemaVersion 必须 === 1')
  if (!Array.isArray(raw.cases)) throw new RulesMatrixError('cases 必须是数组')
  if (raw.cases.length === 0) throw new RulesMatrixError('cases 不能为空')

  const seen = new Set<string>()
  const cases: RulesCase[] = []

  raw.cases.forEach((caseRaw, ci) => {
    const at = `cases[${ci}]`
    if (!isObj(caseRaw)) throw new RulesMatrixError(`${at} 必须是对象`)
    const id = str(caseRaw.id, `${at}.id`)
    if (!/^R-[A-Z0-9]+-\d{2}$/.test(id)) throw new RulesMatrixError(`${at}.id "${id}" 不符合 R-XXX-NN 形式`)
    if (seen.has(id)) throw new RulesMatrixError(`${at}.id 重复：${id}`)
    seen.add(id)
    const where = `${id}`

    const kind = oneOf(caseRaw.kind, ['rules', 'placement'] as const, `${where}.kind`)
    str(caseRaw.desc, `${where}.desc`)
    str(caseRaw.basis, `${where}.basis`)

    if (!isObj(caseRaw.setup)) throw new RulesMatrixError(`${where}.setup 缺失`)
    const setupRaw = caseRaw.setup

    // ── 球位（只列 ON_TABLE；未列出 = POCKETED）──
    if (!isObj(setupRaw.balls)) throw new RulesMatrixError(`${where}.setup.balls 必须是对象`)
    const balls: Record<string, readonly [number, number]> = {}
    for (const [k, v] of Object.entries(setupRaw.balls)) {
      const ballId = Number(k)
      if (!Number.isInteger(ballId) || ballId < 0 || ballId > 15) {
        throw new RulesMatrixError(`${where}.setup.balls 球号非法：${k}`)
      }
      const p = pair(v, `${where}.setup.balls["${k}"]`)
      if (p[0] < 0 || p[0] > 1 || p[1] < 0 || p[1] > 0.5) {
        throw new RulesMatrixError(`${where}.setup.balls["${k}"] 越出台面：[${p[0]}, ${p[1]}]`)
      }
      balls[k] = p
    }

    let setup: CaseSetup
    let events: MatrixEvent[] = []
    let expected: RulesCase['expected']

    if (kind === 'rules') {
      // ── state / snapshot ──
      if (!isObj(setupRaw.state)) throw new RulesMatrixError(`${where}.setup.state 缺失`)
      if (!isObj(setupRaw.snapshot)) throw new RulesMatrixError(`${where}.setup.snapshot 缺失`)
      const st = setupRaw.state
      const sn = setupRaw.snapshot

      if (!Array.isArray(st.group) || st.group.length !== 2) {
        throw new RulesMatrixError(`${where}.state.group 必须是长度 2 的数组`)
      }
      const g0 = st.group[0] === null ? null : oneOf(st.group[0], ['SOLIDS', 'STRIPES'] as const, `${where}.state.group[0]`)
      const g1 = st.group[1] === null ? null : oneOf(st.group[1], ['SOLIDS', 'STRIPES'] as const, `${where}.state.group[1]`)
      if (st.turn !== 0 && st.turn !== 1) throw new RulesMatrixError(`${where}.state.turn 必须是 0|1`)

      const shooter = num(sn.shooter, `${where}.snapshot.shooter`)
      if (shooter !== 0 && shooter !== 1) throw new RulesMatrixError(`${where}.snapshot.shooter 必须是 0|1`)
      const groupOfShooter = oneOf(sn.groupOfShooter, ['SOLIDS', 'STRIPES', 'OPEN'] as const, `${where}.snapshot.groupOfShooter`)
      const onEight = bool(sn.onEight, `${where}.snapshot.onEight`)
      const isBreak = bool(sn.isBreakShot, `${where}.snapshot.isBreakShot`)
      const cueBallPos = pair(sn.cueBallPos, `${where}.snapshot.cueBallPos`)
      const ballsRemaining = num(sn.ballsRemaining, `${where}.snapshot.ballsRemaining`)

      // 自洽性 1：groupOfShooter === state.group[shooter] ?? 'OPEN'
      const expectedGroupish: Groupish = (shooter === 0 ? g0 : g1) ?? 'OPEN'
      if (groupOfShooter !== expectedGroupish) {
        throw new RulesMatrixError(
          `${where} 快照与球组不一致：groupOfShooter=${groupOfShooter}，但 state.group[${shooter}]=${String(expectedGroupish)}`,
        )
      }
      // 自洽性 2：onEight === (该组台面剩余球数 === 0)
      if (groupOfShooter !== 'OPEN') {
        const remain = Object.keys(balls).filter((k) => {
          const n = Number(k)
          if (n === 0 || n === 8) return false
          const g: Group = n <= 7 ? 'SOLIDS' : 'STRIPES'
          return g === groupOfShooter
        }).length
        if (onEight !== (remain === 0)) {
          throw new RulesMatrixError(`${where} onEight=${onEight} 与台面剩余 ${groupOfShooter} 球数 ${remain} 矛盾`)
        }
      }
      // 自洽性 3：ballsRemaining === 台面非母球数
      const remainAll = Object.keys(balls).filter((k) => Number(k) !== 0).length
      if (ballsRemaining !== remainAll) {
        throw new RulesMatrixError(`${where} ballsRemaining=${ballsRemaining} 与台面非母球数 ${remainAll} 不一致`)
      }
      // 自洽性 4：state.isBreakShot 与 snapshot.isBreakShot 一致
      const stateIsBreak = bool(st.isBreakShot, `${where}.state.isBreakShot`)
      if (stateIsBreak !== isBreak) throw new RulesMatrixError(`${where} state 与 snapshot 的 isBreakShot 不一致`)

      setup = {
        balls,
        state: {
          group: [g0, g1],
          turn: (st.turn === 1 ? 1 : 0) as 0 | 1,
          isBreakShot: stateIsBreak,
          winner: st.winner === null ? null : (num(st.winner, `${where}.state.winner`) as 0 | 1),
          pendingBallInHand: bool(st.pendingBallInHand, `${where}.state.pendingBallInHand`),
          shotIndex: num(st.shotIndex, `${where}.state.shotIndex`),
        },
        snapshot: { shooter: shooter as 0 | 1, groupOfShooter, onEight, isBreakShot: isBreak, cueBallPos, ballsRemaining },
      }

      // ── events（判别字段严格校验）──
      if (!Array.isArray(caseRaw.events)) throw new RulesMatrixError(`${where}.events 必须是数组`)
      let lastT = -Infinity
      events = caseRaw.events.map((ev, ei) => {
        const at2 = `${where}.events[${ei}]`
        if (!isObj(ev)) throw new RulesMatrixError(`${at2} 必须是对象`)
        const type = ev.type
        if (!KNOWN_EVENT_TYPES.includes(type as KnownEventType)) {
          throw new RulesMatrixError(`${at2}.type 未知：${String(type)}（允许 ${KNOWN_EVENT_TYPES.join(' | ')}）`)
        }
        const t = num(ev.t, `${at2}.t`)
        if (t < 0) throw new RulesMatrixError(`${at2}.t 不能为负`)
        if (t < lastT) throw new RulesMatrixError(`${at2}.t=${t} 破坏时间单调（上一条 ${lastT}）`)
        lastT = t
        if (type === 'BallBallCollision') {
          const a = num(ev.a, `${at2}.a`)
          const b = num(ev.b, `${at2}.b`)
          if (!(Number.isInteger(a) && a >= 0 && a <= 15)) throw new RulesMatrixError(`${at2}.a 非法球号 ${a}`)
          if (!(Number.isInteger(b) && b >= 0 && b <= 15)) throw new RulesMatrixError(`${at2}.b 非法球号 ${b}`)
          if (a >= b) throw new RulesMatrixError(`${at2} 要求 a < b（a = 较小 id）`)
          return { type, a, b, t }
        }
        if (type === 'BallRailContact') {
          const ball = num(ev.ball, `${at2}.ball`)
          if (!(Number.isInteger(ball) && ball >= 0 && ball <= 15)) throw new RulesMatrixError(`${at2}.ball 非法`)
          const rail = oneOf(ev.rail, KNOWN_RAILS, `${at2}.rail`)
          return { type, ball, rail, t }
        }
        if (type === 'BallPocketed') {
          const ball = num(ev.ball, `${at2}.ball`)
          if (!(Number.isInteger(ball) && ball >= 0 && ball <= 15)) throw new RulesMatrixError(`${at2}.ball 非法`)
          const pocket = oneOf(ev.pocket, KNOWN_POCKETS, `${at2}.pocket`)
          return { type, ball, pocket, t }
        }
        throw new RulesMatrixError(`${at2}.type 未实现分支：${String(type)}`)
      })

      // ── expected ──
      if (!isObj(caseRaw.expected)) throw new RulesMatrixError(`${where}.expected 缺失`)
      const ex = caseRaw.expected
      for (const k of ['fouls', 'groupAssignment', 'continueTurn', 'nextTurn', 'ballInHand', 'outcome', 'outcomeCode', 'winner'] as const) {
        if (!(k in ex)) throw new RulesMatrixError(`${where}.expected.${k} 缺失`)
      }
      if (!Array.isArray(ex.fouls)) throw new RulesMatrixError(`${where}.expected.fouls 必须是数组`)
      const fouls = ex.fouls.map((f, fi) => oneOf(f, KNOWN_FOULS, `${where}.expected.fouls[${fi}]`))
      // 排序必须符合 03 §2.2 的文案优先级
      for (let i = 1; i < fouls.length; i += 1) {
        const prev = FOUL_MESSAGE_PRIORITY.indexOf(fouls[i - 1] as KnownFoul)
        const cur = FOUL_MESSAGE_PRIORITY.indexOf(fouls[i] as KnownFoul)
        if (cur < prev) throw new RulesMatrixError(`${where}.expected.fouls 未按文案优先级排序：${fouls.join(',')}`)
      }
      let groupAssignment: [Group, Group] | null = null
      if (ex.groupAssignment !== null) {
        if (!Array.isArray(ex.groupAssignment) || ex.groupAssignment.length !== 2) {
          throw new RulesMatrixError(`${where}.expected.groupAssignment 必须是 [Group, Group] 或 null`)
        }
        const a = oneOf(ex.groupAssignment[0], ['SOLIDS', 'STRIPES'] as const, `${where}.expected.groupAssignment[0]`)
        const b = oneOf(ex.groupAssignment[1], ['SOLIDS', 'STRIPES'] as const, `${where}.expected.groupAssignment[1]`)
        if (a === b) throw new RulesMatrixError(`${where}.expected.groupAssignment 两组不能相同`)
        groupAssignment = [a, b]
      }
      const outcome = oneOf(ex.outcome, KNOWN_OUTCOMES, `${where}.expected.outcome`)
      const outcomeCode = ex.outcomeCode === null ? null : oneOf(ex.outcomeCode, KNOWN_OUTCOME_CODES, `${where}.expected.outcomeCode`)
      // outcome ↔ outcomeCode 一致性
      const codeOk =
        (outcome === 'NONE' && outcomeCode === null) ||
        (outcome === 'WIN' && outcomeCode === 'E1-01') ||
        (outcome === 'LOSE' && (outcomeCode === 'F4-01' || outcomeCode === 'F4-02')) ||
        (outcome === 'RESPOT_EIGHT' && outcomeCode === 'E0-01')
      if (!codeOk) throw new RulesMatrixError(`${where} outcome=${outcome} 与 outcomeCode=${String(outcomeCode)} 不匹配（03 §2.10）`)

      const terminal = outcome === 'WIN' || outcome === 'LOSE'
      const continueTurn = ex.continueTurn === null ? null : bool(ex.continueTurn, `${where}.expected.continueTurn`)
      if (terminal !== (continueTurn === null)) {
        throw new RulesMatrixError(`${where} 终局用例的 continueTurn/nextTurn 必须为 null，非终局必须有值`)
      }
      const nextTurn = ex.nextTurn === null ? null : (num(ex.nextTurn, `${where}.expected.nextTurn`) as 0 | 1)
      if (terminal !== (nextTurn === null)) throw new RulesMatrixError(`${where} nextTurn 与 outcome 不一致`)
      if (!terminal && continueTurn === true && nextTurn !== shooter) {
        throw new RulesMatrixError(`${where} continueTurn=true 时 nextTurn 必须等于 shooter`)
      }
      if (!terminal && continueTurn === false && nextTurn === shooter) {
        throw new RulesMatrixError(`${where} continueTurn=false 时 nextTurn 必须换手`)
      }
      const ballInHand = bool(ex.ballInHand, `${where}.expected.ballInHand`)
      if (ballInHand !== fouls.length > 0) {
        throw new RulesMatrixError(`${where} ballInHand 必须等于 hasFoul（03 §2.11.3 第7步）`)
      }
      const winner = ex.winner === null ? null : (num(ex.winner, `${where}.expected.winner`) as 0 | 1)
      if (outcome === 'WIN' && winner !== shooter) throw new RulesMatrixError(`${where} WIN 的 winner 必须是 shooter`)
      if (outcome === 'LOSE' && winner === shooter) throw new RulesMatrixError(`${where} LOSE 的 winner 必须是对手`)
      if ((outcome === 'NONE' || outcome === 'RESPOT_EIGHT') && winner !== null) {
        throw new RulesMatrixError(`${where} 非终局 winner 必须为 null`)
      }

      // ── respot（可选，但 RESPOT_EIGHT 必须给）──
      let respot: CaseExpected['respot']
      if (ex.respot !== undefined) {
        if (!isObj(ex.respot)) throw new RulesMatrixError(`${where}.expected.respot 必须是对象`)
        const rb = num(ex.respot.ball, `${where}.expected.respot.ball`)
        if (rb !== 8) throw new RulesMatrixError(`${where}.expected.respot.ball 必须为 8`)
        const pos = pair(ex.respot.expectedPos, `${where}.expected.respot.expectedPos`)
        // 归位点必须在库边内缩范围内（01 §2.2）
        if (pos[0] < BALL_R || pos[0] > 1 - BALL_R || pos[1] < BALL_R || pos[1] > 0.5 - BALL_R) {
          throw new RulesMatrixError(`${where}.expected.respot.expectedPos 越出可放区`)
        }
        // 归位点必须与所有 ON_TABLE 且未落袋的球 ≥ 2r
        const pocketed = new Set(events.filter((e) => e.type === 'BallPocketed').map((e) => (e as { ball: number }).ball))
        for (const [k, p] of Object.entries(balls)) {
          const n = Number(k)
          if (n === 8 || pocketed.has(n)) continue
          const d = Math.hypot(pos[0] - p[0], pos[1] - p[1])
          if (d < 2 * BALL_R - 1e-9) {
            throw new RulesMatrixError(`${where}.expected.respot.expectedPos 与球 ${n} 距离 ${d.toFixed(6)} < 2r`)
          }
        }
        respot = { ball: 8, expectedPos: pos }
      }
      if (outcome === 'RESPOT_EIGHT' && respot === undefined) {
        throw new RulesMatrixError(`${where} outcome=RESPOT_EIGHT 必须给出 expected.respot（03 §2.6）`)
      }

      expected = {
        fouls,
        groupAssignment,
        continueTurn,
        nextTurn,
        ballInHand,
        outcome,
        outcomeCode,
        winner,
        ...(respot ? { respot } : {}),
      }
    } else {
      // ── 放置类 ──
      if (!isObj(setupRaw.placement)) throw new RulesMatrixError(`${where}.setup.placement 缺失`)
      const placement = {
        pos: pair(setupRaw.placement.pos, `${where}.setup.placement.pos`),
        isSetupBreak: bool(setupRaw.placement.isSetupBreak, `${where}.setup.placement.isSetupBreak`),
      }
      setup = {
        balls,
        state: { group: [null, null], turn: 0, isBreakShot: false, winner: null, pendingBallInHand: false, shotIndex: 0 },
        snapshot: { shooter: 0, groupOfShooter: 'OPEN', onEight: false, isBreakShot: false, cueBallPos: [0, 0], ballsRemaining: 0 },
        placement,
      }
      if (!isObj(caseRaw.expected)) throw new RulesMatrixError(`${where}.expected 缺失`)
      const ex = caseRaw.expected
      const valid = bool(ex.placementValid, `${where}.expected.placementValid`)
      const rejectReason = valid
        ? null
        : oneOf(ex.rejectReason, PLACEMENT_REJECT_REASONS, `${where}.expected.rejectReason`)
      expected = {
        fouls: [],
        groupAssignment: null,
        continueTurn: null,
        nextTurn: null,
        ballInHand: false,
        outcome: 'NONE',
        outcomeCode: null,
        winner: null,
        placementValid: valid,
        rejectReason,
      }
    }

    cases.push({ id, kind, desc: str(caseRaw.desc, `${where}.desc`), basis: str(caseRaw.basis, `${where}.basis`), setup, events, expected })
  })

  return { meta, cases }
}

/** 默认入口：严格模式（无关闭开关）。 */
export function loadRulesMatrix(): RulesMatrix {
  return validateRulesMatrix(rawMatrixJson as unknown)
}

// ── 适配器：fixture → 工程类型 ────────────────────────────────────────
/**
 * fixture 事件 → `PhysicsEvent[]`。
 *
 * 这里的**赋值**就是编译期护栏：若 `src/core/physics/types.ts` 改了事件命名或字段
 * （已实际发生过一次：`kind` → `type`，并新增 `vRel` / `vN`），本函数会让 `tsc --noEmit`
 * 失败，从而在 CI 入口暴露，而不是等运行时才发现矩阵喂不进去。
 *
 * `vRel` / `vN` 是物理量，供 05 做音量/音高映射（01 §4）；**03 的判定一个都不读**。
 * fixture 可省略，这里补 0 并显式说明——避免 46 条规则用例被迫填无关数字。
 */
export function toPhysicsEvents(c: RulesCase): PhysicsEvent[] {
  return c.events.map((e): PhysicsEvent => {
    switch (e.type) {
      case 'BallBallCollision':
        return { type: 'BallBallCollision', a: e.a, b: e.b, t: e.t, vRel: e.vRel ?? 0 }
      case 'BallRailContact':
        return { type: 'BallRailContact', ball: e.ball, rail: e.rail, t: e.t, vN: e.vN ?? 0 }
      case 'BallPocketed':
        return { type: 'BallPocketed', ball: e.ball, pocket: e.pocket, t: e.t }
    }
  })
}

export interface PlacementBall {
  readonly id: number
  readonly p: { readonly x: number; readonly y: number }
  readonly status: 'ON_TABLE' | 'POCKETED'
}

/** 16 球全量视图：未在 fixture 中列出的球视为 POCKETED（03 §2.7 需要 status）。 */
export function toPlacementBalls(c: RulesCase): PlacementBall[] {
  const out: PlacementBall[] = []
  for (let id = 0; id <= 15; id += 1) {
    const raw = c.setup.balls[String(id)]
    if (raw === undefined) {
      out.push({ id, p: { x: 0, y: 0 }, status: 'POCKETED' })
    } else {
      out.push({ id, p: { x: raw[0], y: raw[1] }, status: 'ON_TABLE' })
    }
  }
  return out
}

export function byId(m: RulesMatrix, id: string): RulesCase {
  const c = m.cases.find((x) => x.id === id)
  if (!c) throw new RulesMatrixError(`找不到用例 ${id}`)
  return c
}

/** 按前缀统计，用于覆盖率报告 */
export function countByPrefix(m: RulesMatrix): Record<string, number> {
  const acc: Record<string, number> = {}
  for (const c of m.cases) {
    const parts = c.id.split('-')
    const key = `${parts[0]}-${parts[1]}`
    acc[key] = (acc[key] ?? 0) + 1
  }
  return acc
}
