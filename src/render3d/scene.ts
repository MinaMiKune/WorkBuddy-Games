/**
 * Three.js 场景层（ADR-0007 / ADR-0011）。
 *
 * 初始化顺序（art-bible §15，**顺序错了卡顿只是被挪到对局里**）：
 *   建场景图（材质/灯/envMap/阴影全就位）→ 定画质档 → compileAsync → 预热一帧 → 可交互
 *
 * 光照：单吊灯 spotLight + 环境光 + 程序化 RoomEnvironment（0 素材）。
 * 阴影默认**烘焙 blob**（16 个动态投影体每帧重绘阴影贴图是移动端最大不确定性），
 * 高画质档才开真实阴影。
 */

import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { BallState } from '../core/physics/types'
import { AimOverlay } from './aim-overlay'
import { buildBalls, syncBalls, type BallMeshes } from './ball-mesh'
import { CameraRig, type CameraPreset } from './camera-rig'
import { BALL_RADIUS_M, physicsToWorld } from './coords'
import { buildTable, type TableHandles } from './table-mesh'

export type Quality = 'LOW' | 'MEDIUM' | 'HIGH'

export class Render3D {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  readonly rig = new CameraRig()
  readonly aim = new AimOverlay()

  private readonly table: TableHandles
  private readonly balls: BallMeshes
  private readonly blobs: THREE.Mesh[] = []
  private spot!: THREE.SpotLight
  private quality: Quality = 'MEDIUM'
  private compiled = false

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
    this.renderer.setClearColor('#080a0d')
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 0.86

    this.scene.background = new THREE.Color('#080a0d')

    // 1) 场景图全部就位（材质 / 灯 / envMap / 阴影）
    this.table = buildTable()
    this.scene.add(this.table.group)
    this.balls = buildBalls()
    this.scene.add(this.balls.group)
    this.scene.add(this.aim.group)
    this.buildLights()
    this.buildEnv()
    this.buildBlobShadows()

    // 2) 画质档必须在 compile 之前定
    this.setQuality(this.quality)
  }

  private buildLights(): void {
    const ambient = new THREE.AmbientLight('#b9c4d0', 0.22)
    this.scene.add(ambient)

    // 唯一主光：台子上方那盏吊灯
    this.spot = new THREE.SpotLight('#ffe9c4', 6, 12, Math.PI / 4.2, 0.45, 1.2)
    // 与俯视相机错开，避免灯—球心—相机共线形成遮住整颗球贴图的白色正反射。
    this.spot.position.set(-0.65, 2.6, 0.45)
    this.spot.target.position.set(0, 0, 0)
    this.scene.add(this.spot, this.spot.target)

    // rim 方向光（不是第二盏"主光"）：给暗色球一个可辨的轮廓，否则 4 号紫球在台呢上只有 1.07:1
    const rim = new THREE.DirectionalLight('#9fb8ff', 0.45)
    rim.position.set(-1.6, 1.4, -1.2)
    this.scene.add(rim)
  }

  private buildEnv(): void {
    // 程序化环境，0 素材；不要换成"先没有、以后再挂 envMap"（会改 defines → 全场景重编译）
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04)
    this.scene.environment = env.texture
    this.scene.environmentIntensity = 0.25
    pmrem.dispose()
  }

  private buildBlobShadows(): void {
    const geo = new THREE.CircleGeometry(BALL_RADIUS_M * 1.25, 24)
    const mat = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.32, depthWrite: false })
    for (let i = 0; i < 16; i += 1) {
      const m = new THREE.Mesh(geo, mat)
      m.rotation.x = -Math.PI / 2
      m.position.y = 0.0015
      this.scene.add(m)
      this.blobs.push(m)
    }
  }

  setQuality(q: Quality): void {
    this.quality = q
    const dprCap = q === 'HIGH' ? 2 : q === 'MEDIUM' ? 1.5 : 1
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, dprCap))
    const realShadow = q === 'HIGH'
    this.renderer.shadowMap.enabled = realShadow
    this.spot.castShadow = realShadow
    if (realShadow) {
      this.spot.shadow.mapSize.set(1024, 1024)
      this.spot.shadow.bias = -0.0005
    }
    for (const b of this.blobs) b.visible = !realShadow
    // 材质 needsUpdate 只在切换档位时发生，且必须早于 compile
    for (const m of this.table.materials) m.needsUpdate = true
  }

  /** 编译 + 预热：在显示"开始"之前调用，避免点开始时黑屏 300ms */
  async warmup(): Promise<void> {
    if (this.compiled) return
    try {
      await this.renderer.compileAsync(this.scene, this.rig.active)
    } catch {
      this.renderer.compile(this.scene, this.rig.active)
    }
    this.renderer.render(this.scene, this.rig.active) // 预热一帧（GL 状态与纹理上传）
    this.compiled = true
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false)
    this.rig.setViewport(width, height)
  }

  setPreset(p: CameraPreset): void {
    this.rig.setPreset(p)
  }

  sync(balls: readonly BallState[], alpha: number): void {
    syncBalls(this.balls.meshes, balls, alpha)
    for (let i = 0; i < this.blobs.length; i += 1) {
      const b = balls[i]!
      const blob = this.blobs[i]!
      blob.visible = !b.pocketed && this.quality !== 'HIGH'
      if (!b.pocketed) {
        const p = physicsToWorld(b.pos.x, b.pos.y)
        blob.position.set(p.x, 0.0015, p.z)
      }
    }
    if (this.rig.preset === 'FOLLOW') {
      const cue = balls[0]
      this.rig.followTarget(cue && !cue.pocketed ? physicsToWorld(cue.pos.x, cue.pos.y, BALL_RADIUS_M) : null)
    }
  }

  render(): void {
    this.renderer.render(this.scene, this.rig.active)
  }

  /** 验收 P4/P5：对局中 program 数必须恒定 */
  programCount(): number {
    return this.renderer.info.programs?.length ?? 0
  }
}
