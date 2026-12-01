# 04 · 回合流转与 AI（Turn Flow & AI Opponent）

> 阶段：Phase 2 / P2-DESIGN-01
> 上游：`design/concept.md` §2 支柱三、§4.2 心流、§6.1 模式、§6.3 AI 三档
> 下游：05（按状态渲染）、03（AI 复用同一 `resolveShot`）
>
> **本系统不做的事**：不实现物理、不判规则细节（只调用 03）、不拥有球的位置真值。
> **本文件是状态迁移时序与 AI 三档参数的唯一真源。**

---

## 1. 目的与体验目标

**目的**：保证"谁的回合、现在能不能动、下一屏是什么"永远有唯一答案，且这个答案在 0.6 秒内传到玩家手上。

| 体验要求 | 硬指标 |
|---|---|
| 一口气一局（支柱三） | 全静止 → 可操作 ≤ **600 ms**（P95） |
| 不打断节奏 | 对局中不存在任何需要玩家点击确认的模态框 |
| 错误可归因 | 状态机非法迁移一律被拒绝并记日志，不静默吞掉 |
| AI 像个人（支柱三 / SDT 关联） | AI 有可读的失误；三档的差异必须让玩家**不被告知也能感觉到** |

---

## 2. 机制与判定条件

### 2.1 状态全图

```
                    ┌────────┐
                    │  BOOT  │
                    └───┬────┘
                        ▼
                    ┌────────┐  ◀──────────────┐
                    │  MENU  │                 │
                    └───┬────┘                 │
              (开始/重开)│                      │(回主菜单)
                        ▼                      │
                    ┌─────────┐                │
                    │ RACKING │  摆球 + 球号分配 │
                    └────┬────┘                │
                         ▼                     │
              ┌──────────────────────┐         │
        ┌────▶│     TURN_START       │◀────┐   │
        │     └───┬──────────┬───────┘     │   │
        │         │          │             │   │
        │  (ballInHand)  (turn == AI)      │   │
        │         ▼          ▼             │   │
        │  ┌──────────────┐ ┌────────────┐ │   │
        │  │AWAITING_     │ │AI_THINKING │ │   │
        │  │PLACEMENT     │ └─────┬──────┘ │   │
        │  └──────┬───────┘       │        │   │
        │         │(确认合法位置)  │(产出ShotInput)
        │         └───────┬───────┘        │   │
        │                 ▼                │   │
        │           ┌──────────┐           │   │
        │     ┌────▶│  AIMING  │           │   │
        │     │     └────┬─────┘           │   │
        │     │(取消)    │(pointerdown)    │   │
        │     └──────────┤                 │   │
        │                ▼                 │   │
        │           ┌──────────┐           │   │
        │           │ CHARGING │           │   │
        │           └────┬─────┘           │   │
        │                │(pointerup, power≥MIN)
        │                ▼                 │   │
        │        ┌────────────────┐        │   │
        │        │ SHOT_IN_FLIGHT │        │   │
        │        └───────┬────────┘        │   │
        │                │(全静止)          │   │
        │                ▼                 │   │
        │        ┌────────────────┐        │   │
        │        │   RESOLVING    │  ← 唯一写玩法状态的状态
        │        └───┬───┬────┬───┘        │   │
        │            │   │    │            │   │
        │   (继续/换手)│   │(自由球)  (胜负)  │   │
        │            │   │    │            │   │
        │            ▼   │    ▼            ▼   │
        └────────────┘   │ ┌──────────────┐ │   │
                          │ │AWAITING_     │ │   │
                          │ │PLACEMENT     │ │   │
                          │ └──────┬───────┘ │   │
                          │        └─────────┘   │
                          │                      │
                          └──────────────────────┘
                                     │(胜负)
                                     ▼
                              ┌─────────────┐
                              │  GAME_OVER  │
                              └─────────────┘

PAUSED = AIMING / CHARGING / AWAITING_PLACEMENT 上的叠加态（不改变主状态机）
```

### 2.2 迁移表（完整，无遗漏）

