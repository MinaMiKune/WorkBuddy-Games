# ADR-0003：规则层与表现层解耦——规则只消费事件流，单一写入口，可重放

- **状态**：Accepted（待用户审批）
- **日期**：Phase 3
- **决策者**：engineering-lead
- **相关**：`architecture.md` §1、§3.3、§7、§13；`concept.md` 附录 A 全部、§10-13、A.5

---

## 背景

美式 8 球的判定有大量"先后顺序敏感"的歧义点，而本项目已经用确定性规则消解了它们（`concept.md` §10-13、A.3.1、A.4 的 E0–E3 优先级）。要实现这些规则，天然有两种写法：

- **A. 轮询式**：每帧检查"有没有球进袋""8 球是不是没了""母球速度是否为零"，进袋就立刻改状态。
- **B. 事件式**：物理层产出带时间戳的事件流，规则层一次性消费，产出结论数据。

轮询式在台球里会立刻崩塌：

1. **无法区分"先碰球后进袋"与"先进袋后碰球"**（F3 依赖时序）。
2. **无法确定"同杆两色入袋取时间序第一颗"**（A.3.1 的核心歧义消解）。
3. **无法实现"击球瞬间快照"**（A.1）：状态一旦在飞行中被改写，"这一杆开始时台面是什么样"就丢了。
4. **无法重放**：帧率一变，判定结果就变。

此外，`concept.md` A.5 已经把三条要求写成冻结契约：状态机承载玩法、`RESOLVING` 是唯一写入点、规则层不得依赖帧率/时间戳/随机数。

## 决策

**规则层是无状态纯函数模块，输入 `ShotSnapshot + PhysicsEvent[]`，输出 `ShotResolution` 数据；唯一写入发生在 `RESOLVING` 状态。**

### 1. 三段式边界

```
CHARGING ──release──► [1] 快照冻结：snapshot = makeSnapshot(match, cfg)
                        │  之后整杆只读 snapshot，永不读 match 最新值
                        ▼
SHOT_IN_FLIGHT ─────► [2] 物理只产出事件流 events[]（带 t）
                        │  物理不知道"球组""回合""谁在打"，只知道球和线段
                        ▼
RESOLVING ──────────► [3] resolution = resolveShot(snapshot, events, ctx)
                        │  纯函数：不读 match，不写 match，不看时钟
                        ▼
                      [4] applyResolution(match, resolution)   ← 唯一写入口
                        │  写 groups / shooter / winner / 8 球归位 / 待放置
                        ▼
TURN_START | AWAITING_PLACEMENT | GAME_OVER
```

四段的类型边界：

- `[1]` `makeSnapshot: (MatchState, RuleConfig) → ShotSnapshot`（纯）
- `[2]` `stepWorld: (WorldState, dt, PhysicsConfig) → StepResult`（纯，`PhysicsEvent[]`）
- `[3]` `resolveShot: (ShotSnapshot, readonly PhysicsEvent[], RuleContext) → ShotResolution`（纯）
- `[4]` `applyResolution: (MatchState, ShotResolution, RuleConfig) → void`（唯一允许写敏感字段处）

### 2. 事件流是唯一通道

物理 → 规则之间**只有**事件流。规则层**禁止**读 `world.balls[i].pos`、`pocketed` 标志、`restSteps`。

理由：一旦规则能看到球的位置，就会有人写出"如果球心在袋口附近就算进袋"这种代码，与物理的入袋判定形成两套真理源。事件流是原子事实，位置是推导量——规则只能用事实。

规则需要的三类查询全部由 `rules/events-query.ts` 提供（纯函数）：

```ts
firstCueContact(events): { ball: BallId; t: number } | null      // F2
pocketedInOrder(events): BallId[]                                // A.3.1 时间序
hasRailOrPocketAfter(events, t0): boolean                        // F3
```

### 2.5 定组与延续：两步，顺序不可交换（冻结契约）

`RESOLVING` 内部必须分两步，且顺序固定：

```
fouls  = detectFouls(snapshot, events)                       // 先算犯规（下一步要用）
assigned = assignGroups(snapshot, events)                    // ① 定组
cont     = evaluateContinuation(snapshot, events, assigned, fouls)   // ② 延续
```

为什么必须显式分成两个函数、且 `evaluateContinuation` 必须**接收** `assigned`：

