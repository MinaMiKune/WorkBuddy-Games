/**
 * 台面、库边、木框、袋口 —— **全部程序化几何，零 GLB**。
 *
 * 库边直接消费 `core/table/colliders` 的 6 条线段（与物理同源），
 * 袋口直接消费 `core/table/pockets` 的捕获圆与弦 —— 视觉洞口与入袋判定不允许各画各的。
 */

import * as THREE from 'three'
import { buildCushions } from '../core/table/colliders'
import { buildPockets } from '../core/table/pockets'
import { BALL_RADIUS_M, TABLE_LEN_M, TABLE_WID_M, UNIT, physicsToWorld } from './coords'
import { makeFeltTexture, makeWoodTexture } from './textures'

const CUSHION_H = 0.045
const CUSHION_W = 0.055
const FRAME_W = 0.13
const FRAME_H = 0.11

export interface TableHandles {
  readonly group: THREE.Group
  readonly materials: THREE.Material[]
}

export function buildTable(): TableHandles {
  const group = new THREE.Group()
  const materials: THREE.Material[] = []

  const feltTex = makeFeltTexture()
  const woodTex = makeWoodTexture()

  // ── 台呢（可玩区） ──────────────────────────────────────
  const feltMat = new THREE.MeshStandardMaterial({ map: feltTex, roughness: 0.95, metalness: 0 })
  materials.push(feltMat)
  const felt = new THREE.Mesh(new THREE.BoxGeometry(TABLE_LEN_M, 0.02, TABLE_WID_M), feltMat)
  felt.position.y = -0.01
  felt.receiveShadow = true
  group.add(felt)

  // 台呢外沿的围裙（与库边同色的布面延伸）
  const apronMat = new THREE.MeshStandardMaterial({ color: '#16362a', roughness: 0.95 })
  materials.push(apronMat)
  const apron = new THREE.Mesh(
    new THREE.BoxGeometry(TABLE_LEN_M + 2 * CUSHION_W, 0.02, TABLE_WID_M + 2 * CUSHION_W),
    apronMat,
  )
  apron.position.y = -0.021
  group.add(apron)

  // ── 库边（6 段，与物理同源） ──────────────────────────────
  const cushionMat = new THREE.MeshStandardMaterial({ color: '#1d4a39', roughness: 0.85 })
  materials.push(cushionMat)
  for (const c of buildCushions()) {
    const a = physicsToWorld(c.a.x, c.a.y)
    const b = physicsToWorld(c.b.x, c.b.y)
    const mid = a.clone().add(b).multiplyScalar(0.5)
    const len = a.distanceTo(b)
    const dir = b.clone().sub(a).normalize()
    const geo = new THREE.BoxGeometry(len, CUSHION_H, CUSHION_W)
    const mesh = new THREE.Mesh(geo, cushionMat)
    // 库边内表面贴在碰撞线上，库边体向外扩
    const outward = new THREE.Vector3(-c.normal.x, 0, -c.normal.y)
    mesh.position.set(mid.x + outward.x * (CUSHION_W / 2), CUSHION_H / 2, mid.z + outward.z * (CUSHION_W / 2))
    mesh.rotation.y = -Math.atan2(dir.z, dir.x)
    mesh.castShadow = false
    mesh.receiveShadow = true
    group.add(mesh)
  }

  // ── 袋口（黑洞 + 袋唇） ──────────────────────────────────
  const holeMat = new THREE.MeshStandardMaterial({ color: '#050607', roughness: 1 })
  materials.push(holeMat)
  const rimMat = new THREE.MeshStandardMaterial({ color: '#241a12', roughness: 0.6, metalness: 0.3 })
  materials.push(rimMat)
  for (const p of buildPockets()) {
    const center = physicsToWorld(p.captureCenter.x, p.captureCenter.y)
    const r = p.captureRadius * UNIT
    const hole = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.85, 0.12, 32), holeMat)
    hole.position.set(center.x, -0.06, center.z)
    group.add(hole)

    const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.008, 8, 32), rimMat)
    rim.rotation.x = -Math.PI / 2
    rim.position.set(center.x, 0.002, center.z)
    group.add(rim)
  }

  // ── 木框（4 块 + 黄铜角件） ──────────────────────────────
  const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.35, metalness: 0.05 })
  materials.push(woodMat)
  const outerL = TABLE_LEN_M + 2 * CUSHION_W + 2 * FRAME_W
  const innerL = TABLE_LEN_M + 2 * CUSHION_W
  const innerW = TABLE_WID_M + 2 * CUSHION_W

  const rails: [number, number, number, number][] = [
    [outerL, FRAME_W, 0, -(innerW + FRAME_W) / 2],
    [outerL, FRAME_W, 0, (innerW + FRAME_W) / 2],
    [FRAME_W, innerW, -(innerL + FRAME_W) / 2, 0],
    [FRAME_W, innerW, (innerL + FRAME_W) / 2, 0],
  ]
  for (const [w, d, x, z] of rails) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, FRAME_H, d), woodMat)
    m.position.set(x, FRAME_H / 2 - 0.03, z)
    m.receiveShadow = true
    group.add(m)
  }

  const brassMat = new THREE.MeshStandardMaterial({ color: '#8a6a3b', roughness: 0.35, metalness: 0.8 })
  materials.push(brassMat)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.006, 0.05), brassMat)
      cap.position.set(sx * (innerL / 2 + FRAME_W / 2), FRAME_H - 0.028, sz * (innerW / 2 + FRAME_W / 2))
      group.add(cap)
    }
  }

  // 桌面标记：头线（开球线）与脚点，用极细的浅色几何，不抢眼
  const markMat = new THREE.MeshBasicMaterial({ color: '#3d6b57', transparent: true, opacity: 0.5 })
  materials.push(markMat)
  const headLine = new THREE.Mesh(new THREE.PlaneGeometry(0.0015, TABLE_WID_M), markMat)
  headLine.rotation.x = -Math.PI / 2
  headLine.position.copy(physicsToWorld(0.25, 0.25, 0.001))
  group.add(headLine)
  const footSpot = new THREE.Mesh(new THREE.CircleGeometry(0.004, 16), markMat)
  footSpot.rotation.x = -Math.PI / 2
  footSpot.position.copy(physicsToWorld(0.75, 0.25, 0.001))
  group.add(footSpot)

  // 球杆架等装饰一律不做：这是球房的一张台子，不是房间
  return { group, materials }
}

export { BALL_RADIUS_M }
