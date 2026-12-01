# 03 · 规则引擎（Rules Engine）

> 阶段：Phase 2 / P2-DESIGN-01
> 上游：`design/concept.md` §6.1 规则、§10 取舍清单、附录 A（判定速查）
> 下游：04（消费状态变更指令）、05（消费文案键）
>
> **本系统不做的事**：不做物理积分、不控制 UI 动画时长、不决定 AI 打哪杆。
> **本文件是全部规则判定的唯一真源。concept.md 附录 A 与本文冲突时以本文为准，冲突项登记在 99 §2。**

---

## 1. 目的与体验目标

**目的**：吃「击球快照 + 有序事件流」，输出一组**唯一确定**的状态变更。没有"裁判裁量"，没有"视情况"。

| 体验要求（concept 支柱三） | 硬指标 |
|---|---|
| 犯规必给人话解释 | 每次犯规产出 1 条 ≤ 16 字的中文原因，与结果**同时**出现 |
| 玩家一次就能记住规则 | 犯规只有 4 类；后果只有 1 种（换手 + 对手自由球） |
| 输赢不来自随机 | 全部判定只依赖快照与事件流；判定过程零随机数 |
| 结果可预期 | 合法性以**击球瞬间快照**为准，不以落袋瞬间的台面状态为准 |

---

## 2. 机制与判定条件

### 2.1 击球快照（在 `FIRE` 的同一帧采集，之后只读）

```ts
snapshot = {
  shooter:        0 | 1,
  groupOfShooter: 'SOLIDS' | 'STRIPES' | 'OPEN',
  onEight:        boolean,   // = groupOfShooter !== 'OPEN' && 该组台面剩余球数 === 0
  isBreakShot:    boolean,   // = 本局的第一杆
  cueBallPos:     {x,y},
}
```

**采集时机**：与 `FIRE` 同一帧，**在物理开始之前**。之后整杆判定只读这份快照。

> 这条规则消灭了一整类歧义：同一杆里"先打进最后一颗己方球、再打进黑 8"——因为快照里 `onEight === false`，所以黑 8 不合法。不需要判断两颗球谁先落袋。

### 2.2 犯规判定：**三类独立计算，优先级只决定文案**

> ⚠️ **与 concept 附录 A.2 的差异（已在 99 §2 D-2 登记）**：concept 写的是"按优先级顺序判定，命中即止"，但同一张表的 F4 又要求"本杆已犯 F1/F2/F3"，即需要知道全部三类。**裁决：三类全部独立计算，优先级仅用于选择显示给玩家的那一条文案。**

```ts
fouls = new Set<FoulCode>();

// ── F1 母球落袋
if (events.some(e => e.type === 'BallPocketed' && e.ball === 0))
    fouls.add('F1-01');

// ── F2 首触球
firstHit = 事件流中第一条 (e.type === 'BallBallCollision' && (e.a === 0 || e.b === 0))
if (firstHit === undefined) {
    fouls.add('F2-01');                                // 空杆
} else {
    obj = (firstHit.a === 0) ? firstHit.b : firstHit.a;
    legal =
      snapshot.groupOfShooter === 'OPEN'  ? obj !== 8
    : snapshot.onEight === true           ? obj === 8
    :                                       groupOf(obj) === snapshot.groupOfShooter;
    // 编号由「首触球是不是黑 8」决定，不是由「自己是否在打黑 8」决定
    if (!legal) fouls.add(obj === 8 ? 'F2-03' : 'F2-02');
}

// ── F3 碰库/进球（仅在"母球确实碰到了目标球"时才判定）
if (firstHit !== undefined) {
    satisfied = events.some(e =>
        e.t > firstHit.t && (e.type === 'BallRailContact' || e.type === 'BallPocketed'));
    if (!satisfied) fouls.add('F3-01');
}

hasFoul = fouls.size > 0;
```

**文案优先级**（只影响显示哪一条，不影响判定）：`F2-01 > F2-03 > F2-02 > F1-01 > F3-01`

> 为什么 F1 排在 F2 之后：当玩家既打错球又母球落袋时，"你打错了球"比"母球掉了"更有教学价值——前者是他下一杆能立刻改正的，后者往往只是前者的后果。

