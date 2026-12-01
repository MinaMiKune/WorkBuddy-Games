/**
 * 球体网格（16 颗）。
 *
 * **defines 必须一致**（art-bible §15）：全部用 `MeshPhysicalMaterial` + `map`，
 * 实色球也贴图（纯色 + 号码盘）。16 颗球因此共享 **1 个 program**。
 * 不共享材质实例（共享了就没法各自换色），共享的是 shader。
 */

import * as THREE from 'three'
import type { BallState } from '../core/physics/types'
import { BALL_RADIUS_M, physicsToWorld } from './coords'
import { makeBallTexture } from './textures'

export interface BallMeshes {
  readonly group: THREE.Group
  readonly meshes: THREE.Mesh[]
  readonly materials: THREE.MeshPhysicalMaterial[]
}

export function buildBalls(): BallMeshes {
  const group = new THREE.Group()
  const geometry = new THREE.SphereGeometry(BALL_RADIUS_M, 48, 32)
  const meshes: THREE.Mesh[] = []
  const materials: THREE.MeshPhysicalMaterial[] = []

  for (let id = 0; id < 16; id += 1) {
    const material = new THREE.MeshPhysicalMaterial({
      map: makeBallTexture(id),
      roughness: 0.26,
      metalness: 0,
      // 保留树脂球的薄清漆反射，但不能让俯视高光盖掉球体底色与号码贴图。
      clearcoat: 0.3,
      clearcoatRoughness: 0.28,
      specularIntensity: 0.65,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.castShadow = true
    mesh.receiveShadow = false
    mesh.name = `ball-${id}`
    group.add(mesh)
    meshes.push(mesh)
    materials.push(material)
  }
  return { group, meshes, materials }
}

const axis = new THREE.Vector3()
const target = new THREE.Vector3()

/**
 * 从物理层只读同步。`rollAngle` 由物理积分，渲染层**不自行积分**（联机两端才一致）。
 * 位置做插值（prevPos → pos），角度不做插值（碰撞那一帧轴会突变，球径下不可见）。
 */
export function syncBalls(meshes: readonly THREE.Mesh[], balls: readonly BallState[], alpha: number): void {
  for (let i = 0; i < meshes.length; i += 1) {
    const mesh = meshes[i]!
    const b = balls[i]!
    mesh.visible = !b.pocketed
    if (b.pocketed) continue

    const x = b.prevPos.x + (b.pos.x - b.prevPos.x) * alpha
    const y = b.prevPos.y + (b.pos.y - b.prevPos.y) * alpha
    target.copy(physicsToWorld(x, y, BALL_RADIUS_M))
    mesh.position.copy(target)

    const speed = Math.hypot(b.vel.x, b.vel.y)
    if (speed > 1e-6) {
      // 绕"垂直于运动方向的水平轴"滚动
      axis.set(-b.vel.y / speed, 0, b.vel.x / speed)
      mesh.setRotationFromAxisAngle(axis, b.rollAngle)
    }
  }
}