| # | From | 触发 | 守卫条件 | To | 副作用 |
|---|---|---|---|---|---|
| T01 | BOOT | 资源就绪 | — | MENU | 生成球桌几何（01） |
| T02 | MENU | 点击「双人」 | — | RACKING | `mode = 'HOTSEAT'` |
| T03 | MENU | 点击「对战 AI · 档位X」 | — | RACKING | `mode = 'AI'`，`aiLevel = X` |
| T04 | RACKING | 摆球完成 | 球堆无重叠（01 §5 P1） | TURN_START | 抽取球号、母球置于 `(0.25, 0.25)`、`isBreakShot = true`、`turn = 0` |
| T05 | TURN_START | 立即求值 | `pendingBallInHand === true` | AWAITING_PLACEMENT | 清 `pendingBallInHand` |
| T06 | TURN_START | 立即求值 | `pendingBallInHand === false` **且** `turn === 1` **且** `mode === 'AI'` | AI_THINKING | 记 `aiThinkStart` |
| T07 | TURN_START | 立即求值 | 其他（人类回合） | AIMING | 输入在 `t = 480 ms` 后启用 |
| T08 | AWAITING_PLACEMENT | 玩家确认合法位置 | `isValidCuePlacement() === true`（03 §2.7） | AIMING | 母球落位 |
| T09 | AI_THINKING | 决策完成 | 用时 ≤ 该档预算 | CHARGING | 产出 `ShotInput` |
| T10 | AIMING | 玩家 `pointerdown` | 输入已启用（`t ≥ 480 ms`） | CHARGING | 02 进入蓄力 |
| T11 | CHARGING | `pointerup` 且 `power ≥ P_MIN_FIRE` | — | SHOT_IN_FLIGHT | 03 采集快照 → 01 `simulateShot` |
| T12 | CHARGING | `pointerup` 且 `power < P_MIN_FIRE` | — | AIMING | 02 取消 |
| T13 | CHARGING | `Esc` / `pointercancel` | — | AIMING | 02 取消 |
| T14 | SHOT_IN_FLIGHT | 01 返回 `ShotResult` | `aborted === false` | RESOLVING | 记 `resolveStart = now` |
| T15 | SHOT_IN_FLIGHT | 01 返回 `ShotResult` | `aborted === true` | RESOLVING | 同上 + 写 `PHYS_*` 诊断到 notes |
| T16 | RESOLVING | `t ≥ 180 ms` | `outcome === 'WIN' \| 'LOSE'` | GAME_OVER | 写 `winner` |
| T17 | RESOLVING | `t ≥ 180 ms` | `outcome === 'RESPOT_EIGHT'` | TURN_START | 01 归位黑 8（03 §2.6）后求值 |
| T18 | RESOLVING | `t ≥ 180 ms` | `ballInHand === true` | AWAITING_PLACEMENT | `turn = nextTurn` |
| T19 | RESOLVING | `t ≥ 180 ms` | 其他 | TURN_START | `turn = verdict.continueTurn ? turn : nextTurn` |
| T20 | GAME_OVER | 点击「再来一局」 | — | RACKING | 重置全部状态，`isBreakShot = true` |
| T21 | GAME_OVER | 点击「回主菜单」 | — | MENU | — |
| T22 | `AIMING` / `CHARGING` / `AWAITING_PLACEMENT` / `AI_THINKING` | 暂停键 / `Esc` | 见 §2.7.1 | PAUSED | 记 `pausedFrom = 原状态`；取消当前输入；**联机时**广播 `PAUSE_ACK` |
| T23 | PAUSED | 点击「继续」 | 联机时：双方均已继续（或单人暂停） | `pausedFrom` | 清 `pausedFrom`；**局内计时从暂停点续算，不补时** |
| T24 | PAUSED | 点击「重开」 | 非联机模式 | RACKING | 联机模式下此项灰显（重开需双方同意 → 走 `REMATCH_REQUEST`） |
| T25 | PAUSED | 点击「回主菜单」 | 二次确认通过（联机时二次确认文案不同，见 05 §4.6） | MENU | 联机时先 `LEAVE_ROOM` |
| T26 | `AIMING` / `AWAITING_PLACEMENT` / `AI_THINKING` | 应用切后台（`visibilitychange` 隐藏 >1.5 s） | **仅单人模式** | PAUSED | 自动暂停（触屏场景下这是主要暂停入口，见 §2.7.4） |
| T27 | `SHOT_IN_FLIGHT` | 暂停键 / 切后台 | 任意 | **拒绝迁移** | 停留原状态，记 `FSM_ILLEGAL_PAUSE_INSHOT`；球在飞时不允许冻结物理 |

