/**
 * 局内 HUD（DOM，不画进 canvas：中文排版、焦点环、44px 命中区由浏览器免费解决）。
 * 布局遵守「不遮挡袋口与瞄准所需最小信息集」（art-bible §12.4）。
 */

import type { MatchController } from '../game/match'
import { groupOf } from '../rules/groups'

export interface HudCallbacks {
  onPause: () => void
  onCamera: () => void
  onQuit: () => void
  onSpin: (top: number, side: number) => void
}

export class Hud {
  private readonly turnChip: HTMLElement
  private readonly groupChip: HTMLElement
  private readonly cameraBtn: HTMLButtonElement
  private readonly statusEl: HTMLElement
  private readonly powerFill: HTMLElement
  private readonly powerText: HTMLElement
  private readonly powerHint: HTMLElement
  private readonly spinDot: HTMLElement

  constructor(root: HTMLElement, cb: HudCallbacks) {
    const layer = document.createElement('div')
    layer.className = 'layer'

    const top = document.createElement('div')
    top.className = 'topbar'
    const left = document.createElement('div')
    left.className = 'btnrow'
    this.turnChip = chip('轮到你')
    this.groupChip = chip('未分球组')
    this.groupChip.classList.add('dim')
    left.append(this.turnChip, this.groupChip)

    const right = document.createElement('div')
    right.className = 'btnrow'
    this.cameraBtn = button('视角', cb.onCamera)
    const pauseBtn = button('暂停', cb.onPause)
    const quitBtn = button('退出', cb.onQuit)
    right.append(this.cameraBtn, pauseBtn, quitBtn)
    top.append(left, right)

    const bottom = document.createElement('div')
    bottom.className = 'bottombar'
    this.statusEl = document.createElement('div')
    this.statusEl.className = 'status'
    this.statusEl.textContent = '拖动瞄准，松手击球'

    const rightBottom = document.createElement('div')
    rightBottom.style.cssText = 'display:flex;align-items:flex-end;gap:10px;'

    const power = document.createElement('div')
    power.className = 'power'
    power.innerHTML = `
      <div class="label"><span>力度</span><span id="power-num">0%</span></div>
      <div class="track"><div class="fill"></div><div class="tick" style="left:55%"></div></div>
      <div class="hint"></div>`
    this.powerFill = power.querySelector('.fill') as HTMLElement
    this.powerText = power.querySelector('#power-num') as HTMLElement
    this.powerHint = power.querySelector('.hint') as HTMLElement

    const spin = document.createElement('div')
    spin.className = 'spinpad'
    spin.innerHTML = '<div class="cap">杆法</div><div class="dot"></div>'
    this.spinDot = spin.querySelector('.dot') as HTMLElement
    attachSpinPad(spin, this.spinDot, cb.onSpin)

    rightBottom.append(power, spin)
    bottom.append(this.statusEl, rightBottom)
    layer.append(top, bottom)
    root.appendChild(layer)
  }

  setStatus(text: string, kind: 'normal' | 'foul' | 'good' = 'normal', sub?: string): void {
    this.statusEl.className = `status${kind === 'normal' ? '' : ` ${kind}`}`
    this.statusEl.innerHTML = ''
    this.statusEl.append(document.createTextNode(text))
    if (sub) {
      const s = document.createElement('span')
      s.className = 'sub'
      s.textContent = sub
      this.statusEl.appendChild(s)
    }
  }

  setPower(power: number, isBreak: boolean): void {
    const pct = Math.round(power * 100)
    this.powerFill.style.width = `${pct}%`
    this.powerFill.style.background = power < 0.4 ? 'var(--good)' : power < 0.75 ? 'var(--warn)' : 'var(--bad)'
    this.powerText.textContent = `${pct}%`
    this.powerHint.textContent = isBreak && power < 0.55 ? '开球至少 55%' : ''
  }

  update(m: MatchController): void {
    const you = m.state.turn === 0
    this.turnChip.innerHTML = m.phase === 'GAME_OVER' ? '对局结束' : you ? '轮到<b>你</b>' : '轮到<b>对手</b>'
    const g = m.state.group[m.state.turn]
    if (g === null) {
      this.groupChip.textContent = '未分球组'
      this.groupChip.classList.add('dim')
    } else {
      const left = m.groupRemaining(g)
      this.groupChip.textContent = left === 0 ? '可以打黑 8 了' : `${g === 'SOLIDS' ? '实色' : '花色'} 还剩 ${left} 颗`
      this.groupChip.classList.remove('dim')
    }
  }
}

function chip(text: string): HTMLElement {
  const el = document.createElement('div')
  el.className = 'chip'
  el.textContent = text
  return el
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button')
  b.className = 'btn'
  b.type = 'button'
  b.textContent = text
  b.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  return b
}

function attachSpinPad(el: HTMLElement, dot: HTMLElement, onSpin: (top: number, side: number) => void): void {
  let active = false
  const apply = (e: PointerEvent): void => {
    const r = el.getBoundingClientRect()
    const dx = e.clientX - (r.left + r.width / 2)
    const dy = e.clientY - (r.top + r.height / 2)
    const max = r.width / 2
    const nx = Math.max(-1, Math.min(1, dx / max))
    const ny = Math.max(-1, Math.min(1, dy / max))
    dot.style.left = `${50 + nx * 34}%`
    dot.style.top = `${50 + ny * 34}%`
    onSpin(-ny * 0.6, nx * 0.6)
  }
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation()
    active = true
    el.setPointerCapture(e.pointerId)
    apply(e)
  })
  el.addEventListener('pointermove', (e) => {
    if (active) apply(e)
  })
  const end = (e: PointerEvent): void => {
    if (!active) return
    active = false
    e.stopPropagation()
  }
  el.addEventListener('pointerup', end)
  el.addEventListener('pointercancel', end)
}

export { groupOf }
