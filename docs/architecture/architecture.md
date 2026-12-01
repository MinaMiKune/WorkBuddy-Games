# 《午夜球房》技术架构（Architecture）

> 阶段：Phase 3 / P3-ENG-01
> 作者：程基岩（engineering-lead）
> 状态：待用户审批
> 版本：v1.0
>
> **上游唯一依据**：`design/concept.md`（尤其 §6.1 范围、§10 网页化取舍、附录 A 规则判定、附录 B 术语单位）。
> **下游消费者**：Phase 4 Epic/Story 拆分、Phase 5 `src/` 实现、Phase 5 QA 测试计划。
> **本文档不覆盖**：逐系统数值与公式（GDD）、色值与视觉（`design/art-bible.md`）、用例与执行（QA）。

---

## 0. 一页速读

| 问题 | 结论 |
|---|---|
| 运行时形态 | 单页静态站点；`index.html` + 一个 ESM bundle + CSS；无后端、无运行时依赖 |
| 渲染 | Canvas 2D 绘制**世界层**（球桌/球/瞄准辅助/特效）；**HUD 与菜单用 DOM** |
| 物理 | 自研 2D 刚体（球）＋1D 线段碰撞体（库边/袋唇）；固定步长 1/120s，CCD（扫掠 TOI），无隧穿 |
| 单位 | 台面长 = 1.0 的归一化单位；物理与分辨率完全无关 |
| 规则 | 纯函数，只吃 `ShotSnapshot + PhysicsEvent[]`，输出 `ShotResolution` 数据；不读帧率/时钟/随机 |
| 状态 | 单一 `MatchState`；输入经命令队列；AI 与人类共用 `ShotCommand` |
| 确定性 | 无 RNG（AI 噪声用可播种 xorshift）、无 `Date.now`、迭代顺序固定、事件稳定排序 |
| 构建 | Vite + TS strict + Vitest；`base` 可配置以支持 GitHub Pages 子路径 |
| 帧预算 | 16.6ms：物理 ≤ 4ms、世界渲染 ≤ 6ms、HUD ≤ 1ms、AI 单次决策 ≤ 6ms（仅 TURN_START 帧） |

---

## 1. 分层架构

### 1.1 层与职责

```
┌───────────────────────────────────────────────────────────────────────┐
│ app/      装配层：bootstrap 接线、主循环（RAF + 累加器）、resize        │
├───────────────────────────────────────────────────────────────────────┤
│ ui/       输入与 HUD：Pointer 抽象、拖拽状态机、DOM HUD、菜单、提示     │
├───────────────────────────────────────────────────────────────────────┤
│ render/   世界绘制：布局变换、DPR、精灵缓存、图层（桌/球/瞄准/特效）   │
├───────────────────────────────────────────────────────────────────────┤
│ game/     流程：状态机、命令归约、击球执行、AI、放置校验、配置         │
├───────────────────────────────────────────────────────────────────────┤
│ rules/    规则：快照、犯规、定组、延续、胜负（**全部纯函数**）          │
├───────────────────────────────────────────────────────────────────────┤
│ core/     内核：math、table 几何常量、physics、定步长、可播种 RNG       │
├───────────────────────────────────────────────────────────────────────┤
│ platform/ 浏览器边界：RAF、resize 观察、localStorage、env、后续 audio   │
└───────────────────────────────────────────────────────────────────────┘
```

| 层 | 职责 | 明确禁止 |
|---|---|---|
| `core/` | 向量/几何数学、台面几何常量、物理世界与步进、事件生成、定步长调度、可播种 RNG | 禁止 import 任何其他层；禁止触碰 `window`/`document`/`performance.now()`；禁止 `Math.random()`；禁止 `console.log` 以外的副作用（日志仅在 dev flag 下） |
| `rules/` | 从快照+事件流判定犯规/定组/延续/胜负/放置合法性；输出**纯数据**结果 | 禁止读写 `MatchState`；禁止每帧轮询球位置；禁止依赖渲染帧率、`performance.now()`、随机数；禁止 import `game`/`render`/`ui`/`app` |
| `game/` | 状态机与转移守卫、击球生命周期、命令归约、AI 决策、配置装载、把 `ShotResolution` 写入 `MatchState` | 禁止 import `render`/`ui`/`app`/`platform`；禁止在 `RESOLVING` 之外写球组/回合/胜负字段 |
| `render/` | 只读消费世界状态与只读视图模型，画到 Canvas | 禁止写任何游戏状态；禁止 import `rules`；禁止读 `localStorage` |
| `ui/` | 把浏览器输入翻译成 `InputCommand`；DOM HUD 的读写；布局变化上报 | 禁止直接改物理/规则状态（只能 enqueue 命令）；禁止持有"游戏状态副本"（只能持有投影视图） |
| `platform/` | 封装所有浏览器 API | 禁止含游戏逻辑 |
| `app/` | 唯一允许 import 全部层的地方 | 禁止包含玩法判定 |

### 1.2 依赖方向（编译期可检查）

```
app → ui, render, game, platform
ui → game(types/commands), render(仅世界坐标变换类型), core(math)
render → game(read models), core(math/table), ui 不允许被 render 依赖
game → rules, core, (platform 仅 storage 通过注入)
rules → core(math) 只许 import `core/math` 与 `core/table` 的类型
core → 无
platform → 无
```

**硬性规则（Fitness Test 会失败构建）**：

1. `core/**` 与 `rules/**` 不得出现 `import ... from '../render'|'../ui'|'../app'|'../platform'`。
2. `core/**` 与 `rules/**` 不得出现 `window` / `document` / `Math.random` / `Date.now` / `performance.now`。
3. `render/**` 不得 import `rules/**`；`game/**` 不得 import `render/**`。
4. `package.json` 的 `dependencies` 必须为空对象（允许 `devDependencies`）。

---

## 2. 目录树

