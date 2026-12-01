/**
 * 瞄准辅助的 3D 表达：入射线、幽灵球、目标球被击出方向、球杆。
 * 几何全部来自 game/aim.ts（纯 2D），这里只负责画。
 */

import * as THREE from 'three'
import type { AimTarget } from '../game/aim'
import { BALL_RADIUS_M, physicsToWorld } from './coords'

export class AimOverlay {
  readonly group = new THREE.Group()
  private readonly cueLine: THREE.Mesh
  private readonly objectLine: THREE.Mesh
  private readonly ghost: THREE.Mesh
  private readonly cueStick: THREE.Mesh
  private readonly lineMat: THREE.MeshBasicMaterial
  private readonly objMat: THREE.MeshBasicMaterial

  constructor() {
    this.lineMat = new THREE.MeshBasicMaterial({ color: '#e8dcc0', transparent: true, opacity: 0.75 })
    this.objMat = new THREE.MeshBasicMaterial({ color: '#8fd6b4', transparent: true, opacity: 0.65 })
    const lineGeo = new THREE.CylinderGeometry(0.0018, 0.0018, 1, 6)
    lineGeo.translate(0, 0.5, 0) // 让原点在起点，便于按长度拉伸
    this.cueLine = new THREE.Mesh(lineGeo, this.lineMat)
    this.objectLine = new THREE.Mesh(lineGeo.clone(), this.objMat)

    this.ghost = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS_M, 24, 16),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.28, wireframe: true }),
    )

    const cueGeo = new THREE.CylinderGeometry(0.0035, 0.008, 0.85, 12)
    cueGeo.translate(0, 0.425, 0)
    cueGeo.rotateX(Math.PI / 2)
    this.cueStick = new THREE.Mesh(
      cueGeo,
      new THREE.MeshStandardMaterial({ color: '#a97b46', roughness: 0.4, metalness: 0.1 }),
    )

    this.group.add(this.cueLine, this.objectLine, this.ghost, this.cueStick)
  }

  private placeLine(mesh: THREE.Mesh, from: THREE.Vector3, dir: THREE.Vector3, length: number): void {
    mesh.position.copy(from)
    mesh.scale.set(1, length, 1)
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize())
  }

  update(
    visible: boolean,
    cuePos: { x: number; y: number } | null,
    angle: number,
    aim: AimTarget | null,
    power: number,
    charging: boolean,
  ): void {
    this.group.visible = visible && charging && cuePos !== null
    if (!this.group.visible || !cuePos) return

    const cue = physicsToWorld(cuePos.x, cuePos.y, BALL_RADIUS_M)
    const dir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle))

    // 入射线：到幽灵球，或一个固定长度
    const len = aim ? cue.distanceTo(physicsToWorld(aim.ghost.x, aim.ghost.y, BALL_RADIUS_M)) : 0.5
    this.placeLine(this.cueLine, cue, dir, len)

    // 球杆只在蓄力时出现（静态时台面上不留一根杆）
    this.cueStick.visible = charging
    const pullback = 0.12 + Math.max(0, Math.min(1, power)) * 0.45
    this.cueStick.position.copy(cue).addScaledVector(dir, -pullback)
    this.cueStick.position.y = BALL_RADIUS_M * 1.1
    this.cueStick.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().negate())
    this.cueStick.rotateX(-0.06)

    if (aim) {
      this.ghost.visible = true
      this.ghost.position.copy(physicsToWorld(aim.ghost.x, aim.ghost.y, BALL_RADIUS_M))
      const objFrom = physicsToWorld(aim.objectPos.x, aim.objectPos.y, BALL_RADIUS_M)
      const objDir = new THREE.Vector3(aim.objectDir.x, 0, aim.objectDir.y)
      this.objectLine.visible = true
      this.placeLine(this.objectLine, objFrom, objDir, 0.55)
    } else {
      this.ghost.visible = false
      this.objectLine.visible = false
    }
  }
}
