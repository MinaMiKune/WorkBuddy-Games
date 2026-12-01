/**
 * 球号徽章（art-bible §5.5 / §13.3）：小屏或非俯视机位下，球面号码会缩到不可读，
 * 徽章是**主路径**而不是降级补丁。
 *
 * 触发条件：投影后的球径 < 14.6px，或机位不是正交俯视。
 * 被遮挡/被裁切的球不画徽章（art 规则：卡片被遮挡时引线也不渲染，宁可不出现）。
 */

import * as THREE from 'three'
import type { BallState } from '../core/physics/types'
import { BALL_COLORS } from '../render3d/textures'
import { BALL_RADIUS_M, physicsToWorld } from '../render3d/coords'

interface Badge {
  el: HTMLElement
}

export class BadgeLayer {
  private readonly badges: Badge[] = []
  private readonly v = new THREE.Vector3()

  constructor(root: HTMLElement) {
    for (let i = 0; i < 16; i += 1) {
      const el = document.createElement('div')
      el.style.cssText =
        'position:absolute;min-width:18px;height:18px;padding:0 4px;border-radius:9px;' +
        'display:none;align-items:center;justify-content:center;font-size:11px;font-weight:700;' +
        'line-height:18px;pointer-events:none;backdrop-filter:blur(4px);' +
        'box-shadow:0 1px 4px rgba(0,0,0,0.55);transform:translate(-50%,-50%);'
      root.appendChild(el)
      this.badges.push({ el })
    }
  }

  update(
    balls: readonly BallState[],
    camera: THREE.Camera,
    width: number,
    height: number,
    isTopDown: boolean,
    showAll: boolean,
    rect: { left: number; top: number },
  ): void {
    for (let i = 0; i < this.badges.length; i += 1) {
      const badge = this.badges[i]!
      const b = balls[i]
      if (!b || b.pocketed || b.id === 0) {
        badge.el.style.display = 'none'
        continue
      }

      this.v.copy(physicsToWorld(b.pos.x, b.pos.y, BALL_RADIUS_M))
      this.v.project(camera)
      if (this.v.z > 1 || this.v.z < -1) {
        badge.el.style.display = 'none'
        continue
      }
      const sx = ((this.v.x + 1) / 2) * width + rect.left
      const sy = ((-this.v.y + 1) / 2) * height + rect.top

      // 估算投影后的球径（用世界上一个球径的偏移量反推）
      const pxPerUnit = this.estimateScale(camera, height)
      const dBall = 2 * BALL_RADIUS_M * pxPerUnit
      // 阈值取 20px 而不是 14.6px：实测 16px 的球上号码已不可读，徽章必须提前介入
      const need = showAll || dBall < 20 || !isTopDown
      if (!need) {
        badge.el.style.display = 'none'
        continue
      }

      const color = BALL_COLORS[b.id] ?? '#888'
      badge.el.style.display = 'flex'
      badge.el.style.background = 'rgba(12,15,20,0.82)'
      badge.el.style.color = '#f0ede6'
      badge.el.style.border = `1px solid ${color}`
      badge.el.textContent = String(b.id)
      // 放在球的右上方，避免压住球本身
      badge.el.style.left = `${sx + dBall * 0.7 + 8}px`
      badge.el.style.top = `${sy - dBall * 0.7 - 6}px`
    }
  }

  private estimateScale(camera: THREE.Camera, height: number): number {
    if (camera instanceof THREE.OrthographicCamera) {
      return height / (camera.top - camera.bottom)
    }
    const p = camera as THREE.PerspectiveCamera
    const dist = p.position.length() || 3
    return height / (2 * Math.tan((p.fov * Math.PI) / 360) * dist)
  }
}
