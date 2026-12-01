# ADR-0005：单一 GameState + 输入命令队列，AI 与人类同构

- **状态**：Accepted（待用户审批）
- **日期**：Phase 3
- **决策者**：engineering-lead
- **相关**：`architecture.md` §7；`concept.md` 附录 A.5、§4.2、§6.1（简单 AI）、§6.3（三档 AI）

---

## 背景

冻结契约（`concept.md` A.5）要求：

```
BOOT → MENU → RACKING → TURN_START → AIMING → CHARGING → SHOT_IN_FLIGHT → RESOLVING
     → {TURN_START | AWAITING_PLACEMENT | GAME_OVER}
```

并规定：
- `CHARGING → SHOT_IN_FLIGHT` 单向不可逆；
- `RESOLVING` 是唯一允许写球组/回合/胜负的状态；
- `AWAITING_PLACEMENT` 不可跳过；
- **`AI_THINKING` 与人类共用同一输出接口（只输出角度 + 力度 + 旋转）**；
- 规则层不得依赖渲染帧率与输入时间戳。

同时本作有三种输入来源：鼠标、触控、AI。若各写一条路径，会出现三份"击球前校验"（母球是否静止、是否轮到自己、力度是否合法）——这是玩法 bug 的标准温床。

## 决策

**一个 `MatchState`、一个命令队列、一个 `beginShot()`。所有输入（人类/AI/键盘）都翻译成同构命令，经同一扇门进入状态机。**

### 1. 单一 GameState

`MatchState`（定义见 `architecture.md` §4）是**唯一**的玩法真理源。它不分裂成 `PhysicsState` / `RuleState` / `UiState` 三份：

- 物理世界 `WorldState` 是 `MatchState.balls` 的**工作副本**（同一组 `BallState` 对象，`MatchState` 持有的是权威值；`SHOT_IN_FLIGHT` 期间由物理更新，其余时间由规则/放置更新）。
- 渲染层**不持有**状态，只持有 `Layout` 与精灵缓存；每帧从 `MatchState` 读投影。
- HUD 层**不持有**状态，只持有 DOM 节点引用 + 上次写入的字符串（用于 diff）。

### 2. 命令队列

```ts
type InputCommand =
  | { type: 'pointer-move'; screen: Vec2 }
  | { type: 'press';        screen: Vec2 }
  | { type: 'release';      screen: Vec2 }
  | { type: 'cancel' }
  | { type: 'spin';         spin: SpinState }
  | { type: 'confirm-placement' }
  | { type: 'menu';         action: MenuAction }
  | { type: 'restart' } | { type: 'pause' }
```

规则：

1. `ui/input/*` **只做翻译**（DOM 事件 → `InputCommand`），调用 `match.enqueue(cmd)`，**不得**调用任何 `match.*` 的行为方法。
2. `MatchController.advanceFixed(dt)` 在每个固定步开头消费队列（单步最多 32 条，防止后台标签页堆积后一次吐出）。
3. 同一固定步内多条命令按入队顺序应用。命令队列**不跨状态残留**：状态转移时清空队列（除 `spin` 这类无状态命令可保留）。
4. **没有"直接调用"的旁路**。`ui` 想重开，就 enqueue `{type:'restart'}`。

为什么必须是队列而不是直接调用：DOM 事件在微任务里到达，物理/状态在固定步里推进。直接调用会让"命令何时生效"取决于浏览器事件时机（且可能在一个固定步内穿插多条），导致同一段操作在不同帧率下产生不同结果。队列把时间语义收敛到"固定步边界"。

### 3. AI 与人类同构

```ts
interface ShotCommand { readonly angle: number; readonly power: number; readonly spin: SpinState }
```

- 人类的 `angle/power` 来自拖拽（`game/power.ts` + `game/aim.ts`），`spin` 来自旋转圆盘。
- AI 的 `angle/power/spin` 来自 `game/ai/controller.ts`。
- 两者都调用**同一个** `match.beginShot(shotCommand)`，**同一套**前置校验（`phase === 'aiming'`、`shooter === 'ai'`、母球未入袋、力度 > 0、开球 55% clamp）。

`AI_THINKING` 不引入新状态：它是 `TURN_START` 的一个**并行子状态**（`turn-start` 内一个 `aiPending: boolean` 标志）。这样任何新状态都不需要重画状态机图，也就不会有人偷偷加一条 AI 专用转移。

AI 决策是**同步一次性**的（在 `TURN_START` 那一帧调用 `aiChooseShot()`，预算 ≤ 6ms）。此时球全部静止、没有动画在跑，一次 6ms 的卡顿不可见。**不使用**分帧计算或 Worker：分帧会让 AI 的决策依赖帧数，Worker 会让确定性变复杂。

### 4. AI 的输入隔离

AI **只能**读 `AiPublicView`（从 `MatchState` 投影出来的只读视图）：

```ts
interface AiPublicView {
  readonly shooter: PlayerId
  readonly groupOfShooter: Group
  readonly onEight: boolean
  readonly isBreakShot: boolean
  readonly balls: readonly { id: BallId; x: number; y: number; pocketed: boolean }[]
  readonly difficulty: 'easy' | 'normal' | 'hard'
}
```

