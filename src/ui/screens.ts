/**
 * 外部屏幕：主菜单 / 暂停 / 设置 / 规则 / 排行榜 / 教程 / 结算。
 * 全部 DOM（中文字体与可访问性由浏览器负责），不进入 3D 场景。
 */

import type { BoardEntry, BoardMode, Settings } from '../meta/storage'
import type { AiLevel, MatchMode } from '../game/state'
import type { Quality } from '../render3d/scene'
import type { CameraPreset } from '../render3d/camera-rig'

export interface ScreenActions {
  startMatch: (mode: MatchMode, level: AiLevel) => void
  resume: () => void
  restart: () => void
  quitToMenu: () => void
  openSettings: () => void
  openRules: () => void
  openBoard: () => void
  openTutorial: () => void
  close: () => void
  updateSettings: (patch: Partial<Settings>) => void
  clearBoard: () => void
}

export class Screens {
  private readonly el: HTMLElement
  private current: HTMLElement | null = null

  constructor(root: HTMLElement, private readonly a: ScreenActions) {
    this.el = document.createElement('div')
    this.el.className = 'layer'
    root.appendChild(this.el)
  }

  get isOpen(): boolean {
    return this.current !== null
  }

  hide(): void {
    this.current?.remove()
    this.current = null
  }