```
/
├─ index.html
├─ package.json               # dependencies: {} ; devDependencies: vite, typescript, vitest, @vitest/coverage-v8
├─ tsconfig.json              # strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes, noImplicitOverride
├─ tsconfig.node.json
├─ vite.config.ts             # base 可配置；build.target es2020；单 chunk 预算检查
├─ vitest.config.ts           # environment: node（core/rules 不需要 DOM）
├─ .github/workflows/pages.yml
├─ docs/architecture/         # 本目录
├─ design/ production/        # 上游设计产物（本层不改动）
├─ public/                    # 仅 favicon / robots；不得放图片字体音频
├─ src/
│  ├─ main.ts                        # 唯一入口：import bootstrap → run()
│  ├─ app/
│  │  ├─ bootstrap.ts                # 组装依赖：canvas, layout, input, renderer, match, loop
│  │  ├─ loop.ts                     # RAF + 固定步长累加器 + alpha 插值 + 埋点
│  │  └─ resize.ts                   # ResizeObserver → 重算 Layout → 重建精灵缓存
│  ├─ core/
│  │  ├─ math/
│  │  │  ├─ vec2.ts                  # add/sub/scale/dot/len/lenSq/normalize/rot/lerp/clamp
│  │  │  ├─ scalar.ts                # clamp/lerp/approachZero/eps
│  │  │  ├─ geom.ts                  # segment closest point / swept circle-vs-circle & circle-vs-segment TOI
│  │  │  └─ exact.ts                 # bitEqual / 位级深比较（确定性断言用）
│  │  ├─ table/
│  │  │  ├─ constants.ts             # 归一化尺寸、球半径、袋口开口、阈值；全部 Object.freeze
│  │  │  ├─ colliders.ts             # 由常量生成 rail/jaw SegmentCollider[]
│  │  │  ├─ pockets.ts               # Pocket[]（含 capture 圆与外法线）
│  │  │  └─ rack.ts                  # 三角摆球位姿（纯函数，含 8 球位与底角异色）
│  │  ├─ physics/
│  │  │  ├─ types.ts                 # BallState / WorldState / SpinState / PhysicsEvent
│  │  │  ├─ step.ts                  # stepWorld(world, dt, cfg) → StepResult（核心，无副作用）
│  │  │  ├─ broadphase.ts            # 球 AABB + 球 vs 线段 的 TOI 候选宽度筛
│  │  │  ├─ sweep.ts                 # 窄相 TOI 求解（球-球、球-段、球-袋）
│  │  │  ├─ impulse.ts               # 碰撞响应：球-球法向冲量+切向摩擦；球-段反弹+摩擦
│  │  │  ├─ spin.ts                  # 旋转注入与衰减（撞球修正、撞库偏转）
│  │  │  ├─ rest.ts                  # 全静止判定（阈值 + 连续 12 步）
│  │  │  ├─ safety.ts                # 球心硬约束、出界兜底、开发期 assert
│  │  │  ├─ events.ts                # 事件收集、稳定排序、去抖合并
│  │  │  └─ simulate.ts              # simulateShot(world,cfg)：测试/重放专用的同步跑完
│  │  ├─ time/fixed-step.ts          # 累加器（advance(elapsedMs) → steps）
│  │  └─ rng/xorshift.ts             # 可播种 PRNG（仅 AI 用，物理不许用）
│  ├─ rules/
│  │  ├─ types.ts                    # ShotSnapshot / FoulKind / ShotResolution / RuleContext
│  │  ├─ snapshot.ts                 # makeSnapshot(matchState, cfg) → ShotSnapshot（纯）
│  │  ├─ events-query.ts             # firstCueContact / pocketedInOrder / hasRailAfter(...)（纯）
│  │  ├─ fouls.ts                    # detectFouls(snapshot, events) → FoulKind[]（纯，含优先级）
│  │  ├─ groups.ts                   # assignGroups(snapshot, events) → GroupAssignment | null（纯）
│  │  ├─ turn.ts                     # decideContinuation/nextShooter/needsPlacement（纯）
│  │  ├─ game-over.ts                # decideGameOver(snapshot, events, fouls) → 结果（纯，E0..E3）
│  │  ├─ resolve-shot.ts             # 组合以上 → ShotResolution（纯，唯一对外入口）
│  │  └─ placement.ts                # isValidPlacement(pos, world, table)（纯）
│  ├─ game/
│  │  ├─ state.ts                    # MatchState / GamePhase / PlayerId 定义
│  │  ├─ transitions.ts              # 转移表 + canTransition + assertTransition（守卫）
│  │  ├─ commands.ts                 # InputCommand / ShotCommand / MenuCommand 定义
│  │  ├─ match.ts                    # MatchController：enqueue(cmd) → advance(dt) → 状态推进
│  │  ├─ shot.ts                     # beginShot(state, ShotCommand) / endShot(state, resolution)
│  │  ├─ aim.ts                      # 瞄准角度、虚球环、母球偏转提示（纯计算，渲染只画）
│  │  ├─ power.ts                    # 拖拽距离 → 力度 0..1（死区、开球 55% clamp）
│  │  ├─ ai/
│  │  │  ├─ candidates.ts            # 规则式候选生成（直球/切球/安全球）
│  │  │  ├─ evaluate.ts             # 候选打分（进球概率近似 + 走位余量）
│  │  │  ├─ noise.ts                 # 难度档位噪声（用注入的 RNG）
│  │  │  └─ controller.ts            # 产出 ShotCommand（与人类同构）
│  │  └─ config.ts                   # 数值配置（物理阈值/AI 档位/力度曲线），标注"数值待 GDD"
│  ├─ render/
│  │  ├─ layout.ts                    # computeLayout(viewport, orientation) → Layout + worldToScreen/screenToWorld
│  │  ├─ dpr.ts                       # min(devicePixelRatio, 2) → backing store 尺寸
│  │  ├─ canvas.ts                    # 取得 2d context（alpha:false, desynchronized:true）
│  │  ├─ theme.ts                     # ThemeTokens 接口 + 从 art-bible 落值的实现（唯一色值来源）
│  │  ├─ sprite-cache.ts              # 球/球桌静态层的离屏位图缓存（按 DPR 重建）
│  │  ├─ text.ts                      # 程序化字体度量与数字绘制（球号/提示）
│  │  └─ layers/
│  │     ├─ table.ts                  # 静态层（台呢/木框/袋口黑口/灯光渐变）
│  │     ├─ balls.ts                  # 球（sprite + 旋转 + 高光 + 接触阴影 + 旋转指示）
│  │     ├─ aim.ts                    # 瞄准线 / 虚球环 / 母球偏转短线 / 力度指示
│  │     ├─ effects.ts                # 粉笔灰、入袋消散、犯规闪烁（对象池）
│  │     └─ debug.ts                  # dev：碰撞盒、TOI、静止计数、帧耗时
│  └─ ui/
│     ├─ input/
│     │  ├─ pointer.ts                # Pointer Events 统一抽象（mouse/touch/pen）
│     │  ├─ drag.ts                   # 拖拽状态机（按下/移动/死区/松手/取消/捕获）
│     │  ├─ spin-input.ts             # 打击点圆盘 → { topSpin, sideSpin } ∈ [-1,1] 归一化
│     │  └─ keyboard.ts               # Esc / R / 空格（可选蓄力）
│     ├─ hud-layout.ts                # HUD 独立布局单元（见 §8.7；不参与世界变换）
│     ├─ dom.ts                       # 极简 DOM 创建与更新工具（无框架）
│     └─ hud/
│        ├─ power.ts                  # 力度条 + 百分比 + 55% 开球线
│        ├─ spin.ts                   # 旋转圆盘（圆盘 r=26 / 打击点 r=7 / 位移上限 16px / 命中区 ≥44px）
│        ├─ badges.ts                 # 辅助标记模式：球号徽章 + 引线（跟随世界坐标）
│        ├─ status.ts                 # 底部状态条（回合 + 犯规文案）
│        ├─ menu.ts                   # 主菜单薄面板
│        ├─ placement.ts              # 自由球放置提示
│        ├─ gameover.ts               # 结算面板（胜方/用时/再来一局）
│        └─ toast.ts                  # 一次性浮层提示
└─ tests/
   ├─ unit/{core,rules,game,render}/
   ├─ determinism/                    # 100 次重放位级一致
   ├─ table-cases/                    # 附录 A 规则矩阵（数据驱动）
   └─ fitness/imports.test.ts         # 依赖方向与禁用 API 的静态检查
```

---

## 3. 数据流

### 3.1 一帧（渲染循环）

```
RAF(t)
  │
  ├─ platform/raf → app/loop.ts: elapsedMs = clamp(t - last, 0, 100)
  │
  ├─ core/time/fixed-step.advance(elapsedMs) → N (0..4)   ← 超出则丢弃余量并记 dropCount
  │
  ├─ for i in 1..N:
  │     game/match.advanceFixed(1/120)
  │        ├─ 若 SHOT_IN_FLIGHT: world' = core/physics.stepWorld(world, dt, cfg)
  │        │     ├─ 追加 events（稳定排序）
  │        │     ├─ 全静止? → emit REST_REACHED（第 12 步）
  │        │     └─ RESOLVING: rules.resolveShot(snapshot, allEvents) → ShotResolution
  │        │           └─ game/match 在 RESOLVING 内写入 groupAssignment/nextShooter/gameOver
  │        └─ 其它状态：处理命令队列（输入 / AI / 放置确认）
  │
  ├─ alpha = fixedStep.alpha()
  ├─ render: 读 world（pos 用 prevPos 与 pos 按 alpha 插值）→ 绘制世界层
  ├─ ui/hud: 仅在投影值变化时写 DOM（字符串比对，避免布局抖动）
  └─ 埋点（dev）：frameMs / physicsMs / steps / eventsPerShot
```

### 3.2 一次击球（逻辑时序）

```
AIMING ──(SpinCommand)──→ AIMING(spin 更新)
AIMING ──(pointerdown)──→ CHARGING
CHARGING ──(pointermove)──→ CHARGING (angle/power 实时)
CHARGING ──(Esc/pointercancel)──→ AIMING        ← 唯一回退路径
CHARGING ──(pointerup 且 power>0)──→ shot.begin():
        1. snapshot = rules.makeSnapshot(match, cfg)      ← 只读快照，之后整杆只读它
        2. cmd = game/power + aim → ShotCommand{angle,power,spin}（开球 clamp 55%）
        3. world = physics.worldFromBalls(match.balls, cmd)  ← 注入母球初速与旋转
        4. events = [] ; restSteps = 0
        5. 状态 → SHOT_IN_FLIGHT（单向，不可逆）
SHOT_IN_FLIGHT ──(全静止 12 步)──→ RESOLVING
RESOLVING:
        resolution = rules.resolveShot(snapshot, events, ctx)
        match 应用 resolution（唯一写入口）：
          · groupAssignment → groups
          · nextShooter → shooter
          · needsPlacement → AWAITING_PLACEMENT
          · eightBallRespot → 8 球回脚点
          · gameOver → GAME_OVER
          否则 → TURN_START
AWAITING_PLACEMENT ──(确认合法位置)──→ TURN_START   （不可跳过）
TURN_START ──(AI 方)──→ AI 决策（一次性，≤6ms）→ AIMING(自动填充 angle/power/spin)
TURN_START ──(人类)──→ AIMING
```

### 3.3 事件流（物理 → 规则 的唯一通道）

```ts
type PhysicsEvent =
  | { kind: 'ball-ball';     a: BallId; b: BallId; t: number; speed: number; normal: Vec2 }
  | { kind: 'ball-rail';     ball: BallId; rail: RailId; t: number; speed: number }
  | { kind: 'ball-pocketed'; ball: BallId; pocket: PocketId; t: number }
```

- `t` = 相对本杆起点的模拟秒数（= `stepIndex * dt + toiInStep`），**不是**渲染时间。
- 同 `t` 的多个事件按 **(t, 类别优先级, 球 id 升序)** 稳定排序；类别优先级 `ball-ball < ball-rail < ball-pocketed`。
- 规则层只允许通过 `rules/events-query.ts` 访问事件流；**禁止**读 `world.balls[].pos` 判断是否进球。

---

## 4. 关键类型草案（TS interface 级）