不得读 `restSteps`、`events`、`snapshot`、`world.vel`。原因：一旦 AI 能读物理内部量，就会有人写出"看速度判断球是否会进"的非几何决策，AI 的行为将不可解释，也会掩盖物理 bug。

### 5. AI 的随机性边界

- 噪声 RNG = `xorshift128`，种子 = `matchSeed`（对局开始时确定，可复现）。
- **RNG 只在 `noise.ts` 里被调用一次或数次，用来扰动 `angle/power`**；产出 `ShotCommand` 之后，物理端不接受任何随机输入。
- 难度差异**只体现在噪声幅度**（`easy > normal > hard`），候选生成与打分逻辑三档相同（concept §6.3 的要求：共用同一套候选生成）。
- 因此"AI 打偏了"在画面上是可见的角度偏差（玩家可归因），而不是"球莫名其妙没进"（支柱二）。

## 备选方案与放弃理由

| 备选 | 为什么放弃 |
|---|---|
| **UI 直接调用 `match.beginShot()`** | 命令生效时刻绑在 DOM 事件时机上，帧率相关；且"击球前校验"会被复制到 UI 层，形成两套规则。队列把时机收敛到固定步边界，校验只在一处。 |
| **AI 走独立分支（`if (isAi) aiTurn()`）** | 三年后这条分支会长出自己的一套校验与自己的状态转移，最终与人类路径行为不一致（AI 能打出玩家打不出的杆、或反之）。冻结契约明确禁止。 |
| **AI 用前向物理模拟选杆** | 200 候选 × 每候选模拟到全静止（~1000 步 × 16 球）≈ 3.2M 步/回合，单帧 6ms 预算差三个数量级。改用解析近似（几何求交算进球可行性 + 简单走位余量）。 |
| **AI 在 Worker 里算** | 确定性被破坏（决策受 Worker 调度影响），且 6ms 同步预算足够。 |
| **多状态机（物理机/规则机/AI 机各一个）** | 三个状态机之间的"相位一致性"会成为新的 bug 来源（例如规则进 `RESOLVING` 而物理还没静止）。单一 `MatchState` + 显式转移表让不一致无处藏身。 |
| **不可变状态 + reducer（Redux）** | 见 ADR-0003 的同一理由：120Hz 下不可变的分配压力威胁 60fps。用"单一写入口 + fitness test"达到同等可测试性。 |
| **`AI_THINKING` 作为独立顶层状态** | 会让状态机图从 9 个状态涨到 10 个，并诱导出"AI 专用转移"。并行子状态（`turn-start` + `aiPending`）在语义上更准确：AI 思考不是玩家可见的阶段。 |
| **把旋转也做成命令入队（每次拖动都入队）** | 旋转控件拖动频率高，入队会在单步内堆积。**旋转是唯一允许直接写 `match.aim.spin` 的输入**（它是无副作用的 UI 参数，不参与相位判定）。这是一处有意的例外，写进清单。 |

## 后果

**正面**

- "人类能打出的杆"与"AI 能打出的杆"在代码路径上不可区分 → AI 不会钻规则空子，也不会被规则漏判。
- 击球前校验只有一处，修改（例如开球 55% clamp 规则调整）只需改一处。
- 命令队列让操作在低帧率下依然可预测：一帧内 3 次 pointermove 会按序应用，最终角度与高帧率下相同。
- `AiPublicView` 从结构上禁止 AI 作弊。

**负面 / 代价（必须接受）**

- 命令入队带来的**一固定步延迟**（≤ 8.3ms）。对台球完全无感；但意味着"松手"与"物理启动"之间理论上隔一步，需在 `CHARGING → SHOT_IN_FLIGHT` 的实现里保证快照在入队时就取（而不是消费时取），否则会出现"快照与发射不同步"的隐患。**已明确：快照在 `release` 命令被消费的那一刻取，取完立即转移，中间不插入任何其他命令处理。**
- 队列需要容量上限与状态转移时清空策略，多了一层需要测试的机制。
- 旋转作为例外直接写入，破坏"所有输入都入队"的纯粹性。用 fitness 规则限定：只允许 `match.aim.spin` 被直接写，且必须过 `game/power.ts` 的范围 clamp。

## 验证方式

- `tests/unit/game/transitions.test.ts`：转移表全表覆盖，含所有非法转移被拒绝（`canTransition` 返回 null）。
- `tests/unit/game/command-queue.test.ts`：一步内 3 条命令按序生效；状态转移清空队列；31/33 条溢出的行为。
- `tests/unit/game/ai-isomorphic.test.ts`：用同一个 `ShotCommand` 分别以"人类身份"和"AI 身份"驱动，产出完全一致的物理结果（证明同构）。
- `tests/unit/game/ai-determinism.test.ts`：同 `matchSeed` 的 AI 决策 100 次输出 `ShotCommand` 完全相同；`easy` 档的噪声方差 > `hard` 档。
- `tests/fitness/imports.test.ts`：UI 层不出现 `match.beginShot(`/`match.applyResolution(`；`state.groups =` 等敏感赋值只在 `game/shot.ts`。