### 2.3 定组判定（仅在快照 `groupOfShooter === 'OPEN'` 时执行）

```ts
function assignGroups(snapshot, events): GroupAssignment | null {
    if (snapshot.isBreakShot) return null;                  // 开球杆永不分配球组
    if (hasFoul) return null;                               // 犯规杆不分配
    pocketed = events.filter(e => e.type === 'BallPocketed'
                                  && e.ball !== 0 && e.ball !== 8)
                       .sort((x, y) => x.t - y.t);          // 按时间序（同 t 按 ball id 升序）
    if (pocketed.length === 0) return null;
    g = groupOf(pocketed[0].ball);                          // 第一颗决定
    return { [snapshot.shooter]: g, [1 - snapshot.shooter]: other(g) };
}
```

- 同杆打进一实一花：取**落袋时间最早**的那颗（`t` 相同则取 `ball id` 小的）。不取"数量多的"，不取"更靠近袋口的"。
- 开球杆即使进了球也不定组（开球后台面始终 `OPEN`），但开球者**可以**继续击球（见 §2.5）。

### 2.3.9 袋口常量的唯一来源（实现约束）

`BallPocketed` 的判定完全不归本系统，由 01 §2.4 完成；本系统只**消费事件**。但两处校验（自由球放置 §2.7、黑 8 归位 §2.6）需要"是否落在袋口内"这个判断，因此必须引用**同一组常量**：

```
CORNER_CAPTURE_R = 21 / 880 = 0.02386364      // 01 §2.4
SIDE_CAPTURE_R   = 22 / 880 = 0.02500000
CORNER_CAPTURE_C = 角点 (0,0)/(1,0)/(0,.5)/(1,.5)
SIDE_CAPTURE_C   = (0.5, -0.025) / (0.5, 0.525)
```

**禁止**在 03 里另写一份半径或另推一次圆心——一律从 `core/table/constants.ts` 导出。否则"放置校验用的圆"与"入袋判定的圆"会分叉，产生"放在这里合法但一放下就进袋"的鬼故事。

### 2.4 回合延续判定（必须排在定组之后）

```ts
// 先应用 §2.3 的定组结果，再执行本函数
function evaluateContinuation(snapshot, events, newGroup): boolean {
    if (hasFoul) return false;                              // 犯规一律换手

    g = newGroup[snapshot.shooter] ?? snapshot.groupOfShooter;
    if (g === 'OPEN') {
        // 极端情况：OPEN 且未定组（本杆无合法落袋），不可能有延续
        return false;
    }
    return events.some(e => e.type === 'BallPocketed'
                            && e.ball !== 0
                            && groupOf(e.ball) === g);      // 进了至少一颗自己的球
}
```

> **顺序错误的后果**：若先算延续再算定组，`g` 仍是 `'OPEN'`，函数恒返回 `false`，玩家永远拿不到连击，一整局节奏崩塌。这是本系统最容易写错的地方。

### 2.5 胜负判定（按优先级执行，命中即止）

```ts
function evaluateOutcome(snapshot, events): Outcome {
    eightPocketed = events.some(e => e.type === 'BallPocketed' && e.ball === 8);
    if (!eightPocketed) return TURN_CONTINUES_OR_HANDOFF;     // 由 §2.4 决定

    // E0：开球杆进 8 —— 不判胜负，黑 8 归位
    if (snapshot.isBreakShot) return { kind: 'RESPOT_EIGHT' };

    // E1：合法打进黑 8
    if (snapshot.onEight && !hasFoul) return { kind: 'WIN', winner: snapshot.shooter };

    // E2：非法打进黑 8
    return { kind: 'LOSE', winner: 1 - snapshot.shooter };
}
```

| 优先级 | 条件 | 结果 |
|---|---|---|
| **E0** | 黑 8 落袋 且 `isBreakShot === true` | 黑 8 归位，**不判胜负**；回合按 §2.4 正常处理 |
| **E1** | 黑 8 落袋 且 `onEight === true` 且 `!hasFoul` | 击球者胜 |
| **E2** | 黑 8 落袋 且（`onEight === false` 或 `hasFoul`） | 击球者负 |