**非法迁移**：表中未列出的 `(from, trigger)` 组合一律**拒绝迁移**，停留原状态，写 `FSM_ILLEGAL` 日志。开发期直接断言失败。

**硬性禁止**：
- 禁止 `AIMING → GAME_OVER`（胜负有且只有一个入口：`RESOLVING`）
- 禁止 `RESOLVING → AIMING`（必须经过 `TURN_START`）
- 禁止在 `SHOT_IN_FLIGHT` 中暂停（球在飞时不允许冻结物理）

### 2.3 交接时序预算（S5：全静止 → 可操作 ≤ 600 ms）

```
t = 0        01 报告全静止（这是 S5 的计时起点）
t = 0        03.resolveShot() 同步完成（预算 ≤ 5 ms）
t = 0        犯规/定组/胜负文案入渲染队列（不等动画）
t = 0–180    RESOLVING 表现：落袋粒子、球停稳、力度条归零
t = 180      离开 RESOLVING
             ├─ 人类回合：t=180 起 顶部回合条 150 ms 交叉淡入；t=330 稳定；t=480 输入启用
             ├─ 自由球：t=180 起 母球进入可拖动；t=180 输入即时启用
             ├─ AI 回合：t=180 起 回合条淡入；t=330 进入 AI_THINKING
             └─ 胜负：t=180 起 结束面板 200 ms 淡入
t = 480      人类输入可用                ← 距全静止 480 ms，余量 120 ms
```

| 常量 | 值 | 说明 |
|---|---|---|
| `T_RESOLVE` | 180 ms | RESOLVING 最短停留 |
| `T_BANNER` | 150 ms | 回合条交叉淡入 |
| `T_INPUT_READY` | 480 ms | 人类输入启用时刻（从全静止算） |
| `T_PLACEMENT_READY` | 180 ms | 自由球拖动启用时刻 |
| `T_GAMEOVER_FADE` | 200 ms | 结束面板淡入 |

> **为什么 `T_INPUT_READY` 不从 180 直接开始**：玩家需要 150–300 ms 认出"轮到我"并看清台面变化。0 ms 立刻可操作会造成"我还没看清就打出去了"的误击。480 ms 是"够快但不慌"的值。

### 2.4 AI 决策流程（五阶段）

**总原则**：AI 只能通过 `ShotInput` 影响世界，与人类完全同构。它可以看到**确定性物理**（因为物理没有隐藏信息），但不能作弊（如直接读取"这球会进"的标志）。

```
① 候选枚举  enumerateCandidates()
     targets = (onEight ? [8] : 己方组的球)      // OPEN 时为全部非 8 号球
     for T in targets:
       for P in POCKETS(6):
         dir_obj = normalize(P.center − T.p)
         C*      = T.p − 2r · dir_obj            // 虚球球心
         aim     = normalize(C* − cue.p)
         cutAngle = |angleBetween(aim, dir_obj)|
         if cutAngle > CUT_MAX: continue
         push Candidate{ T, P, C*, aim, cutAngle }

② 可行性过滤  filterFeasible()
     if 路径采样密度 > 0:
       a) 母球路径 cue.p → C*：按 SAMPLE_STEP 采样，每点与所有非 T 的球心距 ≥ 2r
          （允许末端与 T 的距离 < 2r，那是正常的接触）
       b) 目标球路径 T.p → P.center：按 SAMPLE_STEP 采样，每点与其他球心距 ≥ 2r
     if 任一不通过: continue

③ 可进性评分  scorePot()
     s_pot = W_ANGLE  · (1 − cutAngle / CUT_MAX)
           + W_DIST   · (1 − |T.p − P.center| / 1.0)
           + W_CUE    · (1 − |cue.p − C*| / 1.0)
           + W_POCKET · pocketForgiveness(P)      // 中袋 0.6 / 角袋 1.0（角袋视觉更好瞄）

④ 走位评分  scorePosition()        // PLAN_DEPTH = 0 时跳过，直接 0
     用 01.simulateShot() 以「无噪声的 aim + 该候选推荐力度/杆法」预演一次
     finalCue = 预演结果的母球位置
     if PLAN_DEPTH ≥ 1:
        next = 从 finalCue 出发能否对任一己方球形成合法候选（复用 ①②，粒度减半）
        s_pos = next ? (W_POS · 最佳 next 候选的 s_pot) : 0
     if PLAN_DEPTH ≥ 2:
        s_pos = 0.7·s_pos + 0.3·(预演第二杆后的 s_pos)
     if 预演结果触发任何犯规（调用 03）: s_pos −= FOUL_PENALTY

⑤ 选杆 + 噪声注入  pickAndNoise()
     best = argmax(s_pot · α + s_pos · β)
     if 无可进候选:
        if 有 SAFETY 能力: 产出安全球（见 §2.5）
        else:             产出「打最近的己方球、中等力度、无塞」的兜底杆
     ShotInput.angle  = best.aim + gauss(0, AIM_SIGMA)
     ShotInput.power  = clamp(best.power + gauss(0, POWER_SIGMA), 0, 1)
     ShotInput.spin*  = best.spin（档位决定是否使用）
```