```ts
// ── core/math ─────────────────────────────────────────────
export interface Vec2 { readonly x: number; readonly y: number }
export type MutableVec2 = { x: number; y: number }

// ── core/table ────────────────────────────────────────────
export const enum BallId { Cue = 0 }              // 1..15 为目标球；数组下标 == id
export type PocketId = 'c1' | 'c2' | 'c3' | 'c4' | 'm1' | 'm2' | 'm3' | 'm4'
export type RailId = number                        // 库边/袋唇线段下标

export interface SegmentCollider {
  readonly a: Vec2; readonly b: Vec2
  readonly kind: 'cushion' | 'jaw'
  readonly restitution: number
  readonly friction: number
}
export interface Pocket {
  readonly id: PocketId
  readonly captureCenter: Vec2
  readonly captureRadius: number
  readonly mouthMid: Vec2
  readonly outwardNormal: Vec2
}

// ── core/physics ──────────────────────────────────────────
export interface SpinState {                       // 2 自由度，-1..1（冻结契约：字段名 topSpin / sideSpin）
  readonly topSpin: number                         // +1 高杆跟进 / -1 低杆回拉
  readonly sideSpin: number                        // +1 右塞 / -1 左塞
}
export interface BallState {
  readonly id: BallId
  pos: MutableVec2
  prevPos: MutableVec2                             // 渲染插值用，不参与物理
  vel: MutableVec2                                 // 单位：台面长/秒
  spin: SpinState                                  // 仅母球在 MVP 中有非零值
  pocketed: boolean
}
export interface WorldState {
  readonly balls: BallState[]                      // length 16，下标 == BallId
  time: number                                     // 本杆已模拟秒数
  restSteps: number                                // 连续静止固定步计数
}
export interface StepResult {
  readonly world: WorldState
  readonly events: readonly PhysicsEvent[]         // 本步内新产生，已排序
  readonly allAtRest: boolean
}
export interface PhysicsConfig {
  readonly dt: number                              // 1/120
  readonly ballRadius: number
  readonly rollingDecel: number                    // 滚动摩擦减速度（长/秒²）
  readonly slidingDecel: number
  readonly spinDecayPerSecond: number
  readonly cushionRestitution: number
  readonly ballRestitution: number
  readonly restSpeedEps: number
  readonly restSpinEps: number
  readonly restStepsRequired: 12                   // 冻结：12
  readonly maxToiIterationsPerStep: number         // 16
}

// ── rules ─────────────────────────────────────────────────
export type PlayerId = 0 | 1
export type Group = 'open' | 'solids' | 'stripes'
export type FoulKind =
  | 'cue-ball-pocketed'      // F1
  | 'wrong-ball-first'       // F2（含"未碰到任何球"）
  | 'no-rail-or-pocket'      // F3
  | 'eight-ball-illegal'     // F4

export interface ShotSnapshot {                    // 冻结：整杆只读
  readonly shooter: PlayerId
  readonly groupOfShooter: Group
  readonly onEight: boolean
  readonly isBreakShot: boolean
  readonly cueBallPos: Vec2
  readonly ballsRemaining: number
}
export interface GroupAssignment { readonly player: PlayerId; readonly group: Exclude<Group,'open'> }
export type GameOverReason = 'legal-eight' | 'illegal-eight'

// 冻结契约：RESOLVING 内**两步、顺序不可交换**
export function assignGroups(s: ShotSnapshot, ev: readonly PhysicsEvent[]): GroupAssignment | null
//   ↑ 开球杆短路（isBreakShot → null，永不分配）；有犯规 → null；
//     同杆两色 → 取 BallPocketed 事件时间序第一颗。纯函数，不读 MatchState。
export function evaluateContinuation(
  s: ShotSnapshot, ev: readonly PhysicsEvent[],
  assigned: GroupAssignment | null, fouls: readonly FoulKind[],
): { readonly continuation: 'continue' | 'handover'; readonly nextShooter: PlayerId }
//   ↑ 必须接收第 1 步的产物：延续判定依赖「己方球」这一概念，顺序反了会算错。
//     禁止在本函数内部再调用 assignGroups（否则出现第二条定组路径）。

// 可复用的归位纯函数（E0 黑 8 归位 / 犯规后目标球归位 共用）
export function respotBall(
  ball: BallId, world: ReadonlyWorld, table: TableGeometry,
): Vec2
//   ↑ 脚点 → 被占则沿 +x 向底库顺延至最近空位；返回位姿而不写入（由 shot.ts 应用）。
//     必须与 isValidPlacement 共用同一套"重叠"判定，避免"归位到非法位置"。

export interface ShotResolution {                  // 纯数据，game 层负责应用
  readonly fouls: readonly FoulKind[]              // 已按优先级排列，[0] 为展示理由
  readonly groupAssignment: GroupAssignment | null
  readonly ballsPocketed: readonly BallId[]        // 时间序
  readonly nextShooter: PlayerId
  readonly continuation: 'continue' | 'handover'
  readonly needsPlacement: boolean                 // 自由球（全台）
  readonly eightBallRespot: boolean                // E0
  readonly gameOver: { readonly winner: PlayerId; readonly reason: GameOverReason } | null
}

// ── game ──────────────────────────────────────────────────
export type GamePhase =
  | 'boot' | 'menu' | 'racking' | 'turn-start' | 'aiming' | 'charging'
  | 'shot-in-flight' | 'resolving' | 'awaiting-placement' | 'game-over'

export interface ShotCommand {                     // 人类与 AI 的同一输出
  readonly angle: number                           // 弧度，世界坐标
  readonly power: number                           // 0..1
  readonly spin: SpinState
}

export type InputCommand =
  | { readonly type: 'pointer-move'; readonly screen: Vec2 }
  | { readonly type: 'press';        readonly screen: Vec2 }
  | { readonly type: 'release';      readonly screen: Vec2 }
  | { readonly type: 'cancel' }
  | { readonly type: 'spin';         readonly spin: SpinState }
  | { readonly type: 'confirm-placement' }
  | { readonly type: 'menu';         readonly action: 'start-local'|'start-ai'|'resume'|'restart'|'to-menu'|'mute' }
  | { readonly type: 'restart' }
  | { readonly type: 'pause' }

export interface MatchState {
  phase: GamePhase
  shooter: PlayerId
  groups: readonly [Group, Group]                  // ['open','open'] 起
  balls: readonly BallState[]                      // 逻辑球位（与 physics world 同构）
  isBreakShot: boolean
  snapshot: ShotSnapshot | null                    // 本杆快照，CHARGING→SHOT_IN_FLIGHT 时写入
  shotEvents: readonly PhysicsEvent[]
  aim: { readonly angle: number; readonly power: number; readonly spin: SpinState }
  placement: { readonly pos: Vec2; readonly valid: boolean } | null
  lastResolution: ShotResolution | null
  winner: PlayerId | null
  matchStartTimeMs: number                         // 仅 UI 计时展示，不参与规则
}

// ── render ────────────────────────────────────────────────
export interface Layout {
  readonly dpr: number                             // min(devicePixelRatio, 2)
  readonly cssWidth: number; readonly cssHeight: number
  readonly backingWidth: number; readonly backingHeight: number
  readonly mode: 'landscape' | 'portrait'          // 见 §8.3（决定虚拟空间与台面矩形）
  readonly scale: number                           // 虚拟单位 → CSS px（= min(cssW/VW, cssH/VH)）
  readonly virtual: { w: number; h: number }       // 1280×720 或 576×1200
  readonly tableRect: { x: number; y: number; w: number; h: number }  // 可玩区在虚拟空间中的矩形
  worldToScreen(p: Vec2): Vec2                     // 世界单位（台长=1）→ CSS px
  screenToWorld(p: Vec2): Vec2                     // 逆变换；渲染与输入共用同一实例
  pxToWorld(px: number): number                    // 线宽补偿：max(px, 1/(scale·dpr)) / (scale·REF_TABLE_PX)
}
// ── render/theme.ts ───────────────────────────────────────
// 唯一色值来源。**直接 re-export `art-bible.md §2.1` 的常量，不新建一套命名。**
// 命名权归 art-director；此处只声明实现侧需要消费哪些（缺任何一个即视为 spec 缺口）。
export {
  FELT_CORE, FELT_BASE, FELT_EDGE,                 // 台呢三阶明度（渐变 0 / 0.55 / 1.0 停靠点）
  CUSHION_BASE, CUSHION_NOSE,                      // 库边胶条
  WOOD_TOP, WOOD_MID, WOOD_DARK, WOOD_HIGHLIGHT, BRASS,
  POCKET_VOID, POCKET_LEATHER, POCKET_RIM,
  BALL_CUE, BALL_1, /* … BALL_15（9..15 复用 1..7 色相） */
  BALL_INK, BALL_DISC, BALL_RIM_LIGHT,
  UI_BG, UI_PANEL, UI_PANEL_UP, UI_DIVIDER, UI_STROKE, UI_TEXT, UI_TEXT_DIM,
  UI_ACCENT, UI_ACCENT_HI,
  STATE_SUCCESS, STATE_FOUL, STATE_FOUL_TXT, STATE_WARN, STATE_SELECTED, STATE_DANGER,
} from './theme-tokens'
export interface ThemeLayout {                     // 几何/排版 token（同为 art-bible 派生，单位见 §16）
  readonly R_TABLE: number; readonly R_CARD: number; readonly R_PILL: number
  readonly STROKE_1: number; readonly STROKE_2: number; readonly STROKE_3: number
  readonly FONT_UI: string; readonly FONT_NUM: string
  readonly T_SCORE: number; readonly T_H1: number; readonly T_BODY: number; readonly T_BADGE: number
}

```

---

## 5. 坐标系、几何常量与规格裁决

### 5.1 坐标系