  private show(html: string, bind?: (p: HTMLElement) => void): void {
    this.hide()
    const screen = document.createElement('div')
    screen.className = 'screen'
    const panel = document.createElement('div')
    panel.className = 'panel'
    panel.innerHTML = html
    screen.appendChild(panel)
    this.el.appendChild(screen)
    this.current = screen
    bind?.(panel)
    panel.querySelectorAll<HTMLElement>('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => this.dispatch(btn.dataset.act ?? '', btn))
    })
  }

  private dispatch(act: string, el: HTMLElement): void {
    const a = this.a
    switch (act) {
      case 'ai-easy': return a.startMatch('AI', 'EASY')
      case 'ai-normal': return a.startMatch('AI', 'NORMAL')
      case 'ai-hard': return a.startMatch('AI', 'HARD')
      case 'local': return a.startMatch('LOCAL', 'NORMAL')
      case 'resume': return a.resume()
      case 'restart': return a.restart()
      case 'menu': return a.quitToMenu()
      case 'settings': return a.openSettings()
      case 'rules': return a.openRules()
      case 'board': return a.openBoard()
      case 'tutorial': return a.openTutorial()
      case 'close': return a.close()
      case 'clear-board':
        if (el instanceof HTMLButtonElement) {
          a.clearBoard()
          el.textContent = '已清空'
          el.setAttribute('disabled', 'true')
        }
        return
    }
  }

  mainMenu(): void {
    this.show(
      `
      <div class="title-badge">MIDNIGHT CLUB</div>
      <h1>午夜球房</h1>
      <p>一张台子，一盏灯。美式 8 球，打完一颗再谈下一颗。</p>
      <div class="menu">
        <button class="btn primary" data-act="ai-normal">单人挑战<small>与普通 AI 打一局，开球由你开始</small></button>
        <button class="btn" data-act="ai-easy">练习 · 简单 AI<small>瞄准误差大，适合熟悉手感</small></button>
        <button class="btn" data-act="ai-hard">挑战 · 困难 AI<small>会检查遮挡、会走位，失误很少</small></button>
        <button class="btn" data-act="local">本地双人<small>同一台设备，轮流击球</small></button>
        <button class="btn ghost" data-act="tutorial">怎么玩（30 秒教程）</button>
        <button class="btn ghost" data-act="rules">规则说明</button>
        <button class="btn ghost" data-act="board">本地排行榜</button>
        <button class="btn ghost" data-act="settings">设置</button>
      </div>
      <div class="footer-note">离线可玩。排行榜只存在这台设备上，不上传任何数据。</div>`,
    )
  }

  pause(): void {
    this.show(`
      <h1>已暂停</h1>
      <p>台面保持原样，随时回来。</p>
      <div class="menu">
        <button class="btn primary" data-act="resume">继续对局</button>
        <button class="btn" data-act="restart">重开一局</button>
        <button class="btn ghost" data-act="rules">规则说明</button>
        <button class="btn ghost" data-act="settings">设置</button>
        <button class="btn ghost" data-act="menu">退出到主菜单</button>
      </div>`)
  }

  gameOver(won: boolean, shots: number, seconds: number, detail: string): void {
    this.show(`
      <h1>${won ? '你赢了' : '本局结束'}</h1>
      <p>${detail}</p>
      <p>共用杆 ${shots} 次 · 用时 ${Math.floor(seconds / 60)} 分 ${Math.round(seconds % 60)} 秒</p>
      <div class="menu">
        <button class="btn primary" data-act="restart">再来一局</button>
        <button class="btn" data-act="board">看看本地排行榜</button>
        <button class="btn ghost" data-act="menu">回到主菜单</button>
      </div>`)
  }

  settings(s: Settings, vibrateSupported: boolean): void {
    this.show(
      `
      <h1>设置</h1>
      <div class="setting"><span>总音量</span><input id="s-master" type="range" min="0" max="100" value="${Math.round(s.master * 100)}"></div>
      <div class="setting"><span>音乐 / 底噪</span><input id="s-music" type="range" min="0" max="100" value="${Math.round(s.music * 100)}"></div>
      <div class="setting"><span>静音</span><input id="s-muted" type="checkbox" ${s.muted ? 'checked' : ''}></div>
      ${
        vibrateSupported
          ? `<div class="setting"><span>振动反馈</span><input id="s-haptics" type="checkbox" ${s.haptics ? 'checked' : ''}></div>`
          : `<div class="setting"><span>振动反馈</span><span class="note">本设备不支持振动反馈</span></div>`
      }
      <div class="setting"><span>减弱动效</span><input id="s-motion" type="checkbox" ${s.reducedMotion ? 'checked' : ''}></div>
      <div class="setting"><span>画质</span><select id="s-quality">
        <option value="LOW" ${s.quality === 'LOW' ? 'selected' : ''}>低（无实时阴影）</option>
        <option value="MEDIUM" ${s.quality === 'MEDIUM' ? 'selected' : ''}>中（默认）</option>
        <option value="HIGH" ${s.quality === 'HIGH' ? 'selected' : ''}>高（实时阴影）</option>
      </select></div>
      <div class="setting"><span>默认视角</span><select id="s-camera">
        <option value="TOP" ${s.camera === 'TOP' ? 'selected' : ''}>正交俯视（最准）</option>
        <option value="OBLIQUE" ${s.camera === 'OBLIQUE' ? 'selected' : ''}>斜视 45°</option>
        <option value="FOLLOW" ${s.camera === 'FOLLOW' ? 'selected' : ''}>跟随母球</option>
        <option value="CLOSEUP" ${s.camera === 'CLOSEUP' ? 'selected' : ''}>低角度特写</option>
      </select></div>
      <div class="setting"><span>蓄力时自动切回俯视</span><input id="s-autotop" type="checkbox" ${s.autoTopDown ? 'checked' : ''}></div>
      <div class="setting"><span>显示全部球号徽章</span><input id="s-badges" type="checkbox" ${s.showAllBadges ? 'checked' : ''}></div>
      <div class="menu">
        <button class="btn" data-act="clear-board">清空本地排行榜</button>
        <button class="btn primary" data-act="close">完成</button>
      </div>
      <div class="footer-note">音效不影响判定。静音时所有规则信息仍以文字显示。</div>`,
      (p) => {
        const a = this.a
        p.querySelector('#s-master')?.addEventListener('input', (e) =>
          a.updateSettings({ master: Number((e.target as HTMLInputElement).value) / 100 }),
        )
        p.querySelector('#s-music')?.addEventListener('input', (e) =>
          a.updateSettings({ music: Number((e.target as HTMLInputElement).value) / 100 }),
        )
        p.querySelector('#s-muted')?.addEventListener('change', (e) =>
          a.updateSettings({ muted: (e.target as HTMLInputElement).checked }),
        )
        p.querySelector('#s-haptics')?.addEventListener('change', (e) =>
          a.updateSettings({ haptics: (e.target as HTMLInputElement).checked }),
        )
        p.querySelector('#s-motion')?.addEventListener('change', (e) =>
          a.updateSettings({ reducedMotion: (e.target as HTMLInputElement).checked }),
        )
        p.querySelector('#s-quality')?.addEventListener('change', (e) =>
          a.updateSettings({ quality: (e.target as HTMLSelectElement).value as Quality }),
        )
        p.querySelector('#s-camera')?.addEventListener('change', (e) =>
          a.updateSettings({ camera: (e.target as HTMLSelectElement).value as CameraPreset }),
        )
        p.querySelector('#s-autotop')?.addEventListener('change', (e) =>
          a.updateSettings({ autoTopDown: (e.target as HTMLInputElement).checked }),
        )
        p.querySelector('#s-badges')?.addEventListener('change', (e) =>
          a.updateSettings({ showAllBadges: (e.target as HTMLInputElement).checked }),
        )
      },
    )
  }

  rules(): void {
    this.show(`
      <h1>规则说明</h1>
      <p>美式 8 球。打进属于自己的那一组，再合法打进黑 8，就赢。</p>
      <h2>怎么打</h2>
      <ul>
        <li><b>瞄准</b>：在台面上按住并往后拖，像拉杆一样。松手即出杆。</li>
        <li><b>力度</b>：拖得越远越用力，右下角的力度条会实时显示。</li>
        <li><b>杆法</b>：右下圆盘。上 = 高杆跟进，下 = 低杆回拉，左右 = 侧塞。</li>
        <li><b>取消</b>：拖回起点附近再松手，这一杆就不打了。</li>
      </ul>
      <h2>分组</h2>
      <ul>
        <li>开局台面是开放的，先进球的那一组归你（开球那一杆不算分组）。</li>
        <li>一杆进两个不同组，算<b>先落袋</b>的那颗。</li>
        <li>1–7 是实色，9–15 是花色，8 是黑 8。</li>
      </ul>
      <h2>犯规（后果都一样：换对手，并让他自由摆球）</h2>
      <table>
        <tr><th>编号</th><th>情况</th></tr>
        <tr><td>F1-01</td><td>母球也进袋了</td></tr>
        <tr><td>F2-01</td><td>空杆：母球谁也没碰到</td></tr>
        <tr><td>F2-02</td><td>先碰到的是对方的球</td></tr>
        <tr><td>F2-03</td><td>还没轮到你打黑 8，就先碰了黑 8</td></tr>
        <tr><td>F3-01</td><td>碰球之后，既没有球碰库、也没有球进袋</td></tr>
      </table>
      <h2>胜负</h2>
      <ul>
        <li>清完自己那组，<b>无犯规</b>打进黑 8 → 你赢。</li>
        <li>没清完就进黑 8，或打黑 8 时犯规 → 你输。</li>
        <li><b>开球就把黑 8 撞进不算输</b>：黑 8 拿出来归位，继续打（E0-01）。</li>
      </ul>
      <h2>本作的简化</h2>
      <ul>
        <li>不用报袋、不计时、不判推杆与连击。</li>
        <li>开球力度至少 55%，代替"四球碰库"那条规则。</li>
        <li>自由球全台可放（开球时的初始摆球仍须在厨房内）。</li>
      </ul>
      <div class="menu"><button class="btn primary" data-act="close">知道了</button></div>`)
  }

  tutorial(): void {
    this.show(`
      <h1>30 秒上手</h1>
      <h3>第 1 步 · 瞄准</h3>
      <p>按住台面任意处，<b>往后拖</b>。白色那条线是母球要走的路，半透明那颗球是它会撞到哪儿。</p>
      <h3>第 2 步 · 力度</h3>
      <p>拖得越远越用力。<b>开球需要 55% 以上</b>，力度条上的黄铜刻度线就是 55%。</p>
      <h3>第 3 步 · 出杆</h3>
      <p>松开手指就出杆。拖回起点附近再松手，就取消这一杆。</p>
      <h3>第 4 步 · 赢球</h3>
      <p>先清完自己那一组，再无犯规打进黑 8。母球落袋、空杆、先碰错球，都会让对手获得自由球。</p>
      <div class="menu">
        <button class="btn primary" data-act="ai-easy">开始练习（简单 AI）</button>
        <button class="btn ghost" data-act="close">返回</button>
      </div>`)
  }

  board(entries: Record<BoardMode, BoardEntry>, names: Record<BoardMode, string>): void {
    const rows = (Object.keys(entries) as BoardMode[])
      .map((k) => {
        const e = entries[k]
        const rate = e.potted > 0 && e.shots > 0 ? ((e.potted / e.shots) * 100).toFixed(0) : '0'
        return `<tr><td>${names[k]}</td><td class="num">${e.wins}</td><td class="num">${e.losses}</td><td class="num">${e.bestStreak}</td><td class="num">${e.fewestShots ?? '—'}</td><td class="num">${e.fastestWinSec === null ? '—' : `${Math.round(e.fastestWinSec)}s`}</td><td class="num">${rate}%</td></tr>`
      })
      .join('')
    this.show(`
      <h1>本地排行榜</h1>
      <p>只记录这台设备上的对局，按模式分开统计。</p>
      <table>
        <tr><th>模式</th><th class="num">胜</th><th class="num">负</th><th class="num">最长连胜</th><th class="num">最少杆</th><th class="num">最快胜</th><th class="num">进球率</th></tr>
        ${rows}
      </table>
      <div class="menu">
        <button class="btn" data-act="clear-board">清空记录</button>
        <button class="btn primary" data-act="close">返回</button>
      </div>`)
  }
}