**时间预算的执行方式**：候选按 `s_pot` 的廉价近似（`cutAngle` 升序）排序后逐个评估，累计用时超过 `AI_BUDGET` 时**立即停止并取当前最优**。这样任何台面都不会卡帧。

### 2.5 安全球（仅困难档）

当 `②` 之后没有任何可进候选时：

```
候选 = 每一颗己方球 × 每一个「薄边方向」（沿目标球切线 ±30°、±45°）
对每个候选预演，保留「不犯规 且 母球最终位置让对手无直接可进候选」的
选其中「母球离库边最远」的一个；若无合格候选 → 兜底杆
```

### 2.6 自由球放置（AI）

```
if 台面位置空间允许:
   网格采样 12 × 6 个候选点（在 [r,1−r]×[r,0.5−r] 内均匀分布）
   过滤非法点（03 §2.7）
   对每个合法点，用 §2.4 的 ① ② 求该点下的最佳候选的 s_pot
   取 s_pot 最高的点；并列时取离库边更远的
   加 gauss(0, PLACE_SIGMA) 的坐标抖动（三档不同）
else:
   取任一合法点
```

### 2.7 三档 AI 参数

| 参数 | Easy（简单） | Normal（普通） | Hard（困难） | 参数含义 |
|---|---|---|---|---|
| `AIM_SIGMA` | **3.2°** | **1.6°** | **0.7°** | 最终角度的高斯误差标准差 |
| `POWER_SIGMA` | **12%** | **7%** | **3%** | 最终力度的高斯误差标准差 |
| `CUT_MAX` | **55°** | **70°** | **80°** | 可接受的最大切角 |
| `SAMPLE_STEP`（母球路径） | **0.15** | **0.05** | **0.5r (0.0056)** | 路径遮挡检查采样间距（越大越容易漏判阻挡 → 越容易打错球） |
| `SAMPLE_STEP`（目标球路径） | **0.15** | **0.05** | **0.5r** | 同上 |
| `PLAN_DEPTH` | **0** | **1** | **2** | 走位规划深度（0 = 只看这杆进不进） |
| 杆法使用 | **无（`spin = 0`）** | **高/低杆（`spinY` 三选：−0.35 / 0 / +0.35）** | **高/低杆 + 侧塞（`spinX` 三选）** | — |
| 安全球 | **无** | **无** | **有（§2.5）** | — |
| `PLACE_SIGMA` | **0.04** | **0.02** | **0.008** | 自由球放置位置抖动 |
| `AI_BUDGET` | **0.8 s** | **1.2 s** | **1.8 s** | 单杆决策时限 |
| `W_ANGLE / W_DIST / W_CUE / W_POCKET` | 1.0 / 0.3 / 0.2 / 0.4 | 同 | 同 | 可进性权重（三档相同，差异在误差与检查密度） |
| `α / β`（可进 vs 走位权重） | 1.0 / 0.0 | 1.0 / 0.5 | 1.0 / 0.9 | — |
| **预期犯规率（每 100 杆）** | **≈ 18** | **≈ 8** | **≈ 3** | **验收指标，由 `SAMPLE_STEP` 与 `AIM_SIGMA` 共同涌现，不是直接输入** |

**三档差异的体验验收（不给玩家看档位数字也能分辨）**：

