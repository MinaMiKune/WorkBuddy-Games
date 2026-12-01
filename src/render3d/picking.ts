/**
 * 屏幕 → 台面平面的拾取（ADR-0007 第 2 条硬规则）。
 *
 * 所有瞄准/放置都走这里，**不允许在屏幕空间算角度**：
 * 斜视相机下屏幕角度 ≠ 世界角度，直接在屏幕上算就会打出"看到的不是发生的"。
 */

import * as THREE from 'three'
import { worldToPhysics } from './coords'

const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
const raycaster = new THREE.Raycaster()
const ndc = new THREE.Vector2()
const hit = new THREE.Vector3()

export function screenToTable(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  camera: THREE.Camera,
): { x: number; y: number } | null {
  ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
  raycaster.setFromCamera(ndc, camera)
  const ok = raycaster.ray.intersectPlane(plane, hit)
  if (!ok) return null
  return worldToPhysics(hit)
}
