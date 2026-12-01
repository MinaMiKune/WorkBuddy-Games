/**
 * 坐标契约（ADR-0007）：**2D 物理 / 3D 表现**。
 *
 * 物理：x∈[0,1]（长边），y∈[0,0.5]（短边），无 z。
 * 渲染：台面 = y=0 平面，y 轴向上；1 台面长 = UNIT 米（2.54m，真实 9 尺台）。
 *
 * 三条硬规则：
 *  1. 球 mesh 的 position.x/z 由物理驱动，position.y 恒为球半径；rotation 只读 rollAngle。
 *  2. 一切点选/拖拽/放置走 picking.screenToPlane()，**禁止在屏幕空间算角度**。
 *  3. 瞄准线/幽灵球的几何由 game/aim.ts（纯 2D）算出，3D 只负责画。
 */

import * as THREE from 'three'
import { BALL_R, TABLE_LENGTH, TABLE_WIDTH } from '../core/table/constants'

export const UNIT = 2.54 // 米 / 台面长
export const BALL_RADIUS_M = BALL_R * UNIT
export const TABLE_LEN_M = TABLE_LENGTH * UNIT
export const TABLE_WID_M = TABLE_WIDTH * UNIT

/** 物理(x,y) → three 世界坐标（台面居中，球心高度由调用方决定） */
export function physicsToWorld(x: number, y: number, height = 0): THREE.Vector3 {
  return new THREE.Vector3((x - 0.5) * UNIT, height, (y - TABLE_WIDTH / 2) * UNIT)
}

/** three 世界坐标 → 物理(x,y)，只取平面分量 */
export function worldToPhysics(v: { x: number; z: number }): { x: number; y: number } {
  return { x: v.x / UNIT + 0.5, y: v.z / UNIT + TABLE_WIDTH / 2 }
}