| 档位 | 玩家应该说的话 |
|---|---|
| Easy | "它老是打错球，但偶尔能蒙进一杆。" → 该赢 |
| Normal | "它会瞄准，但走位很烂，经常把自己堵死。" → 势均力敌 |
| Hard | "它会做球，我得小心不留给它机会。" → 需要认真打 |

> **已知限制（诚实写入）**：Hard 档能提供"中高压力"，但**不足以支撑 concept §4.2 的第三阶段（高手心流）**。高手仍需要人类对手。这是"AI 三档"这一范围的固有上限，不是实现问题。

### 2.7.1 暂停的进入条件与恢复

| 项 | 规则 |
|---|---|
| **可暂停的状态** | `AIMING` / `CHARGING` / `AWAITING_PLACEMENT` / `AI_THINKING` |
| **不可暂停的状态** | `SHOT_IN_FLIGHT`（球在飞）、`RESOLVING`（0.18 s 内就过去了，不值得打断） |
| 暂停时正在蓄力 | 视为取消（`power` 归零），恢复后回到 `AIMING`，**不浪费回合** |
| 恢复目标 | `pausedFrom`（进入前的状态）。若 `pausedFrom === 'CHARGING'`（已取消蓄力），恢复为 `AIMING` |
| 局内计时 | 暂停期间**冻结**；恢复后从暂停点续算（S16 验收项） |
| AI 思考中暂停 | AI 的决策任务**强制终止**并丢弃部分结果；恢复后**重新开始**决策（不续算，保证确定性） |
| 重复暂停 | 幂等：已在 `PAUSED` 时再按暂停无效 |

### 2.7.2 自动暂停（触屏的主入口）

触屏没有 `Esc`，所以**暂停的主要入口是切后台**：

```
document.visibilitychange → hidden 持续 > 1.5 s 且 单人模式  → T26 自动进入 PAUSED
document.visibilitychange → hidden 持续 ≤ 1.5 s            → 不暂停（避免误触下拉通知栏就暂停）
联机模式 且 hidden > 15 s                                   → 视为掉线（§2.9.4），不走暂停
```

- 阈值 1.5 s 是为了区分"看一眼通知"与"真的离开了"。
- 单人模式下自动暂停**不弹确认**，恢复时直接继续（不打断节奏）。

### 2.8 局域网对局的回合流（主机权威）

```
Mode = 'HOTSEAT' | 'AI' | 'LAN_HOST' | 'LAN_CLIENT'
```

**唯一裁决者是主机（`LAN_HOST`）。客机（`LAN_CLIENT`）只发命令，不裁决、不预测结果。**

| 角色 | 跑物理？ | 跑规则？ | 能做什么 |
|---|---|---|---|
| `LAN_HOST` | ✔（**权威**） | ✔（**唯一**） | 权威状态、裁定胜负、广播 `SHOT_BEGIN` / `SHOT_END` |
| `LAN_CLIENT` | ✔（**仅表现**，结果不作数） | ✘ | 发送 `CMD`；本地按同一 `ShotInput` 重演以保 60 fps 平滑；**结算一律采纳主机 `verdict`** |

> 客机允许跑物理只是为了画面平滑（球在飞的那 3–5 秒），**它的任何结论都不作数**。主机 `SHOT_END` 携带 `tableHashAfter`，客机比对；不一致就一帧内吸附到主机终态（06 §2.5）。详见 `06-netplay.md`。

**回合流（主机视角，与单人完全同构）**：

```
TURN_START → (客户端若是回合方) 等待 ShotCommand
           → 收到 ShotCommand → 合法性校验（03 §2.7 / 力度域）
           → SHOT_IN_FLIGHT（主机物理）→ RESOLVING（主机规则）
           → 广播 ShotResult（事件流 + 终态）
           → 双方各自播放表现 → TURN_START
```

**客机收到的 `ShotResult` 包含**：`events`、`finalBalls`（含 `rollAngle`）、`verdict`（含编号）、`turn`、`group`、`winner`。

- 客机**不得**自行判定犯规或胜负。若客机本地推断与主机不一致，**以主机为准并静默纠正**（写 `NET_DESYNC_CORRECTED`，不提示玩家）。
- 客机在等待 `ShotResult` 期间显示"等待对手/主机"的轻提示，**不显示假动画**（不做乐观预测，避免回滚）。

**命令合法性**：主机对每条收到的命令做一次与人类输入完全相同的校验（02 §2.3 力度域、03 §2.7 放置合法性）。非法命令**丢弃并回 `CMD_REJECTED`**，回合不前进。

