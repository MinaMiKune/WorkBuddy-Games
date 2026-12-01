/**
 * 相机（GDD 09）：4 个预设 + 竖屏绕台心转 90°。
 *
 * - **默认 = 正交俯视**：视觉坐标 = 物理坐标，瞄准精度不打折。
 * - 竖屏是**旋转相机**，不是旋转世界：光源锚在世界空间，转世界会把高光和阴影一起转走。
 * - 禁止用负缩放/镜像矩阵实现竖屏（det 必须为 +1，否则侧塞方向与反弹角全部反了）。
 */

import * as THREE from 'three'
import { TABLE_LEN_M, TABLE_WID_M } from './coords'

export type CameraPreset = 'TOP' | 'OBLIQUE' | 'FOLLOW' | 'CLOSEUP'

export interface RigState {
  preset: CameraPreset
  portrait: boolean
  aspect: number
}

const TOP_MARGIN = 0.42 // 台面外沿留白（含木框与 HUD 安全区）

export class CameraRig {
  readonly ortho: THREE.OrthographicCamera
  readonly persp: THREE.PerspectiveCamera
  active: THREE.Camera
  preset: CameraPreset = 'TOP'
  portrait = false

  private aspect = 16 / 9
  private readonly followOffset = new THREE.Vector3()

  constructor() {
    this.ortho = new THREE.OrthographicCamera(-2, 2, 1, -1, 0.01, 60)
    this.persp = new THREE.PerspectiveCamera(32, 1, 0.01, 60)
    this.active = this.ortho
    this.apply()
  }

  setViewport(width: number, height: number): void {
    this.aspect = width / Math.max(1, height)
    this.portrait = height > width
    this.persp.aspect = this.aspect
    this.persp.updateProjectionMatrix()
    this.apply()
  }

  setPreset(preset: CameraPreset): void {
    this.preset = preset
    this.apply()
  }

  get isTopDown(): boolean {
    return this.preset === 'TOP'
  }

  private apply(): void {
    const yaw = this.portrait ? Math.PI / 2 : 0
    if (this.preset === 'TOP') {
      this.active = this.ortho
      // 竖屏把台面长边转到竖向：需要容纳的宽高互换
      const baseW = TABLE_LEN_M + TOP_MARGIN * 2
      const baseH = TABLE_WID_M + TOP_MARGIN * 2
      const needW = this.portrait ? baseH : baseW
      const needH = this.portrait ? baseW : baseH
      // 取能完整容纳台面的视锥
      const viewH = Math.max(needH, needW / this.aspect)
      const viewW = viewH * this.aspect
      this.ortho.left = -viewW / 2
      this.ortho.right = viewW / 2
      this.ortho.top = viewH / 2
      this.ortho.bottom = -viewH / 2
      this.ortho.position.set(0, 6, 0)
      this.ortho.up.set(0, 0, -1)
      this.ortho.lookAt(0, 0, 0)
      this.ortho.updateProjectionMatrix()
      // 绕台心（Y 轴）旋转相机：position 与 up 一起转，世界与光照不动
      this.ortho.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
      this.ortho.up.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
      this.ortho.lookAt(0, 0, 0)
      return
    }

    this.active = this.persp
    const spec =
      this.preset === 'OBLIQUE'
        ? { fov: 32, elev: Math.PI / 4, dist: 4.4 }
        : this.preset === 'FOLLOW'
          ? { fov: 38, elev: (32 * Math.PI) / 180, dist: 4.6 }
          : { fov: 45, elev: (12 * Math.PI) / 180, dist: 2.2 }
    this.persp.fov = spec.fov
    // 竖屏/窄视口要拉远，否则台面被裁掉（透视机位的水平视野随 aspect 变窄）
    const fit = Math.max(1, 1.15 / this.aspect)
    const dist = spec.dist * fit
    const y = Math.sin(spec.elev) * dist
    const r = Math.cos(spec.elev) * dist
    this.persp.position.set(r * Math.cos(yaw), y, r * Math.sin(yaw) + 0.001)
    this.followOffset.copy(this.persp.position)
    this.persp.up.set(0, 1, 0)
    this.persp.lookAt(0, 0, 0)
    this.persp.updateProjectionMatrix()
  }

  /** 跟随机位：相机位置 = 母球 + 固定偏移，注视母球（不是绕原点转，否则台面会飞出画面） */
  followTarget(worldPos: THREE.Vector3 | null): void {
    if (this.preset !== 'FOLLOW' || !worldPos) return
    this.persp.position.copy(worldPos).add(this.followOffset)
    this.persp.lookAt(worldPos)
  }
}