- 台面（胶面矩形）左上角为原点，`x` 沿长边向右，`y` 沿短边向下，单位：**台面长 = 1.0**。
- 台面胶面矩形：`[0,1] × [0,0.5]`。
- **球心活动域** = 胶面矩形内缩一个球半径：`[r, 1-r] × [r, 0.5-r]`。

> **⚠ 规格冲突（已裁决，不阻塞开工）**
> `concept.md §6.1` 写「球半径 : 台面长 = 1 : 44.5（对应 57mm 球 / 2540mm 台面）」。按 57mm **直径** / 2540mm = 1 : 44.56，所以 1:44.5 是**直径**比，标签写错、括号里的数值是对的。若按**半径**取 1/44.5 = 0.02247，则球直径 0.0449 → 台面宽只能容纳 11 颗球并排（真实 22 颗），球会明显偏大。
> **裁决：取 `d : 台长 = 1 : 44.0`，即 `BALL_R = 1/88 ≈ 0.011364`。**
> 理由不是"哪个更接近 concept"，而是**单一真相源**：`art-bible.md §8.1` 已冻结可玩区 `880 × 440`、球径 `20`（= 880/44），且袋口开口（`2.1d = 42` / `2.2d = 44`）、球号字号（`0.5d = 10`）、条纹带高度（`0.52d`）全部是以这颗 `d = 20px` 为基准推导的。若物理侧取 1:44.5（`d = 19.78px`），袋口在物理与视觉上会差 1.1%，等于又造出第二条真相源。
> 与 concept 括号内数值相差 1.1%，视觉与物理上均不可辨；`design-strategist` 只需在 GDD 把该行标签改成「球**直径** : 台面长 = 1 : 44.5」即可（值不改）。改回只需动 `BALL_R` 一个常量。

### 5.2 常量（`core/table/constants.ts`，全部 `as const` + `Object.freeze`）

| 名称 | 值（归一化） | 说明 |
|---|---|---|
| `TABLE_LENGTH` | 1.0 | 台面长（定义单位） |
| `TABLE_WIDTH` | 0.5 | 2:1 |
| `BALL_R` | **1/88 ≈ 0.011364** | 见 §5.1 裁决；`2r = 1/44`，在 880px 台长下恰为 20px |
| `HEAD_STRING_X` | 0.25 | 开球区（厨房）右边界 |
| `FOOT_SPOT` | (0.75, 0.25) | 脚点 |
| `CORNER_MOUTH` | 2.1 × 2r = **0.047727** | 角袋开口（= 42px @880） |
| `SIDE_MOUTH` | 2.2 × 2r = **0.05** | 中袋开口（= 44px @880） |
| `CORNER_CAPTURE_R` | 21 / 880 = **0.023864** | 角袋捕获圆半径（= art-bible 的 `r = 21`） |
| `SIDE_CAPTURE_R` | 22 / 880 = **0.025** | 中袋捕获圆半径（= art-bible 的 `r = 22`） |
| `RACK_GAP` | 0（相切） | 球堆紧密无缝隙 |
| `REST_STEPS_REQUIRED` | 12 | **冻结** |
| `FIXED_DT` | 1/120 | **冻结** |
| `REF_TABLE_PX` | 880 | **仅用于"px 规格 → 归一化"换算**（见下） |

> **px ↔ 归一化的唯一换算入口**：`art-bible.md` 的全部尺寸以"880px 台长"为基准（如木框 44px、袋口 21/22、条纹 0.52d）。
> 实现侧只允许一个函数做换算：`core/table/pxSpec(px) = px / REF_TABLE_PX`。
> **禁止**在渲染代码里出现 `880`、`20`、`42` 这类像素魔数——它们只能出现在 `constants.ts` 的 `REF_TABLE_PX` 派生处，或 `render/theme.ts` 的排版 token 里。

### 5.3 边界即线段集合（统一碰撞体模型）

物理只认识两类碰撞体：**圆（球）** 与 **线段（库边 / 袋唇）**，加 **捕获圆（袋口）**。

- 6 条库边面 → 6 条 cushion 线段。
- 每个角袋：两侧库边各被开口切断，断口到袋口圆之间补 2 条 jaw 线段（共 4 角 × 2 = 8 条）。
- 每个中袋：2 条 jaw 线段（2 × 2 = 4 条）。
- 合计 `SegmentCollider[]` = 6 库边（被切断后实际 8 段）+ 12 jaw = 20 段（最终数量由 `colliders.ts` 按常量生成，勿硬编码）。

**好处**：碰撞代码只有一条路径（swept circle vs segment），袋唇弹跳天然出现，无"系统判定"痕迹（满足支柱二）。球心越界只可能是数值 bug，因此 `safety.ts` 提供**开发期 assert + 生产期 clamp + `safetyClampCount` 计数器**（计数 > 0 即视为物理缺陷，写进测试断言）。

### 5.4 袋口捕获圆的**切点不变量**（关键构造，否则会误吸球）

冻结契约：捕获圆半径 = art-bible 的 `21`（角）/ `22`（中）；入袋判定为圆判定（concept §10-11）。

**但圆心不能放在可玩区角点上。** 若圆心 = 角点、半径 = 21px，则球心到角点距离只要 < 21px 即判入袋——一颗**静止在袋口旁的球**（球心距角点 `√2·r ≈ 14.1px`）会被立即吸入。这会让"贴着角袋的球"不可能存在，`respotBall` 与自由球放置也会随机触发入袋。

**约束构造（`pockets.ts` 必须满足）**：

```
captureRadius R = 21/880（角）或 22/880（中）
mouthMid        = 袋口弦的中点（弦 = 两侧库边断口的连线）
outwardNormal   = 由台面指向台外、垂直于弦的单位向量
captureCenter   = mouthMid + outwardNormal × R        ← 圆与袋口弦相切
```

即**捕获圆与袋口弦相切、整体位于台面之外**。推论：球心进入捕获圆 ⟺ 它已经越过袋口弦——"球越过袋口平面才算入袋"，与玩家看到的几何完全一致（支柱二），且不会误吸台面内的球。

**必须写成测试（M1）**：
1. 球心在 `(r, r)`（紧贴角袋角落）时**不在**任何捕获圆内。
2. 球心越过袋口弦 0.5px 时**在**捕获圆内。
3. 六个袋的捕获圆两两不相交。
4. 球心在可玩区内缩一个球半径的整个活动域内，**没有任何一点**落在捕获圆内（这是上一条的强化版，能一次性抓住构造错误）。

> 视觉上 art-bible 画的袋口黑圆（`r = 21/22`，圆心在角点）与物理捕获圆**是同心圆关系但不是同一个圆**：前者是"洞口的形状"（有一半探入台面），后者是"判定用的圆"（完全在台外）。两者共用半径数值，由 `constants.ts` 同源派生，渲染不得自行另算。

---

## 6. 物理运行时序（`stepWorld` 单步）

```
stepWorld(world, dt, cfg):
 1. 若所有球速度=0 且 spin=0 → restSteps++ ；返回 allAtRest = restSteps >= 12
 2. remaining = dt ; events = [] ; iter = 0
 3. while remaining > 0 and iter < cfg.maxToiIterationsPerStep:
      a. broadphase: 对每对未入袋球取其运动 AABB 相交 → 候选；球 vs 每段线段取 AABB 相交 → 候选
      b. narrowphase: 求每个候选的 TOI ∈ [0, remaining]
           · 球-球：相对运动的圆-圆二次方程（|p_rel + v_rel·t| = 2r）
           · 球-段：先判球心到线段的最近点距离 = r 的最近 t；再判端点（胶囊端）
      c. toiMin = min(所有候选 TOI, 本步剩余内可能的入袋 TOI)
      d. 若无候选 → 整体推进 remaining，退出循环
      e. 把所有球推进 toiMin（含 spin 衰减、摩擦速度衰减，摩擦"夹到零"）
      f. 在 t = stepStart + (dt - remaining) + toiMin 处求解碰撞：
           · ball-ball：法向冲量（restitution）+ 切向摩擦 + 旋转注入（跟进/回拉）
           · ball-rail：法向反弹（restitution）+ 切向库边摩擦 + 侧塞修正反弹角
           · 检查入袋：球心进入各 pocket.captureRadius → pocketed = true，速度清零
      g. 记录事件，remaining -= toiMin，iter++
 4. 若 iter 触及上限：推进余量（不再解碰撞），events 追加诊断标记（dev only），
    PhysicsStats.toiOverflow++（测试断言必须为 0）
 5. 位置硬约束 safety.clamp()；若发生 clamp → safetyClampCount++
 6. 静止判定：speed < restSpeedEps 且 |topSpin|,|sideSpin| < restSpinEps
      → 速度与 spin 直接置 0（防抖），restSteps++；否则 restSteps = 0
 7. 事件稳定排序后返回
```

**穿透与隧穿的处理（关键）**

- **不做**"先移动再回弹"的离散检测（3 台面长/秒的开球速度下，单步位移 0.025 > 球直径 0.0227，必然穿透）。
- **采用 CCD**：所有碰撞在 TOI 处求解，因此永不存在重叠状态，也无需位置修正（positional correction）。
- **静止接触**（球堆相切）不会触发碰撞：窄相入口先判 `closingSpeed > eps`，相切且相对速度非接近时 TOI 为 `null`，避免球堆在静止时每步互相弹开。
- **最坏情况有界**：单步最多 16 次 TOI 迭代；触及上限记 `toiOverflow` 并在测试中要求为 0（真实 break 实测迭代数通常 1–3）。
- **摩擦夹零**：滚动摩擦按"减到零即停"实现（`speed = max(0, speed - decel*dt)`，方向保留），**不允许**出现 `v = v - sign(v)·decel·dt` 越过零点后反向振荡——这是"球永远停不下来"的头号成因。

