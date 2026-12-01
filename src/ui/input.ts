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
  onChargeStart: () => void
  onChargeEnd: () => void
  onFire: (angle: number, power: number) => void
  onCancel: () => void
  onPlace: (p: { x: number; y: number }) => void
  onNudge: (deltaAngle: number) => void
  onPause: () => void
  onAnyGesture: () => void
}

export class InputController {
  private dragging = false
  private activePointerId: number | null = null
  private startX = 0
  private startY = 0
  private startTable: { x: number; y: number } | null = null
  private lastTable: { x: number; y: number } | null = null
  private power = 0
  private chargeStarted = false
  private placementMode = false

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly rig: CameraRig,
    private readonly h: InputHandlers,
  ) {
    // 触屏/鼠标统一走 Pointer Events；move/up/cancel 必须挂在 window，
    // 否则手指移出 canvas 或浏览器取消指针时会丢掉整杆输入。
    canvas.style.touchAction = 'none'
    canvas.addEventListener('pointerdown', this.down)
    globalThis.addEventListener('pointermove', this.move, { passive: false })
    globalThis.addEventListener('pointerup', this.up)
    globalThis.addEventListener('pointercancel', this.cancel)
    globalThis.addEventListener('keydown', this.key)
    // 横竖屏切换 = 取消拖拽
    globalThis.addEventListener('resize', this.cancel)
  }

  setPlacementMode(on: boolean): void {
    if (this.placementMode === on) return
    this.placementMode = on
    // 只有进入放置模式才取消拖拽；每帧同步状态时绝不能清掉正在进行的蓄力。
    if (on) this.cancel()
  }

  private tableAt(e: PointerEvent): { x: number; y: number } | null {
    return screenToTable(e.clientX, e.clientY, this.canvas.getBoundingClientRect(), this.rig.active)
  }

  private down = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    this.h.onAnyGesture()
    e.preventDefault()
    const t = this.tableAt(e)
    if (this.placementMode) {
      if (t) this.h.onPlace(t)
      return
    }
    if (!t) return
    try {
      this.canvas.setPointerCapture(e.pointerId)
    } catch {
      /* 某些移动端 WebView 不支持 capture；window 监听仍能收尾 */
    }
    this.activePointerId = e.pointerId
    this.dragging = true
    this.startX = e.clientX
    this.startY = e.clientY
    this.startTable = t
    this.lastTable = t
    this.power = 0
    this.chargeStarted = false
  }

  private move = (e: PointerEvent): void => {
    if (!this.dragging || !this.startTable || (this.activePointerId !== null && e.pointerId !== this.activePointerId)) return
    e.preventDefault()
    const t = this.tableAt(e) ?? this.lastTable
    if (!t) return
    this.lastTable = t
    const dist = Math.hypot(e.clientX - this.startX, e.clientY - this.startY)
    if (!this.chargeStarted && dist > 0) {
      this.chargeStarted = true
      this.h.onChargeStart()
    }
    this.power = dragToPower(dist)
    if (this.power <= 0) return
    // 后拉式瞄准：出杆方向 = 拖拽的反方向（在台面坐标系里取，不用屏幕 dx/dy）
    const dx = t.x - this.startTable.x
    const dy = t.y - this.startTable.y
    if (Math.abs(dx) + Math.abs(dy) < 1e-6) return
    const angle = Math.atan2(-dy, -dx)
    this.h.onCharge(angle, this.power)
  }

  private up = (e: PointerEvent): void => {
    if (!this.dragging || !this.startTable || (this.activePointerId !== null && e.pointerId !== this.activePointerId)) return
    this.dragging = false
    this.activePointerId = null
    const t = this.tableAt(e) ?? this.lastTable
    const dx = t ? t.x - this.startTable.x : 0
    const dy = t ? t.y - this.startTable.y : 0
    const angle = Math.atan2(-dy, -dx)
    const hadCharge = this.chargeStarted
    this.chargeStarted = false
    if (this.power <= 0 || !t || Math.abs(dx) + Math.abs(dy) < 1e-6) {
      this.power = 0
      this.h.onCancel()
      if (hadCharge) this.h.onChargeEnd()
      return
    }
    const power = this.power
    this.power = 0
    this.h.onFire(angle, power)
    this.h.onChargeEnd()
  }

  private cancel = (): void => {
    if (!this.dragging) return
    this.dragging = false
    this.activePointerId = null
    this.power = 0
    const hadCharge = this.chargeStarted
    this.chargeStarted = false
    this.h.onCancel()
    if (hadCharge) this.h.onChargeEnd()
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