- 延续判定的输入是"**己方球**"这一概念，而"己方球"在开放台面上**尚不存在**——它由第 ① 步产生。顺序反了，第 ② 步只能拿到 `'open'`，于是"这一杆进了球该不该继续"永远判成 handover。
- `assignGroups` 本身也依赖犯规（有犯规则不分配），所以它不能排在 `detectFouls` 之前。真实求值顺序是 `fouls → assignGroups → evaluateContinuation → gameOver`。
- `evaluateContinuation` **禁止**内部再调 `assignGroups`。否则同一个问题有两个实现，且"顺序保证"退化成注释——这是本项目最典型的失败模式（两处真理源）。
- 两步都是纯函数、输入只有 `snapshot + events`（+ 上一步的数据），因此都在重放范围内。

`assignGroups` 的短路条件（与 `concept.md` A.3.1 逐条对应）：

| 条件 | 结果 |
|---|---|
| `snapshot.isBreakShot === true` | `null`（**开球杆永不分配球组**，§10-12） |
| 本杆存在任一犯规 | `null` |
| 本杆无任何非 8 号目标球落袋 | `null` |
| 否则 | 取 `BallPocketed` **时间序第一颗**非 8 号球的球组；同杆两色 → 取该颗，不取"数量多的一组" |

### 2.6 球归位：`respotBall()` 是共用纯函数

E0（开球杆进 8 球 → 8 球归位）与未来任何"目标球归位"场景**共用同一个函数**：

```
respotBall(ball, world, table) → Vec2      // 脚点；被占则沿 +x 向底库顺延至最近空位
```

- 返回**位姿**而不写入。写入仍只发生在 `applyResolution()`（§5 的单一写入口）。
- 必须与 `isValidPlacement()` **共用同一套重叠判定**，否则会出现"归位到非法位置"——这是很容易漏的一对函数。
- 顺延搜索必须有上界（沿 +x 到库边仍无空位时怎么办？→ 回落到脚点并记 `respotFallback++`；这是不可能的台面状态，作为断言而非策略）。

### 3. 事件排序契约（冻结）

```
events.sort((x, y) =>
  x.t !== y.t ? x.t - y.t
  : KIND_ORDER[x.kind] !== KIND_ORDER[y.kind] ? KIND_ORDER[x.kind] - KIND_ORDER[y.kind]
  : xId - yId)                          // KIND_ORDER: ball-ball < ball-rail < ball-pocketed
```

排序发生在物理层（`core/physics/events.ts`），规则层收到的数组一定已排序。规则层**不得**再排序（否则两处实现不一致）。

`t` 是**模拟时间**（`stepIndex * dt + toi`），单位秒，从本杆释放时刻起算。它不是 `performance.now()` 的时间戳——这一点必须在类型注释里写明，防止有人把输入事件时间戳塞进来。

### 4. 规则输出是数据，不是副作用

`ShotResolution` 是**只读数据对象**（见 `architecture.md` §4）。它不调用任何 setter，不触发任何状态转换。`game/match.ts` 在 `RESOLVING` 里消费它。

这个设计让规则变成一个**可以喂任意事件的纯函数**，从而可以：

- 用 JSON 字面量写 30+ 条规则用例（`tests/table-cases/`），每条 = `{snapshot, events, expected}`，QA 直接审阅，不需要跑物理。
- 把真实对局的 `{snapshot, events}` 导出成录像，回归时逐条比对判定结果。

### 5. 单一写入口的强制手段

- `MatchState` 的 `groups` / `shooter` / `winner` 在对外接口上是 `readonly`；只有 `applyResolution()` 内部通过一个双重断言写入。
- `applyResolution()` 只在 `resolving` 分支被调用；`assertPhase(state, 'resolving')` 在 dev 抛错。
- `tests/fitness/imports.test.ts` 扫描源码，除 `game/shot.ts` 外不允许出现 `state.groups =` / `state.shooter =` / `state.winner =`。

### 6. 可重放

`ShotRecord`（可 JSON 序列化）：

```ts
interface ShotRecord {
  readonly configVersion: string
  readonly snapshot: ShotSnapshot
  readonly command: ShotCommand          // angle / power / spin
  readonly worldBefore: readonly { id: BallId; x: number; y: number }[]
  readonly events: readonly PhysicsEvent[]
  readonly worldAfter: readonly { id: BallId; x: number; y: number }[]
  readonly resolution: ShotResolution
}
```