### 2.9 断线、超时与异常退出

| 场景 | 判定 | 处理 |
|---|---|---|
| 客机心跳丢失 | 连续 **> 5 s** 无 `HEARTBEAT` | 主机进入 `OPPONENT_DISCONNECTED` 态，冻结回合，显示重连倒计时 |
| 重连窗口 | **60 s** | 窗口内客机重连 → 主机发全量快照（`TableState` + `GameState` + `shotIndex`）→ 客机恢复 → 继续原回合 |
| 超时未重连 | > 60 s | 主机判**掉线方负**，进入 `GAME_OVER`，`winner` = 未掉线方 |
| 主机掉线 | 客机心跳丢失 > 5 s | 客机**无权威可切**（不做主机迁移，MVP 明确不做）→ 显示"主机已断开"，30 s 后自动回主菜单；**本局不计入任何统计** |
| 客机主动退出 | 收到 `LEAVE_ROOM` | 主机立即判其负，`GAME_OVER` |
| 主机主动退出 | 广播 `ROOM_CLOSED` | 客机回主菜单，本局不计入统计 |
| 暂停（联机） | 任一方按暂停 | **双方都暂停**；任一方不能单方面继续（避免"我暂停了对手还在打"的作弊面） |
| 暂停中的重连 | — | 暂停态可重连，重连后仍是暂停态 |

**为什么不做主机迁移**：主机迁移需要在客户端保存完整权威状态并重新选举，成本 ≈ 重写一半同步层，而局域网场景的收益极低（两人在同一房间，主机挂了就重开）。这是显式范围收窄，不是遗漏。

---

## 3. 数据与状态

```ts
type Mode = 'HOTSEAT' | 'AI' | 'LAN_HOST' | 'LAN_CLIENT';
type AiLevel = 'EASY' | 'NORMAL' | 'HARD';

type FsmState =
  | 'BOOT' | 'MENU' | 'RACKING' | 'TURN_START'
  | 'AWAITING_PLACEMENT' | 'AI_THINKING'
  | 'AIMING' | 'CHARGING' | 'SHOT_IN_FLIGHT' | 'RESOLVING'
  | 'GAME_OVER';

type FlowState = {
  fsm: FsmState;
  paused: boolean;          // 叠加态，不改变 fsm 的语义；进入时记 pausedFrom
  pausedFrom: FsmState | null;
  mode: Mode;
  aiLevel: AiLevel;
  turn: 0 | 1;
  stateEnteredAt: number;   // ms，单调时钟；仅用于"何时允许输入"，不参与物理
  resolveStartAt: number;   // ms，S5 计时用
  pausedAccumMs: number;    // 累计暂停时长，用于局内计时扣除
  pendingBallInHand: boolean;
  inputsEnabled: boolean;   // 人类输入的硬闸门
  net: null | {             // 仅 LAN 模式非空；详见 06
    role: 'HOST' | 'CLIENT';
    roomCode: string;
    peerConnected: boolean;
    reconnectDeadlineAt: number | null;
  };
};
```

- `stateEnteredAt` 只用于表现时序，**绝不**参与物理或规则判定（00 §6 契约红线）。
- `inputsEnabled` 是 02 的 `canInput` 来源。

---

## 4. 界面与反馈

| 状态 | 玩家看到的 | 时长 |
|---|---|---|
| `RACKING` | 球堆从桌外滑入就位 | 400 ms |
| `TURN_START`（人类） | 顶部回合条交叉淡入；己方球描边高亮；球杆就位 | 150 + 300 ms |
| `TURN_START`（AI） | 「对手回合」条 + 球杆退场 | 150 ms |
| `AI_THINKING` | 对手球杆缓慢绕母球摆动（表示"在算"），**不显示任何瞄准线** | 决策用时（0.8–1.8 s） |
| `AWAITING_PLACEMENT` | 母球变半透明可拖动；合法位置绿框提示；非法位置红色 + 禁止确认 | — |
| `AIMING` | 球杆 + 瞄准辅助（按 02 档位） | — |
| `CHARGING` | 力度条 + 旋转指示 | — |
| `SHOT_IN_FLIGHT` | 无 HUD 变化（让玩家看球） | 物理时长 |
| `RESOLVING` | 犯规/定组/胜负文案；落袋粒子 | 180 ms |
| `GAME_OVER` | 结束面板 | 常驻 |