**E2 覆盖的三种具体情形**（都要有单测）：
1. 还没清完自己组的球，黑 8 落袋 → 负
2. 已在打黑 8，但母球同杆落袋（F1）→ 负
3. 已在打黑 8，但先碰了非黑 8 的球（`F2-02`）→ 负

> **不要写 `F3-01` 这一条**：黑 8 落袋本身就产生 `BallPocketed` 事件，`F3-01`（碰球后无库边无落袋）在逻辑上恒不成立。v2.2 已删。

### 2.6 黑 8 归位流程（E0 专用）

```
候选点按顺序：
  1. 脚点 (0.75, 0.25)
  2. 从 x = 0.75 起，每次 +d（d = 球的直径），直到 x + r > 1 − r
  3. 若仍无空位，从 x = 0.75 起，每次 −d，直到 x − r < r
"空位" = 该点与其他任何 ON_TABLE 球的球心距 ≥ 2r
找到第一个空位即落位；全部占满（理论上不可能，台面最多 16 球）则取步骤 3 的最后一个候选点并记录 'RESPOT_OVERFLOW'
```

### 2.7 自由球放置合法性（`AWAITING_PLACEMENT` 的验收条件）

```ts
function isValidCuePlacement(p, balls, isSetupBreak): boolean {
    // 1. 在可放置矩形内（库边内缩 r）
    if (p.x < r || p.x > 1 - r || p.y < r || p.y > 0.5 - r) return false;

    // 2. 不落在任何袋口的捕获圆内（否则一放下就进袋）
    for (pk of POCKETS) if (dist(p, pk.P) < pk.R) return false;

    // 2b. 也不放在袋口**唇边**：球心到袋口弦（chordA–chordB 线段）的距离 < r 即非法。
    //     捕获圆与弦相切、整体在台外，所以"球心贴在弦上"并不在捕获圆内，
    //     但那等于把球直接放在袋口开口上。物理模拟几乎不会自己停在那里，
    //     而放置是唯一能凭空造出这个状态的入口，必须在这里挡住。
    for (pk of POCKETS) if (distToSegment(p, pk.chordA, pk.chordB) < r + 1e-9) return false;

    // 3. 不与任何 ON_TABLE 球重叠
    for (b of balls) if (b.status === 'ON_TABLE' && b.id !== 0 && dist(p, b.p) < 2*r) return false;

    // 4. 开球初始摆球：必须在厨房（x ≤ 0.25）；自由球无此限制
    if (isSetupBreak && p.x > 0.25) return false;

    return true;
}
```

- **自由球全台可放**（用户已拍板，concept §10-3）。唯一的区域限制是**开球初始摆球**必须 `x ≤ 0.25`。
- 校验是**连续实时**的（拖动过程中每帧重算），非法位置以红色 + 禁止确认表达，不给"放下后才发现"的挫败。

### 2.8 明确**不**判定的犯规（含理由）

| WPA 犯规 | 本作 | 理由 |
|---|---|---|
| 推杆（push shot） | 不存在 | 输入模型 = 一次瞬时冲量，物理上无法持续接触 |
| 连击（double hit） | 不存在 | 同上 |
| 双碰（double kiss 违规判定） | 不存在 | 同上 |
| 触球（touching ball） | 不存在 | 无"球员身体"，只有鼠标指针 |
| 球出台 | 不存在 | 01 物理硬约束，球永不离开台面（01 §5 P3/P4 兜底） |
| 开球未达四球碰库 | 不存在 | 用户拍板；由开球力度下限 55% 在输入端消灭（02 §2.3） |
| 慢打 / 超时 | 不存在 | 同屏热座，无计时器（concept §10-8） |
| 呼袋错误 | 不存在 | 无呼袋（concept §10-2） |

> 这张表的作用是**防止实现者"好心补全"**。任何在此表内的规则被实现，都算引入 bug。

### 2.9 开球的合法性与约束

| 项 | 规则 |
|---|---|
| 母球起点 | 必须 `x ≤ 0.25` 且满足 §2.7 的 1–3 条 |
| 力度 | `≥ 55%`（02 在输入层钳制，03 只接收结果，不重复校验） |
| 四球碰库 | **不判定** |
| 黑 8 落袋 | E0 归位，不判胜负 |
| 其他犯规 | F1/F2/F3 **照常生效**（开球杆不豁免任何一类） |
| 定组 | 不做（§2.3） |
| 延续 | 若进了 ≥ 1 颗非 8 号目标球且无犯规 → 继续击球；否则换手 |