重放 = 用 `worldBefore + command` 重建世界 → `simulateShot` → 断言 `events`、`worldAfter`、`resolution` 全部位级一致。这同时覆盖了"物理确定性"与"规则确定性"（S8 与 S11）。

## 备选方案与放弃理由

| 备选 | 为什么放弃 |
|---|---|
| **物理与规则合体（物理回调里直接改状态）** | 三个致命问题：① 违反 A.5「`RESOLVING` 是唯一写入口」；② 事件顺序依赖回调调用顺序这一隐式契约；③ 无法重放（状态在飞行中已被改写，快照语义丢失）。 |
| **规则层每帧轮询球位** | 见"背景"四条。无法消解 A.3.1 的时间序歧义与 F3 的"接触之后"语义。 |
| **把整个 `MatchState` 做成不可变（Redux 式 reducer）** | 每杆都要深拷贝 16 个球的状态（含 `MutableVec2`），在 120Hz 物理下分配压力大；且物理世界本来就是"逐步演化的可变对象"，强行不可变会让 `stepWorld` 变成"每步重建 16 个对象"，产生 GC 抖动并威胁 60fps。**取舍：规则纯、状态可变、写入口唯一。** 可测试性由"规则纯函数 + applyResolution 单一写入口 + fitness test"三者共同保证，而不是靠不可变。 |
| **事件流改成"规则订阅物理事件"（发布/订阅）** | 订阅顺序成为隐式状态，破坏可重放；且 16 球的扇出订阅在架构上属于过度设计。规则只需要"一杆结束时看全部事件"，不需要实时流。 |
| **在规则层用正则/字符串匹配事件（简单粗暴地扫事件）** | 不可读、不可测、易错。用命名查询函数表达"首个母球接触""接触后是否碰库"，把语义写进函数名。 |
| **让 AI 也走规则层（AI 复用 `resolveShot` 做前向模拟）** | 会形成"AI 每候选杆都跑一次完整物理"的 200×1000 步爆炸。AI 用解析近似（几何求交 + 概率模型），不做前向全模拟。见 ADR-0005。 |

## 后果

**正面**

- 规则层 100% 可单测：不需要物理、不需要 DOM、不需要浏览器。`vitest` 在 node 环境跑，全量规则测试预计 < 200ms。
- 附录 A 的每一条判定都有唯一实现位置（`fouls.ts` F1–F4、`groups.ts` A.3.1、`game-over.ts` E0–E3），可逐条对照审阅（S11）。
- 歧义（§10-13 三条）由数据结构本身消解：时间序来自事件排序，快照语义来自冻结的 `ShotSnapshot`。
- 可重放性同时服务于调试（复现 bug 只需一个 `ShotRecord` JSON）与回归（录像用例集）。

**负面 / 代价（必须接受）**

- **事件流必须足够表达规则所需的一切**。目前规则需要的全部信息（首个接触、落袋顺序、接触后是否碰库/进袋）都在三类事件里。若未来规则需要新事实（例如"母球是否碰到库边两次"），必须扩事件类型而**不是**让规则去读世界状态——这条纪律要写进 code review 清单。
- 规则层无法"预测"未来（它只看到已发生的事件）。这对本作没问题（判定全部是回顾性的），但意味着未来若要做"击球前合法性预判提示"（如"这一杆会犯规"），必须另写一个纯预测函数，而不是复用 `resolveShot`。
- 四段式比"回调里直接改状态"多一层数据搬运，`ShotResolution` 对象每杆分配一次（可忽略）。
- 快照纪律靠人遵守：`makeSnapshot` 之后任何读取 `match.groups` 的代码都是 bug。已用类型（`ShotSnapshot` 里冗余存了 `groupOfShooter`/`onEight`/`ballsRemaining`）在物理上消除这种诱惑。

## 验证方式

- `tests/unit/rules/*`：附录 A 逐条用例（≥30 条数据驱动）。
- `tests/determinism/replay.test.ts`：10 份 `ShotRecord` × 100 次重放，`events`/`worldAfter`/`resolution` 位级一致。
- `tests/fitness/imports.test.ts`：`rules/**` 不 import 上层、不含禁用 API；敏感字段赋值只出现在 `game/shot.ts`。
- 人工评审：`fouls.ts` 与 `game-over.ts` 各不超过 120 行，且每行判定都能对应到附录 A 的表行（评审时逐条打勾）。
