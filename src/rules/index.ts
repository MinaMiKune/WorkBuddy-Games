/**
 * 规则层公开接口（03 §6.2）。
 *
 * QA 的 `tests/rules/matrix.test.ts` 直接 import 本文件：
 * 缺 `resolveShot` 或缺 `isValidCuePlacement` 会让矩阵**立即失败**（不是 todo）。
 */

export { resolveShot } from './resolve-shot'
export { isValidCuePlacement, validateCuePlacement } from './placement'
export { assignGroups, groupOf } from './groups'
export { evaluateFouls, findFirstContact } from './fouls'
export { evaluateContinuation } from './turn'
export { evaluateOutcome } from './game-over'
export { respotEight } from './respot'
export { FOUL_MESSAGE_PRIORITY, otherGroup, otherPlayer, toPoint } from './types'
export type {
  FoulCode,
  GameState,
  Group,
  Groupish,
  Outcome,
  OutcomeCode,
  PlayerId,
  Point,
  PointLike,
  RuleBall,
  ShotEvent,
  ShotResolution,
  ShotSnapshot,
  ShotVerdict,
} from './types'
export type { PlacementCheck, PlacementRejectReason } from './placement'