### 2.10 编号表（QA 直接引用）

所有判定都有稳定编号，**编号一经分配不得复用或改号**（QA 用例、文案表、缺陷单都引用它）。

| 编号 | 类型 | 名称 | 后果 |
|---|---|---|---|
| `F1-01` | 犯规 | 母球落袋 | 换手 + 对手自由球 |
| `F2-01` | 犯规 | 空杆（母球未碰到任何目标球） | 换手 + 自由球 |
| `F2-02` | 犯规 | 先碰对方球组的球 | 换手 + 自由球 |
| `F2-03` | 犯规 | 未到打黑 8 时先碰黑 8 | 换手 + 自由球 |
| `F3-01` | 犯规 | 碰球后无球碰库且无球落袋 | 换手 + 自由球 |
| `F4-01` | 终局 | 未清完己方组时黑 8 落袋（`onEight === false`） | 击球者**负** |
| `F4-02` | 终局 | 已在打黑 8 但本杆犯规，且黑 8 落袋 | 击球者**负** |
| `E0-01` | 特殊 | 开球杆黑 8 落袋 | 黑 8 归位，不判胜负 |
| `E1-01` | 终局 | 合法打进黑 8 | 击球者**胜** |

> `F4-01` / `F4-02` / `E0-01` / `E1-01` 是**互斥且完备**的四选一，由 §2.11 的判定树保证。

#### 2.10.1 三条钉死的语义（QA 与音频按此双向校验）

**① F2 家族的编号映射（不可改号）**

| 编号 | 变体 | 语义 | 判定条件 |
|---|---|---|---|
| `F2-01` | `MISS` | 空杆：母球未碰到任何目标球 | 事件流中不存在母球参与的 `BallBallCollision` |
| `F2-02` | `WRONG_GROUP` | 先碰对方球组的球 | 首触球 ≠ 8，且属于对手球组（**仅表已定组时可能发生**） |
| `F2-03` | `WRONG_EIGHT` | 未到打黑 8 时先碰黑 8 | 首触球为 8 号，且当前不允许打黑 8（**含 OPEN 台面首碰黑 8**） |

> **钉死**：`F2-01 = MISS`、`F2-02 = WRONG_GROUP`、`F2-03 = WRONG_EIGHT`。这三个编号的顺序**不是按严重性排的**，是历史分配顺序，不得重排（QA 用例与音频键都引用它）。

**② `E0-01` 不是犯规，不进入犯规族**

```
E0-01 属于「特殊事件（special）」，不属于「犯规（foul）」。
- 不加入 fouls 集合
- 不参与 §2.2 的犯规文案优先级排序
- 不触发「换手 + 对手自由球」这条犯规后果
- 它的后果是：黑 8 归位 + 回合按 §2.4 正常处理
```

> **为什么必须写死**：编号形如 `E0-01` 带 `-01` 后缀，容易让人以为是"第 0 类犯规的第 1 个变体"。它不是。开球撞进黑 8 是**纯意外**，玩家没有做错任何事，给一个犯规提示会造成"我明明什么都没做错却被罚"的困惑。音频侧尤其容易误判——**不要为 `E0-01` 使用犯规音色**，用中性提示音。

**③ `F4-01` / `F4-02` 是终局，不是"可继续的犯规"**

它们终止对局，同样**不参与**犯规文案优先级，也不产生自由球。

### 2.11 附录 A 三条裁决的可实现条件式（v1.1 自检新增）

> 本节把 `concept.md` v1.1 的三处修正落成**可直接翻译成代码**的条件式。这些条件式的**优先级与短路方向是本节的规范内容**，实现不得重排。

#### 2.11.1 E0：开球杆黑 8 落袋（最高优先级）