**硬规则**：
- `AI_THINKING` 期间**不得**显示球杆瞄准线。否则玩家会提前知道 AI 要打哪，产生"我在等结果"而不是"对手在思考"的观感——违背 SDT 关联需求。
- 任何 `AWAITING_PLACEMENT` 之外的状态都不得出现可拖动的母球。

---

## 5. 边界与异常

| # | 场景 | 处理 |
|---|---|---|
| F1 | AI 决策超时 | 达到 `AI_BUDGET` 立即用当前最优候选；无候选则兜底杆（中等力度打最近己方球） |
| F2 | AI 无任何合法候选（被完全封死） | 兜底杆：朝最近己方球、力度 0.45、无塞；可能是犯规，接受（这是真实台球） |
| F3 | AI 产出非法 `ShotInput`（NaN / 越界） | 夹到合法域（`power∈[0,1]`，`|spin|≤0.5`）+ 写 `AI_BAD_INPUT`；不崩 |
| F4 | 自由球放置网格全非法 | 取台面中点为候选；若中点也非法（极端），取 `(0.5, 0.25)` 并强制合法化（推开重叠球 1e-4） |
| F5 | 玩家在 `AWAITING_PLACEMENT` 拖到非法位置松手 | 停在最后合法位置或保持未放置，不切换状态；文案 `PLACE_INVALID` |
| F6 | 窗口失焦（`blur`） | 若在 `CHARGING` → `AIMING`；若在 `SHOT_IN_FLIGHT` → **不处理**（物理继续） |
| F7 | 计时器被浏览器节流（后台标签） | 用 `stateEnteredAt` 的绝对时间判定即可恢复；物理不受影响 |
| F8 | 玩家点击"再来一局"时 AI 正在思考 | 立即终止 AI 任务（协作式取消），走 `RACKING` |
| F9 | 状态机收到未知触发 | 拒绝迁移 + `FSM_ILLEGAL` |

---

## 6. 与其他系统的接口

### 6.1 依赖

| 依赖 | 用途 |
|---|---|
| 01 `simulateShot()` | AI 预演（④），必须能"不提交结果"地调用（纯函数） |
| 02 `ShotInputState` / `FIRE` | 人类输入 |
| 03 `resolveShot()` | `RESOLVING` 内唯一的状态判定入口 |
| 05 | 只读渲染 |

### 6.2 输出

```ts
// 给 02 的输入闸门
{ canInput: boolean, isBreakShot: boolean }

// 给 01 的击球请求（人类与 AI 各发起一次，来源不同、结构相同）
ShotInput

// 给 05 的只读视图
{
  fsm, paused, mode, aiLevel, turn, winner,
  inputsEnabled, pendingBallInHand,
  foulMessageKey, groupMessageKey, placementValid,
}
```

### 6.3 随机源

- **摆球球号分配**的随机源归 04（03 §6.3 已声明）。
- **AI 噪声**的随机源归 04，且必须可注入种子（`rng: () => number`），以便 AI 行为可回归测试。
- 04 的随机源**不得**触碰 01（物理）。

---

## 7. 调参表

### 7.1 时序

| 参数 | 默认 | 合理范围 | 调大的影响 | 调小的影响 |
|---|---|---|---|---|
| `T_RESOLVE` | 180 ms | 80–300 | 更能"看清发生了什么"，但换手变慢（S5 有超标风险） | 更快，但落袋动画会被截断 |
| `T_BANNER` | 150 ms | 80–250 | 交接更从容 | 更急促，可能看不清换手 |
| `T_INPUT_READY` | 480 ms | 300–590 | 更从容，但逼近 600 ms 红线 | 更快，但易误击（"我还没看清"） |
| `T_PLACEMENT_READY` | 180 ms | 0–300 | 更慢 | 更快 |
| `T_GAMEOVER_FADE` | 200 ms | 100–400 | 更有仪式感 | 更快 |

### 7.2 AI 三档（核心差异）

见 §2.7 表。**调参红线**：
- 三档的差异必须同时体现在**误差**（`AIM_SIGMA`/`POWER_SIGMA`）与**认知**（`SAMPLE_STEP`/`PLAN_DEPTH`）两个维度上。只调误差的三档会被玩家感觉成"同一个 AI 换了运气"。
- `AI_BUDGET` 不超过 1.8 s。超过会让单局时长推向 18 分钟上限（S3）。