**半隐式欧拉 + 摩擦的两阶段**

- 每步先更新速度（摩擦衰减）再更新位置（`p += v·dt`）——半隐式（symplectic）欧拉，稳定且能量单调衰减。
- 滑动/滚动两阶段：由 `spin` 是否仍在打滑决定使用 `slidingDecel` 还是 `rollingDecel`。MVP 可先只实现 `rollingDecel` + spin 的独立衰减（GDD 定稿后补滑动阶段），接口不变。

**旋转注入的约束（防"看不清的物理"）**

- `spin` **只在碰撞事件中影响结果**（球-球后的速度修正、球-库反弹角修正），**绝不施加连续横向力**（否则成为弧线球，违反 §10-10）。
- 实现为 `core/physics/spin.ts` 中的纯函数：`applyBallBallSpin(velOut, cmdSpin, normal, cfg)`、`applyRailSpin(velOut, spin, normal, cfg)`、`decaySpin(spin, dt, cfg)`。
- 测试接缝：`spin = 0` 时轨迹必须与"spin 系统完全关闭"逐位一致（防止零值引入数值噪声）。

---

## 7. 状态机与命令模型

### 7.1 转移表（`game/transitions.ts`）

| From | Event | To | 守卫 |
|---|---|---|---|
| `boot` | initialized | `menu` | — |
| `menu` | menu:start-local / start-ai | `racking` | — |
| `racking` | rackReady | `turn-start` | 先手 = P1 |
| `turn-start` | humanReady | `aiming` | `!needsPlacement` |
| `turn-start` | aiTurn | `aiming` | AI 决策完成（一次调用产出 `ShotCommand`） |
| `aiming` | press | `charging` | 母球未入袋、无待放置 |
| `aiming` | spin | `aiming` | 允许随时改旋转 |
| `charging` | release(power>0) | `shot-in-flight` | **单向不可逆** |
| `charging` | cancel / release(power=0) | `aiming` | 唯一回退 |
| `shot-in-flight` | restReached(12 步) | `resolving` | 物理层上报 |
| `resolving` | resolved(needsPlacement) | `awaiting-placement` | — |
| `resolving` | resolved(gameOver) | `game-over` | — |
| `resolving` | resolved(else) | `turn-start` | — |
| `awaiting-placement` | confirmed | `turn-start` | `isValidPlacement` 为 true |
| `game-over` | restart | `racking` | — |
| `game-over` | menu:to-menu | `menu` | — |
| 任意 | pause | 同状态 + paused 标志 | 暂停不改相位（`charging` 暂停时取消蓄力→`aiming`） |

**守卫实现**：`assertTransition(from, to)` 在 dev 抛错、prod 记 `transitionViolations++`。任何新转移必须先改本表再改代码。

### 7.2 单一写入口

`MatchState` 的下列字段**只允许在 `resolving` 的 `applyResolution()` 里写**：
`groups`、`shooter`、`winner`、`eightBallRespot` 的结果。

**冻结契约：`RESOLVING` 内部分两步，顺序不可交换**

```
1. assigned = assignGroups(snapshot, events)          // 定组
2. cont     = evaluateContinuation(snapshot, events, assigned, fouls)   // 延续
3. resolution = 其余判定（fouls 已在 1 之前算出；gameOver / placement / respot 位姿）
4. applyResolution(match, resolution)                 // 唯一写入口
```

- 顺序反了会算错：第 2 步的"己方球"概念依赖第 1 步的产物。
- 两步都是纯函数、都可重放；`evaluateContinuation` **禁止**内部再调 `assignGroups`（否则出现第二条定组路径，且顺序保证失效）。
- `fouls` 必须先于第 1 步算完——`assignGroups` 的"本杆存在犯规则不分配"依赖它。所以真实求值顺序是 `fouls → assignGroups → evaluateContinuation → gameOver`。
- 黑 8 归位与犯规后归位共用 `respotBall()`（见 §4），返回位姿不写入；写入仍只发生在第 4 步。

### 7.2.1 无倒计时（硬约束）

状态机中**不得存在任何 timer 驱动的强制转移**：没有出杆计时、没有超时判负、没有"回合倒计时条"。
`AI_THINKING` 的"思考感"由渲染层的思考动画表达（`art-bible §6`），**不得用 `setTimeout` 推进玩法相位**。
推论：`game/match.ts` 里不允许出现 `setTimeout` / `setInterval`。唯一的定时来源是 `app/loop.ts` 的 RAF 固定步累加器。
（局域网对战引入后，"断线超时判负"是**net 层**的连接存活判定，不是玩家的思考计时——两者不得共用一套计时器。）

实现手段：`MatchState` 的敏感字段以 `Readonly<>` 暴露给外部，只在 `game/shot.ts` 内通过一个 `applyResolution(state, resolution)` 函数写；`tests/fitness` 检查除 `shot.ts` 外无 `state.groups =` / `state.shooter =` / `state.winner =` 赋值。

### 7.3 命令队列

- 输入（DOM 事件）→ `InputCommand` 入队（`ui/input/*` 只做翻译）。
- AI → 直接产出 `ShotCommand`（不入队，因为它不涉及"用户意图"，但走同一条 `beginShot` 路径）。
- `MatchController.advanceFixed()` 在每次固定步开头消费队列（最多 32 条，防炸）；**同一固定步内多条命令按入队顺序应用**。
- **禁止**在 `ui` 层直接调 `match.beginShot()`——必须入队，否则状态机会与帧序脱钩。

### 7.4 AI 与人类同构

```
人类: pointer → (angle, power) + spin 控件 → ShotCommand
AI  : MatchState(public view) → candidates → evaluate → noise(rng) → ShotCommand
```

AI **只能**读公开信息（球位、球组、当前目标），不得读物理内部量（如 `restSteps`）或未来走向。噪声用注入的 `xorshift`（种子 = `matchSeed`），**不参与物理**；`ShotCommand` 一经产出即固定，物理端不再有任何随机。→ 满足"输赢不来自随机数"。

---

## 8. 渲染与布局

### 8.1 世界层 Canvas + HUD 用 DOM（结论）

| 内容 | 载体 | 理由 |
|---|---|---|
| 台呢/木框/袋口/灯光渐变 | Canvas 世界层（**静态位图缓存**） | 一次绘制，之后 `drawImage` 整块贴 |
| 球、瞄准线、虚球环、粉笔灰 | Canvas 世界层（每帧） | 需要与世界坐标同步 |
| 力度条、旋转圆盘、回合状态条、菜单、结算、提示 | DOM（绝对定位覆盖） | 键盘焦点环、44px 命中区、文本排版、可访问性都由浏览器免费解决；避免在 Canvas 里手写命中和文本布局 |

**边界**：Canvas 只负责"世界"，DOM 只负责"界面"。两者之间只有一条契约：`Layout.worldToScreen()` 与 `Layout.screenToWorld()`（同一实例，渲染与输入共用）。

### 8.2 Canvas 尺寸策略（明确结论）

```
cssW, cssH  = 布局容器尺寸（CSS px，由 layout 决定，非视口尺寸）
dpr         = min(window.devicePixelRatio || 1, 2)
canvas.style.width  = cssW + 'px' ; canvas.style.height = cssH + 'px'
canvas.width  = round(cssW * dpr) ; canvas.height = round(cssH * dpr)
```

- **不用 CSS 拉伸**（`style.width` 与 `width` 不同步会导致模糊）。
- **DPR 上限 2**：3× 设备上按 2 倍渲染，视觉差异不可辨，填充率省 55%（移动 GPU 关键）。
- `HTMLCanvasElement` 不做 `CSS transform: scale()`——那会让 1px 高光糊掉。
- context 参数：`{ alpha: false, desynchronized: true }`（不透明 + 低延迟，禁止每帧 `clearRect` 全屏，用 `drawImage` 覆盖静态层）。
- 静态层与球精灵按 DPR 缓存；`resize` 只在尺寸真变（> 1px 或 DPR 变）时重建，用 `requestAnimationFrame` 合并抖动。

### 8.3 基准等比缩放与朝向（数值与 `art-bible.md §8.4` 对齐）

两种布局模式，**只有虚拟空间与台面矩形不同，变换机制完全一致**：

| 模式 | 触发 | 虚拟空间 `VW×VH` | 可玩区（虚拟） | 可玩区原点 |
|---|---|---|---|---|
| `landscape` | `cssW/cssH ≥ 1.2` | 1280 × 720 | 880 × 440 | (200, 150) |
| `portrait` | `cssW/cssH < 1.2` | 576 × 1200 | **440 × 880（台面旋转 90°）** | (68, 152) |

```
s        = min(cssW / VW, cssH / VH)          // 等比缩放，居中遮幅
offset   = ((cssW - VW·s)/2, (cssH - VH·s)/2)
worldToScreen(p) = offset + (p 在虚拟空间的像素坐标) × s
```