```
// 在任何胜负判定之前求值
if (events.some(e => e.type === 'BallPocketed' && e.ball === 8)
    && snapshot.isBreakShot === true) {
      outcome = 'RESPOT_EIGHT'           // E0-01
      respotBall(8)                       // §2.6，脚点被占则沿 +x 顺延
      // 回合归属照常走 §2.2 / §2.4，与黑 8 无关
      return
}
```

**E0 必须短路掉 E1 与 E2**（`if/else` 顺序即优先级）。反例：开球杆同时母球落袋（F1-01）与黑 8 落袋——若先判 E2，会得出"首杆即负"，与支柱二（输赢不来自随机）冲突。

#### 2.11.2 F4：黑 8 非法落袋的两个分支

```
if (eightPocketed && snapshot.isBreakShot === false) {
    if (snapshot.onEight === false)                → F4-01（负）
    else if (hasFoul)                              → F4-02（负）
    else                                           → E1-01（胜）
}
```

**关键**：`snapshot` 里的 `onEight` 是**击球瞬间**的值。因此"同杆打进最后一颗己方球 + 黑 8"必然走 `F4-01`（快照时 `onEight === false`），不需要判断两颗球谁先落袋。

#### 2.11.3 A.3.1：定组判定（四分支）与执行顺序

```
function assignGroups(snapshot, events, hasFoul): [Group,Group] | null {
    if (snapshot.isBreakShot)                       return null   // 分支1：开球杆永不分配
    if (hasFoul)                                    return null   // 分支2：犯规杆不分配
    const pocketed = events
        .filter(e => e.type === 'BallPocketed' && e.ball !== 0 && e.ball !== 8)
        .sort((x,y) => x.t !== y.t ? x.t - y.t : x.ball - y.ball)  // t 升序，同 t 按球号升序
    if (pocketed.length === 0)                      return null   // 分支3：无合法落袋
    const g = groupOf(pocketed[0].ball)                            // 分支4：时间序首颗决定
    return [ g, other(g) ]   // 下标 = 玩家号；击球者拿 g
}
```

**执行顺序是本节的规范内容，不可调换**：

```
RESOLVING 内部：
  1. evaluateFirstContact()      → F2-01/F2-02/F2-03
  2. evaluateRailOrPocket()      → F3-01
  3. evaluateCuePocketed()       → F1-01
  4. assignGroups(snapshot, events, hasFoul)     ← 必须先于 5
  5. evaluateContinuation(snapshot, events, 新球组)  ← 依赖 4 的输出
  6. evaluateOutcome(snapshot, events, hasFoul)  ← E0 → F4/E1
  7. grantBallInHand()（若 hasFoul）
```

**开球杆短路**：第 4 步内部以 `snapshot.isBreakShot` 提前返回；第 5 步在 `isBreakShot` 时用"是否进了 ≥1 颗非 8 号球"直接判定延续，不走球组逻辑。

**为什么 4 必须早于 5**：第 5 步的核心表达式是「本杆有没有合法打进**己方球**」。`己方球` 这个概念在第 4 步之前不存在（台面 `OPEN`）。顺序反了，`evaluateContinuation` 恒返回 `false`，玩家永远拿不到连击——而这个 bug 的表现是"手感不对"，不是崩溃，极难定位。

#### 2.11.4 本轮新增的单测编号（QA 按编号落地）

