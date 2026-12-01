/**
 * 输入（GDD 02）：触屏优先，同时支持鼠标与键盘。
 *
 * - **方向在台面坐标系里算**（屏幕 → 台面 raycast），竖屏/斜视下不会打偏 90°。
 * - **力度用屏幕像素**（12px 死区 / 188px 量程），与相机朝向无关。
 * - **抬指才击球**；拖回死区内取消（防误触）。
 * - 横竖屏切换时立即取消进行中的拖拽（否则抬指会打出一杆方向错 90° 的球）。
 */

import { dragToPower } from '../game/power'
import { screenToTable } from '../render3d/picking'
import type { CameraRig } from '../render3d/camera-rig'

export interface InputHandlers {
  onCharge: (angle: number, power: number) => void
  onFire: (angle: number, power: number) => void
  onCancel: () => void
  onPlace: (p: { x: number; y: number }) => void
  onNudge: (deltaAngle: number) => void
  onPause: () => void
  onAnyGesture: () => void
}

export class InputController {
  private dragging = false
  private startX = 0
  private startY = 0
  private startTable: { x: number; y: number } | null = null
  private power = 0
  private placementMode = false

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly rig: CameraRig,
    private readonly h: InputHandlers,
  ) {
    canvas.addEventListener('pointerdown', this.down)
    canvas.addEventListener('pointermove', this.move)
    canvas.addEventListener('pointerup', this.up)
    canvas.addEventListener('pointercancel', this.cancel)
    globalThis.addEventListener('keydown', this.key)
    // 横竖屏切换 = 取消拖拽
    globalThis.addEventListener('resize', this.cancel)
  }

  setPlacementMode(on: boolean): void {
    this.placementMode = on
    this.dragging = false
  }

  private tableAt(e: PointerEvent): { x: number; y: number } | null {
    return screenToTable(e.clientX, e.clientY, this.canvas.getBoundingClientRect(), this.rig.active)
  }

  private down = (e: PointerEvent): void => {
    this.h.onAnyGesture()
    const t = this.tableAt(e)
    if (this.placementMode) {
      if (t) this.h.onPlace(t)
      return
    }
    if (!t) return
    this.canvas.setPointerCapture(e.pointerId)
    this.dragging = true
    this.startX = e.clientX
    this.startY = e.clientY
    this.startTable = t
    this.power = 0
  }

  private move = (e: PointerEvent): void => {
    if (!this.dragging || !this.startTable) return
    const t = this.tableAt(e)
    if (!t) return
    const dist = Math.hypot(e.clientX - this.startX, e.clientY - this.startY)
    this.power = dragToPower(dist)
    // 后拉式瞄准：出杆方向 = 拖拽的反方向（在台面坐标系里取，不用屏幕 dx/dy）
    const dx = t.x - this.startTable.x
    const dy = t.y - this.startTable.y
    if (Math.abs(dx) + Math.abs(dy) < 1e-6) return
    const angle = Math.atan2(-dy, -dx)
    this.h.onCharge(angle, this.power)
  }

  private up = (e: PointerEvent): void => {
    if (!this.dragging || !this.startTable) return
    this.dragging = false
    const t = this.tableAt(e)
    if (this.power <= 0 || !t) {
      this.h.onCancel()
      return
    }
    const dx = t.x - this.startTable.x
    const dy = t.y - this.startTable.y
    const angle = Math.atan2(-dy, -dx)
    this.h.onFire(angle, this.power)
    this.power = 0
  }

  private cancel = (): void => {
    if (!this.dragging) return
    this.dragging = false
    this.power = 0
    this.h.onCancel()
  }

  private key = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      this.h.onPause()
      return
    }
    if (e.key === 'ArrowLeft') {
      this.h.onNudge(0.004)
      e.preventDefault()
    } else if (e.key === 'ArrowRight') {
      this.h.onNudge(-0.004)
      e.preventDefault()
    }
  }
}