- 表长 1.0 的归一化单位 → 虚拟空间像素：`× 880`（landscape）/ `× 880`（portrait 同样，因为可玩区长边仍是 880）。这是 **`REF_TABLE_PX = 880` 的唯一用途**。
- **竖屏必须是旋转台面，不是 letterbox**：390 宽手机若不旋转，木框 968 宽要缩到 390 → `s = 0.403` → 球径 8px，不可玩。旋转后 `s = 0.677` → 球径 13.5px。这与 `art-bible.md §8.4` 的独立验算一致（两边分别算出同一个结论）。
- **变换只存在于 `Layout` 一处**：`worldToScreen` / `screenToWorld` 互为逆运算，渲染与输入共用同一实例 → 竖屏旋转后玩家拖拽方向仍与屏幕上的球杆一致，不会"拖左打上"。这是旋转方案唯一的风险点，已用单测锁死（往返误差 < 0.5 CSS px）。
- **线宽补偿（必须实现）**：`s < 1` 时 1px 线会变亚像素。`pxToWorld(px) = max(px, 1/(s·dpr)) / (s · REF_TABLE_PX)`。所有描边宽度经此换算，禁止直接写 `lineWidth = px`。
- HUD 是 DOM 覆盖层，**不随 `s` 缩放**（`art-bible.md §7` 明确"HUD 层为 CSS px，不随世界层缩放"）。竖屏时通过一个 `orientation` class 重排（顶部状态 / 底部力度条）。

### 8.4 球的精灵缓存：**两层分离**（性能与正确性的关键）

朴素做法"把整颗球画成一张 sprite，每帧旋转"**会破坏美术规范**：滚动时高光和球号会跟着转，等于凭空多出一个移动光源——`art-bible.md §4.1` 明令禁止（"若任何元素的高光跑到右侧，等于多了一个光源，立刻显脏"）。

因此每颗球拆成两张按 `dpr` 预渲染的离屏位图：

| 层 | 内容 | 是否旋转 |
|---|---|---|
| `rotLayer` | 花色球的**条纹带**（`0.52d` 高）+ 台呢擦痕（如有） | ✅ 随 `rollAngle` 旋转 |
| `fixedLayer` | 径向渐变底色 + 主高光 + 副柔光 + 右下压暗弧 + **剪影光** + 球号内盘与号码 + **接触阴影** | ❌ 永远 0° |

实现要点：

- **`rotLayer` 在创建时用 `destination-in` 把圆外裁掉**，运行时不需要 `clip()`——直接 `translate → rotate → drawImage` 即可。省掉每帧 16 次 clip。
- **接触阴影烘焙进 `fixedLayer`**。`art-bible.md A3` 说它"烘焙进静态层不可行（球会移动）"是对的，但它**可以**烘焙进球的 sprite：阴影偏移 `(+2, +3.4)` 且椭圆底缘 `0.89r < r`，完全落在球内接范围内，只需给 sprite 留 1–2px 内边距。这样把"每帧 16 次 `createRadialGradient`"降为 0 次。
- 实色球（1–8）与母球没有条纹 → **只有 `fixedLayer`，1 次 `drawImage`**；花色球（9–15）2 次。典型每帧 ≈ 24 次 `drawImage`，在预算（≤60 draw call）内。
- 纹理尺寸 `(2r·s·dpr + 4px)`，1280 基准 ≈ 24×24 @2x；16 颗 × 2 层 ≈ **0.4MB**，无内存压力。（`art-bible.md §8.5` 估的 16MB 是按"每球 8 个角度"算的偏高值；即便走 8 角度方案实际也只有 ~2.4MB。因此**这条决策应基于正确性而非内存**。）
- **备选降级**：若实测 `translate/rotate` 开销异常（不该发生，16 次变换 < 0.1ms），可改为"每颗花色球预烘 8 个角度"，此时把 `rotLayer` 与 `fixedLayer` 合成一张——但**必须在合成时把高光与号码挖掉再另叠**，否则又回到光源乱跑。这条降级路线复杂度高于默认方案，**不推荐**。

### 8.5 图层顺序（自下而上）

1. **静态桌层**（缓存位图）：页面背景渐变 → 木框投影 → 木框三级明度 → 台呢径向渐变 + 噪点 pattern + 暗角 → 四边内投影 → 库边胶条 → 袋口（`destination-out` 挖洞后再画洞，否则像贴了黑圆片）→ 钻石刻度 → 开球线/脚点。**一次性烘焙，只在 resize 时重建。**
2. **击球痕迹缓冲**（`art-bible.md A20`）：1/4 分辨率离屏 alpha 缓冲，叠在静态层之上、球之下。
   ⚠ **衰减必须用 `globalCompositeOperation = 'destination-out'` + 一次 `fillRect`（alpha ≈ 0.002）实现，严禁 `getImageData` / `putImageData` 逐像素乘**——那会触发 GPU readback 停顿，是比 `shadowBlur` 更狠的帧率杀手。
3. **球**（`rotLayer` → `fixedLayer`；按 `y` 排序，正俯视下几乎无重叠，排序仅为保险）
4. **瞄准辅助**（瞄准线 → 幽灵球环 → 母球偏转短线 → 目标球高亮环；用 alpha 区分主次）
5. **特效**（巧克粉尘 8–12 粒 / 进袋闪光 6 粒 / 擦痕尘 3–5 粒；对象池上限 20，预分配不 `new`）
6. **状态高亮**（当前玩家球组描边、8 球徽章——徽章若走"DOM 跟随世界坐标"则归 §8.6）
7. （dev）debug 层：碰撞盒 / TOI / `restSteps` / 帧耗时

> **HUD 不在这个图层栈里**。HUD 是 DOM 覆盖层（见 §8.1 与 ADR-0001）。唯一例外是"必须跟随球的世界坐标"的元素（如 `art-bible.md A18` 球号徽章，含 8px 引线）：它们由 `ui/hud/badges.ts` 每帧读**只读**球位并写 `style.transform = translate3d(...)`，**只写 transform，不写 left/top**（避免触发布局），且不持有任何游戏状态。

### 8.6 渲染侧的"只读"契约

`render/**` 与 `ui/hud/**` 对 `MatchState` 只有读权限，且**只能读投影**：球位（含渲染插值）、球组归属、当前射手、瞄准参数、力度、`lastResolution` 的展示用字段。
**禁止**读 `world.vel` / `restSteps` / `shotEvents`（那是物理与规则的内部量）。这条由 fitness 测试约束。


---

### 8.7 HUD 是独立布局单元（不塞进 render 的世界绘制流程）

HUD 分两类，**都不参与世界变换**（`scale` 与朝向变换对它们无效），全部以 CSS px 定位：

| 类 | 实例 | 定位方式 | 备注 |
|---|---|---|---|
| **常驻条** | 底部状态条（回合归属 + 犯规提示）、力度条、旋转圆盘、设置/菜单按钮 | 相对视口的 `fixed`/`absolute` 分区 | 半透明 `rgba(16,20,26,0.82–0.86)`，背后球桌可见（锚点 5） |
| **浮层** | 主菜单薄面板、结算弹层、暂停面板、首次提示 | 居中 + 遮罩（遮罩不吃事件） | 首次提示必须 `pointer-events: none` |

- 布局由 `ui/hud-layout.ts` 统一计算并写入 CSS 变量（`--hud-bottom-h` 等），**组件不各自硬编码位置**——否则竖屏重排会变成 12 个文件各改一遍。
- 唯一跨界：`badges.ts`（球号徽章）需要世界坐标 → 通过 `Layout.worldToScreen()` 换算后写 `transform`。这是 HUD 与 render 之间的**唯一**联系，其余一律无关。
- 渲染流程（`render/**`）**不得**绘制任何 HUD 元素，也不得为 HUD 预留绘制区。台面矩形（`880×440 @ (200,150)`）本身就假定 HUD 在它之外。



---

## 9. 输入抽象

### 9.1 单一 Pointer 抽象（明确结论）

```ts
// ui/input/pointer.ts
canvas.addEventListener('pointerdown', onDown);   // setPointerCapture(e.pointerId)
canvas.addEventListener('pointermove', onMove);
canvas.addEventListener('pointerup', onUp);
canvas.addEventListener('pointercancel', onCancel);
canvas.style.touchAction = 'none';                // 关键：禁止浏览器接管手势
```

- **只用 Pointer Events**，不写 mouse/touch 双份逻辑（鼠标、手指、笔、触控板、Apple Pencil 同一条路径）。
- `setPointerCapture` → 实现 §6.2「拖出球桌边缘继续蓄力」，手指移出 canvas 后事件仍回到 canvas。
- `pointercancel`（来电、手势冲突）→ 视为 `cancel`：回到 `aiming`，不发射。
- `contextmenu` 与 `dblclick` 在 canvas 上 `preventDefault`（长按不要弹出菜单）。
- 坐标：`screen = (e.clientX - rect.left, e.clientY - rect.top)`（CSS px）→ `world = layout.screenToWorld(screen)`。
- 命中区：世界层交互区就是球桌本身（> 44px 恒成立）；HUD 全部 DOM，命中区由 CSS `min-height/min-width: 44px` 保证。
- 触摸的额外宽容：`pointerType === 'touch'` 时拖拽死区从 12 CSS px 提到 16 CSS px（防抖），并隐藏瞄准线的近端一小段（避免手指遮挡）——参数进 `game/config.ts`。

### 9.2 拖拽状态机（`ui/input/drag.ts`，纯逻辑，可单测）