| 单测编号 | 覆盖 | 断言 |
|---|---|---|
| `R-24` | `E0-01` 归位 | 开球杆黑 8 落袋 → `outcome === 'RESPOT_EIGHT'`；黑 8 最终位置在脚点或沿 +x 的第一个空位 |
| `R-25` | `E0` 压过 `F1-01` | 开球杆黑 8 落袋 + 母球落袋 → `outcome === 'RESPOT_EIGHT'` **且** `ballInHand === true`；**不得**出现 `LOSE` |
| `R-26` | `E0` 压过 `F4-01` | 开球杆黑 8 落袋（`onEight === false`）→ **不得**判负 |
| `R-27` | `F4-01` | 非开球杆、`onEight === false`、黑 8 落袋、无犯规 → 击球者负 |
| `R-28` | `F4-02` | 非开球杆、`onEight === true`、黑 8 落袋、有 `F1-01` → 击球者负 |
| `R-29` | `E1-01` | 非开球杆、`onEight === true`、黑 8 落袋、无犯规 → 击球者胜 |
| `R-30` | A.3.1 分支1 | 开球杆进 2 颗不同组球 → `groupAssignment === null` |
| `R-31` | A.3.1 分支2 | **OPEN 台面**母球落袋（`F1-01`）且进 1 颗球 → `groupAssignment === null`。<br>**注**：原用例用 `F2-02` 不可达 —— `F2-02` 要求表已定组，而 `assignGroups` 只在 OPEN 时运行，两者互斥（v2.2 已换） |
| `R-32` | A.3.1 分支4 顺序 | OPEN 台面同杆进一颗实色（t=0.42）与一颗花色（t=0.38）→ 定为**花色** |
| `R-33` | A.3.1 分支4 平局 | 两颗球 `t` 完全相同（伪造）→ 取 `ball id` 较小者的组；结果确定、可复现 |
| `R-34` | 执行顺序 | 打桩 `evaluateContinuation`，断言其被调用时的入参 `groupOfShooter !== 'OPEN'`（即定组已先行） |
| `R-35` | 顺序反转保护 | 故意把 4/5 调换的实现应被 `R-34` 捕获（回归护栏） |

---

## 3. 数据与状态

```ts
type Group = 'SOLIDS' | 'STRIPES';

type GameState = {
  balls: BallState[];                  // 由 01 提供，本系统只读
  group: [Group | null, Group | null]; // 每人球组，null = 未定
  turn: 0 | 1;
  isBreakShot: boolean;
  winner: 0 | 1 | null;
  pendingBallInHand: boolean;
  shotIndex: number;                   // 本局第几杆，从 0 起
};

type FoulCode =
  | 'F1-01'
  | 'F2-01'
  | 'F2-02'
  | 'F2-03'
  | 'F3-01';

type ShotVerdict = {
  fouls: FoulCode[];                   // 可多个，已按文案优先级排序
  groupAssignment: [Group, Group] | null;
  continueTurn: boolean;
  nextTurn: 0 | 1;
  ballInHand: boolean;                 // true → 04 进入 AWAITING_PLACEMENT
  outcome: 'NONE' | 'WIN' | 'LOSE' | 'RESPOT_EIGHT';
  outcomeCode: 'E1-01' | 'F4-01' | 'F4-02' | 'E0-01' | null;   // §2.10 编号，供 05 选文案
  winner: 0 | 1 | null;
  notes: string[];                     // 'E0_RESPOT' / 'RESPOT_OVERFLOW' / 'GROUP_ASSIGNED'
};

// helper
function groupOf(ballId: number): Group | null {
  if (ballId >= 1 && ballId <= 7)  return 'SOLIDS';
  if (ballId >= 9 && ballId <= 15) return 'STRIPES';
  return null;   // 0 = 母球，8 = 黑 8，都不属于任何球组
}
```

**状态写入的唯一入口**：`resolveShot(snapshot, events, gameState) → { verdict, newGameState }`。

- 除本函数外，任何模块**不得**修改 `group` / `turn` / `winner` / `pendingBallInHand`。
- `balls` 不在此修改（物理已经改完了）。

---

## 4. 界面与反馈

本系统只产出**文案键**；面向玩家的**文本**由 05 §4.2 唯一定义（本文件不复写文案，避免两处漂移）。

### 4.1 文案键与触发条件

**键名 = §2.10 的编号**（如 `F2-01`）。QA、05 的文案表、缺陷单全部引用同一编号，**不得另起别名**。

| 键（= 编号） | 触发 |
|---|---|
| `F2-01` | 空杆（事件流中无母球参与的球-球碰撞） |
| `F2-02` | 首触球属于对方球组 |
| `F2-03` | `onEight === false` 时首触黑 8 |
| `F1-01` | 母球落袋 |
| `F3-01` | 首触之后无球碰库且无球落袋 |
| `F4-01` | 未清完己方组时黑 8 落袋 |
| `F4-02` | 已在打黑 8 但本杆犯规，且黑 8 落袋 |
| `E1-01` | 合法打进黑 8 |
| `E0-01` | 开球杆黑 8 落袋（归位） |
| `GROUP_SOLIDS` / `GROUP_STRIPES` | 定组成功 |
| `BIH_GRANTED` | 犯规后授予自由球 |
| `PLACE_INVALID` | 放置位置非法（由 04 在拖动中产出） |