---

## 8. 验收标准（可测）

| # | 标准 | 测法 |
|---|---|---|
| F-1 | 全静止 → 可操作 P95 ≤ 600 ms（人类回合，含自由球回合） | 埋点 200 次采样 |
| F-2 | 迁移表中每条 `T01–T25` 都有单测，且全部通过 | 单测 |
| F-3 | 表中未列出的 `(from, trigger)` 组合 100% 被拒绝并记 `FSM_ILLEGAL` | 穷举 `10 状态 × 所有 trigger` |
| F-4 | `RESOLVING` 之外任何状态都无法修改 `winner` | 单测（尝试越权写入，断言抛错） |
| F-5 | `SHOT_IN_FLIGHT` 期间 `Esc` 不进入 `PAUSED` | 单测 |
| F-6 | AI 三档在**同一批 50 个固定台面**上各打 1 杆：Easy 的进球率显著低于 Hard（成功率差 ≥ 25 个百分点） | 脚本跑批，固定种子 |
| F-7 | 每 100 杆的犯规次数落在 §2.7 的目标区间 ±50% 内（Easy 9–27，Normal 4–12，Hard 1.5–4.5） | 脚本跑批 500 杆 |
| F-8 | Hard 档单杆决策耗时 P95 ≤ 1.8 s | 埋点 |
| F-9 | AI 在 `onEight` 时只打黑 8（不误打其他球） | 单测 |
| F-10 | AI 自由球放置 100% 通过 `isValidCuePlacement()` | 单测，100 组台面 |
| F-11 | AI 产出的 `ShotInput` 100% 在合法域内（`power` ∈ [0,1]、`sqrt(spinX²+spinY²)` ≤ 0.5、`angle` 有限） | 模糊测试 |
| F-12 | `AI_THINKING` 期间 05 未收到任何非空 `AimSolution` | 单测（假 05 记录调用） |
| F-13 | 从 `GAME_OVER` 点「再来一局」到 `AIMING` ≤ 1.2 s（含摆球动画） | 走查 |
| F-14 | 三档互换后，蒙眼玩家（不知道档位）在 5 局内能正确指认档位的比例 ≥ 70% | n=5 可用性测试（对应 §2.7 的体验验收） |
| F-15 | `SHOT_IN_FLIGHT` 中按暂停 → 被拒绝，`fsm` 不变，记 `FSM_ILLEGAL_PAUSE_INSHOT` | 单测 |
| F-16 | 从 `AIMING`/`CHARGING`/`AWAITING_PLACEMENT`/`AI_THINKING` 各暂停后恢复，`fsm` 精确回到 `pausedFrom`（`CHARGING` 回 `AIMING`）；台面/球组/回合/旋转设定全等 | 单测（**S16**） |
| F-17 | 暂停 30 s 后恢复，局内计时 = 实际对局时间（扣除暂停），误差 ≤ 50 ms | 单测 |
| F-18 | 切后台 ≤ 1.5 s 不暂停；> 1.5 s 且单人模式 → 自动暂停 | 真机走查（iOS + Android） |
| F-19 | **主机权威**：客机全程不调用 `simulateShot` / `resolveShot` | 代码评审 + 打桩断言调用次数为 0 |
| F-20 | 客机本地推断与主机 `verdict` 不一致时，以主机为准且玩家无感知（无闪烁、无跳变） | 注入伪造不一致快照的集成测试 |
| F-21 | 心跳丢失 > 5 s → `OPPONENT_DISCONNECTED`；60 s 内重连后全量快照恢复，`shotIndex`/球组/回合一致 | 断网模拟 |
| F-22 | 超时 60 s 未重连 → 掉线方负，`GAME_OVER` | 单测 |
| F-23 | 联机暂停：任一方暂停后双方都无法继续，直到双方都点继续 | 双机走查 |
| F-24 | 非法 `ShotCommand`（`power = 1.5` / 放置点重叠）→ 主机回 `CMD_REJECTED`，回合不前进 | 单测 |

---

*上游：`concept.md` §2/§4.2/§6.1/§6.3 ｜ 下游：05（§4 状态→画面映射）、02（`canInput`）*