```
idle ──press(world)──→ pressed(origin)
pressed ──move──→ dragging: delta = origin - current   // 方向取反（向后拖）
dragging ──move 且 |delta| > deadzone──→ charging (power = powerFromDrag(|delta|))
dragging/charging ──release──→ emit release；power=0 视为取消
any ──cancel/Esc──→ idle
```

`powerFromDrag`（`game/power.ts`，纯函数）：

```
deadzoneCss = pointerType==='touch' ? 16 : 12
maxDragCss  = clamp(0.25 * tableScreenLengthCss, 120, 320)
power       = clamp((|deltaCss| - deadzoneCss) / (maxDragCss - deadzoneCss), 0, 1)
if isBreakShot: power = max(power, 0.55)     // §10-4 力度下限
```

> 为什么是 0.25 × 台面屏幕长度而不是固定像素：保证 360px 宽手机与 2560px 显示器的**手感一致**（力度曲线与视觉距离成比例）。数值最终由 GDD 定稿。

### 9.3 键盘

`Esc`：`charging` → 取消；`aiming` → 暂停面板；暂停 → 继续。`R`：重开（需非 `shot-in-flight`，游戏中二次确认用 HUD 内联提示而非模态框）。空格长按蓄力为可选层（应有），架构预留同一 `InputCommand` 路径。

---

## 10. 移动端结论（汇总）

| 议题 | 结论 |
|---|---|
| Canvas 尺寸 | CSS 尺寸 = 布局尺寸；backing = CSS × min(DPR, 2)；不使用 CSS 拉伸 |
| 帧率 | 目标 60fps；30fps 设备允许物理"慢放"（累加器上限 4 步），不改变结果正确性 |
| 朝向 | 竖屏自动切 `portrait` 虚拟空间（576×1200，台面旋转 90°）；变换集中在 `Layout`，输入用其逆变换 |
| 球号可读性 | 1280 基准球号 10px → 360×640 下约 5.3px，**必须走 art-bible §5.4 的"辅助标记模式"**（徽章 + 引线），这是手机常态而非降级异常 |
| 命中区 | HUD 全 DOM，`≥44px`；球桌交互区天然达标 |
| 手势 | Pointer Events + `touch-action:none` + `setPointerCapture`（可拖出边界） |
| 性能开关 | DPR 上限 2、静态层与球精灵缓存、粒子上限、`desynchronized` context |
| 不支持 | PWA、横竖屏锁定 API、震动、DeviceOrientation（§6.4） |
| 待真机验证 | iOS Safari 的 `pointercancel` 触发频率、`desynchronized` 在 iOS 的收益（可能为 0，无副作用） |

---

## 11. 性能预算（16.6ms @ 60fps，桌面 1080p）

| 项 | 预算 | 手段 |
|---|---|---|
| 输入 → 命令队列 | 0.2ms | 事件驱动，不轮询 |
| 物理（2 × 固定步） | **≤ 4ms**（S9），典型 1.2ms | CCD + 球 AABB 宽相（16 球 → 120 对，静止球被剪枝） |
| 状态机 + 规则 | 0.3ms | 规则只在 `RESOLVING` 跑一次，O(事件数) |
| 世界渲染 | ≤ 6ms | 静态层 1 次 blit + 16 次 sprite blit + 少量路径 |
| 瞄准辅助计算 | 0.3ms | 一次射线 vs 15 球 + 边界（无迭代） |
| HUD DOM 更新 | ≤ 1ms | 字符串比对后才写；禁止每帧读 `offsetWidth`（防布局抖动） |
| AI 决策 | ≤ 6ms，**仅 TURN_START 一帧** | 候选数上限 200，早停；此时无球在动，掉帧不可见 |
| 余量 | ≥ 4ms | — |

**内存**：稳态常驻 ≤ 40MB。位图缓存 ≈ (静态桌层 + 17 球) × DPR² × 面积；1280×720@2x 静态层 ≈ 3.7MB，可接受。粒子池固定 64。

**埋点（dev flag）**：`frameMs`、`physicsMs`、`stepsPerFrame`、`dropCount`、`toiOverflow`、`safetyClampCount`、`restStepsMax`、`eventsPerShot`。S5（交接 ≤ 0.6s）用 `resolving`→首帧可操作的时间差埋点测量。

---

## 12. 确定性保障（S8）

| 手段 | 说明 |
|---|---|
| 无 RNG | `core`/`rules`/`physics` 内禁止 `Math.random`；AI 噪声用 `core/rng/xorshift`（种子来自 `matchSeed`，测试固定） |
| 无时钟 | 物理只吃 `dt = 1/120` 常量；禁止 `performance.now()`/`Date.now()` 进入 `core`/`rules` |
| 迭代顺序固定 | 球对按 `(idA, idB)` 升序；线段按数组下标；不依赖 `Object.keys`/`Set`/`Map` 迭代顺序 |
| 事件稳定排序 | `(t, 类别优先级, id 升序)`，禁止依赖生成顺序的隐式稳定 |
| 浮点一致性 | 只用 `+ - * /` 与 `Math.sqrt`（IEEE 精确）；**`Math.sin/cos/atan2` 只允许出现在瞄准/AI/渲染，不进入 `stepWorld`**（跨浏览器实现有差异，跨引擎确定性不在承诺范围内） |
| 摩擦夹零 | 速度减到零即置 0，杜绝反向振荡导致的累积漂移 |
| 重放断言 | `tests/determinism`：把 `{snapshot, command, configVersion}` 存为 `ShotRecord`，重放 100 次，逐球 `pos.x/pos.y` 用**位级比较**（`Object.is`，区分 `-0`）比较，差必须为 0（S8 验收） |
| 累加器无关性 | 属性测试：同一 `ShotCommand` 用"每帧 1 步 / 2 步 / 4 步"三种驱动跑完，最终球位逐位一致（证明渲染帧率不影响物理） |
| 版本护栏 | `configVersion` 写入 `ShotRecord`；物理常量变更后旧录像失效并显式报错，不静默错算 |

---

## 13. 测试接缝（必须是纯函数）

### 13.1 纯函数清单（实现前先写测试）

| # | 函数 | 签名要点 | 覆盖点 |
|---|---|---|---|
| 1 | `stepWorld` | `(world, dt, cfg) → StepResult` | 无穿透、无隧穿、摩擦停止、静止计数、事件顺序 |
| 2 | `simulateShot` | `(world, cfg) → {world, events, steps}` | 与累加器驱动等价（逐位） |
| 3 | `detectFouls` | `(snapshot, events) → FoulKind[]` | F1–F4 + 优先级 + 空杆归 F2 |
| 4 | `assignGroups` | `(snapshot, events) → GroupAssignment \| null` | A.3.1 全部 4 分支 + 同杆两色取时间序首颗 |
| 5 | `decideContinuation` / `nextShooter` | 纯 | A.3 两分支 + "进对手球不换组不连续" |
| 6 | `decideGameOver` | `(snapshot, events, fouls) → ...` | E0–E3 优先级，E0 必须压过 E2 |
| 7 | `resolveShot` | `(snapshot, events, ctx) → ShotResolution` | 组合正确性（数据驱动矩阵） |
| 8 | `isValidPlacement` | `(pos, balls, table) → boolean` | 出界/重叠/袋口内 |
| 9 | `makeSnapshot` | `(state, cfg) → ShotSnapshot` | `onEight` 判定、`ballsRemaining` |
| 10 | `powerFromDrag` | `(deltaCss, ctx) → number` | 死区、上限、开球 55% clamp |
| 11 | `computeAimAid` | `(cuePos, angle, balls, table) → {line, ghost, deflect}` | 首次接触点、虚球环位置、不预测目标球路线 |
| 12 | `computeLayout` | `(viewport) → Layout` | letterbox、portrait 旋转、`screenToWorld(worldToScreen(p)) ≈ p` |
| 13 | `canTransition` | `(from, event) → GamePhase \| null` | 转移表全表；`charging→aiming` 只有 cancel |
| 14 | `aiCandidates` / `aiChooseShot` | `(publicView, rng) → ShotCommand` | 同种子同输出；三档难度噪声幅度单调 |
| 15 | `rackPositions` | `() → Vec2[]` | 15 球无重叠（距离 ≥ 2r）、8 球在第 3 排中点、底角异色 |

### 13.2 规则测试矩阵（数据驱动，`tests/table-cases/`）

每条用例 = `{ snapshot, events[], expected: ShotResolution }`，来源为 `concept.md` 附录 A。**A.2 四条 × A.3 两分支 × A.3.1 四分支 × A.4 四条 ≥ 30 条用例**，与 S11「附录 A 每一条都有测试」一一对应。用例以 JSON 字面量写死，便于 QA 审阅。

### 13.3 物理不变量（属性测试）

1. 任意时刻：`∀ 球对 |dist| ≥ 2r - 1e-6`（无穿透）。
   > **实现期更正（M2 实测）**：原写 1e-9 不成立。密堆同时接触时，顺序冲量解会让已算好的 TOI 失效，需靠位置修正收敛，而链式挤压下位置修正是线性收敛的（8 趟后残差约 1e-7）。1e-6 台面长 = 880px 下 0.001px，比任何视觉阈值低 3 个数量级；真正的"漏解"量级是球直径（2.3e-2），两者相差 4 个数量级，判别力不受影响。
   > 同时更正：`overlapCorrections` **不是不变量**，而是诊断量（一次满力开球约 100 次）。该守住的是"残差极小 + 推移不注入能量"，不是"计数为 0"。