**同帧多条键的显示优先级**（由 04 交给 05 的 `messageQueue` 执行）：`F2-01 > F2-03 > F2-02 > F1-01 > F3-01`。

### 4.2 反馈规则

| 规则 | 说明 |
|---|---|
| 犯规文案**必须**在 `RESOLVING` 开始时确定，不得等物理动画结束 | 见 04 §2.6 的时序预算 |
| 同类犯规不叠加显示 | 只显示优先级最高的一条（`fouls[0]`） |
| 定组文案显示 2.5 秒后自动淡出，不阻塞输入 | 支柱三：不打断节奏 |
| 胜负文案常驻直到玩家点击 | 唯一允许阻塞的提示 |

---

## 5. 边界与异常

| # | 场景 | 处理 |
|---|---|---|
| R1 | 事件流为空（击球但无任何事件） | `F2-01`，正常换手 + 自由球；不崩、不重试 |
| R2 | 快照 `onEight === true` 但台面仍有该组球（数据不一致） | 开发期断言失败；生产期以 `onEight` 为准并写 `RULE_STATE_MISMATCH` |
| R3 | 同杆打进黑 8 与最后一颗己方球 | 快照 `onEight === false` → E2 → 负（不需要判断先后） |
| R4 | 开球杆同时母球落袋 + 黑 8 落袋 | 先按 §2.2 得 `F1`，再按 §2.5 得 `E0`（E0 优先于 E1/E2）→ 黑 8 归位 + 对手自由球 |
| R5 | 开球杆把黑 8 打进但一颗别的球都没进 | E0 归位；§2.4 返回 false → 换手。**不判负** |
| R6 | 一杆同时进 3 颗对方球 + 1 颗自己球，无犯规 | 不犯规；对方球永久离台；自己球算数 → 继续击球 |
| R7 | 一杆同时进两颗不同组，且快照为 OPEN，无犯规 | 定组给**时间最早**的那颗所属组 |
| R8 | 自由球放置点与黑 8 重叠 | 非法（§2.7 第 3 条，黑 8 也是 `ON_TABLE` 球） |
| R9 | 台面只剩母球和黑 8，一方 `onEight` | 正常打黑 8；E1/E2 判定 |
| R10 | 双方 `onEight` 同时为 true（各自组都清空） | 不可能：两组共 14 颗，清完即 14 颗离台，且黑 8 未进——允许，先合法打进黑 8 者胜 |
| R11 | `RESPOT_OVERFLOW`（归位点全满） | 取最后一个候选点；写日志；不阻塞对局 |

---

## 6. 与其他系统的接口

### 6.1 上游

| 来源 | 数据 |
|---|---|
| 04 | `snapshot`（在 `FIRE` 前由 03 自己采集，04 只提供 `isBreakShot` 与 `turn`） |
| 01 | `ShotResult.events`（契约 3）、`finalBalls` |

### 6.2 下游

```ts
function resolveShot(
  snapshot: ShotSnapshot,
  events: ShotEvent[],
  state: GameState
): { verdict: ShotVerdict; nextState: GameState };
```

`verdict` 被 04 消费为状态机迁移指令：

| 字段 | 04 的动作 |
|---|---|
| `outcome === 'RESPOT_EIGHT'` | 调用 01 把黑 8 归位 → 继续 `TURN_START` |
| `outcome === 'WIN' \| 'LOSE'` | → `GAME_OVER` |
| `ballInHand === true` | → `AWAITING_PLACEMENT`（**必须先于** `TURN_START`） |
| `continueTurn === true` | → `TURN_START`（`turn` 不变） |
| 其他 | → `TURN_START`（`turn = nextTurn`） |

### 6.3 接口红线

- 03 **不得**读取 01 的内部状态（球速、摩擦相位），只能读 `events` 与 `finalBalls`。
- 03 **不得**调用 `Math.random()`。开球摆球的随机源在 04，03 只接收已生成的球号分配。
- 03 **不得**知道渲染帧率或输入时间戳。

---

## 7. 调参表

本系统几乎没有可调数值（规则本身就是数值）。真正可调的是**宽松度**，且只有一个旋钮：

| 参数 | 默认 | 合理范围 | 影响 |
|---|---|---|---|
| 自由球是否限制在厨房 | `false`（全台） | `true` / `false` | `true` 时开球犯规的惩罚变轻、更接近 WPA；`false` 时惩罚更重、交互更统一（用户已拍板 `false`，此开关仅作为平衡回落用） |
| F3 碰库判定是否启用 | `true` | `true` / `false` | 关闭后"轻碰一下"变得安全，僵持增加；开启迫使每一杆都有实质推进 |
| 黑 8 归位搜索步长 | `d` | `d`–`2d` | 更大则更快找到空位；更小则更贴近脚点 |
| 定组文案展示时长 | `2500 ms` | `1500`–`4000` | 更短可能错过；更长会挡视线 |

> **注意**：本系统**没有**"犯规严重程度分级"。所有犯规后果相同（换手 + 自由球）。任何提议加权罚则的方案都属于范围外。

---

## 8. 验收标准（可测）

全部用**伪造事件流**测试，不依赖物理。

| # | 标准 | 测法 |
|---|---|---|
| R-1 | 空杆 → `fouls = ['F2-01']`，换手 + `ballInHand` | 空事件流 |
| R-2 | OPEN 台面首触黑 8 → `F2-03` | 伪造 `BallBallCollision(0, 8)` |
| R-3 | 已定组实色，首触花色 → `F2-02` | 伪造 |
| R-4 | `onEight` 时首触非 8 → `F2-03` | 伪造 |
| R-5 | 首触正确但之后无库边无落袋 → `F3-01` | 伪造单条碰撞事件 |
| R-6 | 母球落袋但首触正确且碰库 → `fouls = ['F1-01']` 且**不**同时报 F3 | 伪造 |
| R-7 | 同一杆同时有 F1 与 F2 → `fouls` 含两者，`fouls[0] === 'F2_*'`（文案优先级） | 伪造 |
| R-8 | OPEN 无犯规进第一颗球 → 定组正确、双方取反、`continueTurn === true` | 伪造 |
| R-9 | 开球杆进球 → `groupAssignment === null` 且 `continueTurn === true` | 伪造，`isBreakShot = true` |
| R-10 | 开球杆进黑 8 → `outcome === 'RESPOT_EIGHT'`，且**不**是 WIN/LOSE | 伪造 |
| R-11 | 开球杆进黑 8 + 母球落袋 → `RESPOT_EIGHT` + `ballInHand === true` | 伪造 |
| R-12 | `onEight` 且合法进黑 8 → `WIN` | 伪造 |
| R-13 | `onEight` 且进黑 8 但母球也落袋 → `LOSE` | 伪造 |
| R-14 | 未 `onEight` 进黑 8 → `LOSE` | 伪造 |
| R-15 | 同杆进最后一颗己方球 + 黑 8 → `LOSE`（快照 `onEight === false`） | 伪造 |
| R-16 | 进对方球但无犯规 → 换手，`ballInHand === false` | 伪造 |
| R-17 | 自由球放置校验：把母球放在 `(0.0113, 0.0113)`（角袋捕获圆内）→ 非法 | 单测 |
| R-18 | 自由球放置校验：放在另一颗球球心距 `1.9r` 处 → 非法；`2.1r` 处 → 合法 | 单测，边界 |
| R-19 | 开球摆球：`x = 0.3` → 非法；`x = 0.25` → 合法 | 单测，含等号 |
| R-20 | 黑 8 归位：脚点被占 → 落在 `0.75 + n·d` 的第一个空位 | 单测 |
| R-21 | 任何输入下 `resolveShot` 不抛异常、不返回 `undefined`（1 万条随机伪造事件流模糊测试） | 模糊测试 |
| R-22 | 源码 `grep -c "Math.random" === 0` | 静态检查 |
| R-23 | 本文件 §2.8 表格中的每一项，在代码中都不存在对应实现 | 人工走查 + 代码评审清单 |

---

*上游：`concept.md` §6.1 / §10 / 附录 A ｜ 下游：04（`verdict` → 状态机迁移）、05（§4.1 文案表）*