2. 任意时刻：球心 ∈ `[r,1-r]×[r,0.5-r]`（`safetyClampCount === 0`）。
3. `toiOverflow === 0`（含 100% 力度开球 × 100 次不同摆球）。
4. 100% 开球后 30 秒内必然全静止且 `steps ≤ 3600`（无永动）。
5. 空台（只有母球）以任意速度撞库：反弹后速度 ≤ 入射速度 × restitution + ε。

### 13.4 依赖方向测试（`tests/fitness/imports.test.ts`）

正则扫描 `src/**/*.ts` 的 import 语句实现（允许清单 + 禁止清单），并扫描禁用 API 字符串。构建前先跑，失败即视为架构违规。

---

## 14. 构建与部署

```jsonc
// package.json（要点）
{
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:watch": "vitest",
    "fitness": "vitest run tests/fitness",
    "size:check": "node scripts/check-bundle-size.mjs"
  },
  "dependencies": {},                                    // 硬性为空
  "devDependencies": { "vite": "…", "typescript": "…", "vitest": "…" }
}
```

```ts
// vite.config.ts（要点）
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',                   // GitHub Pages 子路径：'/repo-name/'
  build: { target: 'es2020', assetsInlineLimit: 0, cssCodeSplit: false,
           rollupOptions: { output: { manualChunks: undefined } } },  // 单 chunk，便于体积守门
})
```

- **零后端**：无 `fetch`、无 API、无环境变量运行时依赖。`localStorage` 只用于设置（应有层），失败即降级为内存。
- **GitHub Pages**：`.github/workflows/pages.yml` → `npm ci && npm run test && npm run build`，上传 `dist/`，`BASE_PATH=/${repo}/`。仓库名含大小写/空格时必须走 `BASE_PATH`，不得硬编码。
- **体积守门（S10）**：`scripts/check-bundle-size.mjs` 断言 gzip 后 `dist/**/*.js + *.css ≤ 300KB`（预计 40–70KB，余量充足）。
- **TS 严格档**：`strict`、`noUncheckedIndexedAccess`、`noImplicitOverride`、`exactOptionalPropertyTypes`、`noFallthroughCasesInSwitch`。`noUncheckedIndexedAccess` 会强制处理球数组下标，正是我们要的。
- **无 sourcemap 上线**（体积），`dev` 下开启。

---

## 15. 待定项（不阻塞实现，需上游补齐）

| # | 问题 | 归属 | 架构侧兜底 |
|---|---|---|---|
| Q1 | ~~球半径比是 1:44.5 还是直径 1:44.5~~ **已裁决**：取 `d : 台长 = 1:44`（`BALL_R = 1/88`），与 art-bible §8.1 冻结的 `880×440 / d20` 一致（见 §5.1） | design-strategist（仅需改 concept 该行标签） | `BALL_R` 一个常量 |
| Q2 | 摩擦减速度、restitution、袋口开口精确值、旋转系数 | GDD §物理 | `config.ts` 全部外置，改数值不改代码 |
| Q3 | 力度曲线、`maxDragCss` 系数、三档 AI 噪声幅度 | GDD §操作/§AI | `config.ts` |
| Q4 | ~~`ThemeTokens` 实际取值~~ **已到齐**（`art-bible.md §2.1` 已是可粘贴 TS 常量）。剩余小缺口：圆角/描边/字号 token 散在 §3.1、§3.2、§5.2 三张表，需整理为同一形态 | art-director | `render/theme-tokens.ts` 单点，禁止散落色值 |
| Q5 | 犯规文案（≤16 字）、状态条文案 | GDD / UX | `ui/hud/status.ts` 文案表 |
| Q6 | 简单 AI 是否与"三档 AI"合并为 MVP（§6.3 vs §6.1 冲突） | 用户 | AI 接口按档位参数化，先实现一档 |
| Q7 | 球号"显示阶梯"阈值（`full / simplified / badge`，见 art-bible §5.4） | 可自行推导：按 `s` 判定 | `render/text.ts` 一个纯函数 |
| Q8 | 力度曲线与 `art-bible §7.3` 的颜色阈值（40%/75%）及 55% 开球线的联动 | GDD（与 Q3 同一件事） | 曲线未定时先按线性实现 |

---

## 16. 与 `art-bible.md` 的对齐记录（其 v1.0 落盘后复核）

`art-bible.md`（908 行）在本架构 v1.0 落盘之后产出。逐条复核结果如下，**已据此修订 §4、§5、§8**。

### 16.1 独立收敛（两侧各自算出同一结论，可高置信度执行）

| 结论 | 架构侧依据 | art-bible 侧依据 |
|---|---|---|
| 竖屏**旋转台面**而非 letterbox | §8.3：390px 宽下球径 8px 不可玩 | §8.4：不旋转 `s=0.403`、球径 8px；旋转后 `s=0.677`、13.5px |
| `dpr` 上限取 2 | §8.2：3× 收益不可辨、填充率省 55% | §8.4："＞2 的收益视觉上不可见，但填充率翻倍" |
| 每帧 `shadowBlur` 必须为 0 | §8.4、控制清单第 7 条 | §8.5："Canvas 2D 最大的性能杀手" |
| 球 : 台长用**直径**比 | §5.1（57 / 2540 = 1 : 44.56） | §A.2.1 ①（"比率标签写错了，数值是对的"） |
| HUD 用 CSS px、不随世界层缩放 | §8.1、ADR-0001 | §7 开头："HUD 层为 CSS px（不随世界层缩放）" |

### 16.2 据此修改的架构（3 处）

1. **`BALL_R` 改为 `1/88`**（原 1/89，见 §5.1）。理由不是"哪个更接近 concept"，而是**单一真相源**：art-bible §8.1 已冻结 `880×440 / d20`，且袋口开口（`2.1d = 42` / `2.2d = 44`）、球号字号（`0.5d = 10`）、条纹高度（`0.52d`）全部由这颗球径推导。物理侧若取 1:44.5（`d = 19.78px`），袋口在物理与视觉上差 1.1%——等于又造出第二条真相源，正是本项目反复要避免的失败模式。
2. **`ThemeTokens` 改为直接 re-export art-bible §2.1 的常量名**（v1.0 曾自造一套 `feltBase / feltLight / …`）。色值命名权归 art-director，实现侧不得另立词汇表。**此条取代我此前给 art-director 的口头接口清单。**
3. **球的精灵改为两层分离**（`rotLayer` 只放条纹带，`fixedLayer` 放底色 + 高光 + 剪影光 + 号码 + 接触阴影）。v1.0 写的"整张 sprite 每帧旋转"会让高光与球号跟着转，等于凭空多一个移动光源，违反 art-bible §4.1。
   附带收益：接触阴影从"每帧 16 次 `createRadialGradient`"（art-bible A3 原方案）改为**烘焙进 `fixedLayer`**，降为 0 次。

### 16.3 art-bible 中需要实现侧解释的三处

| # | art-bible 原文 | 工程裁决 |
|---|---|---|
| 1 | §8.4 写 `ctx.setTransform(dpr,…) // HUD 层` | **HUD 不是 Canvas 层，是 DOM 覆盖层**（ADR-0001）。但 art-bible 通篇使用 CSS px、`hover`、焦点环、`pointer-events: none`（A22）——这些本就是 DOM 语义，说明意图与架构一致，只是"层"字沿用了 Canvas 的用法。**按 DOM 实现，尺寸单位不变。** |
| 2 | §8.2 A18 球号徽章"8px 引线连到球" | 徽章必须跟随球的世界坐标。作为 DOM 元素每帧写 `transform: translate3d()`，**只写 transform、不写 `left/top`**（避免布局抖动）。见 §8.5 末段。 |
| 3 | §8.5 "8 角度 × 32×32@2x ≈ 16MB" | 实测算高约 8 倍（16 球 × 8 角 × 16KB ≈ 2MB；两层方案 ≈ 0.4MB）。**不是技术门槛**。但注意：不要用"内存吃紧"当"不做条纹旋转"的理由——决策依据应是"高光必须不旋转"。 |

### 16.4 仍需上游补齐的 spec 缺口

- **力度曲线未定**（GDD Q3）。`art-bible §7.3` 已把颜色阈值定在 40% / 75%，并在 55% 画开球线；三条都与 `powerFromDrag` 的曲线形状耦合。曲线一改，阈值落点就对不上。**提醒 design-strategist：力度曲线、颜色阈值、55% clamp 三者必须同时定。**
- **球号显示阶梯**（`art-bible §5.4`：1280 基准 10px 标准 / 1024 简化 / 手机辅助标记）需要在渲染层加一小块判定逻辑：`render/text.ts` 按缩放后球径返回 `'full' | 'simplified' | 'badge'`。已并入 M5 的 DoD。
- 圆角/描边/字号 token 目前散在 art-bible 三张表里，需要一份与 §2.1 同等形态的可粘贴 TS 常量。当前按"实现者抄表进 `theme-tokens.ts`"处理，可接受但非最优。

---

*文档结束。实现者请以本文件 + ADR + `control-checklist.md` 三者为准；如与 GDD 冲突，以 GDD 的数值与 `concept.md` 附录 A 的判定为准，架构层面的冲突回来找我。*
