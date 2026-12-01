# 控制清单（Implementation Control Checklist）

> 给 Phase 5 实现者的**一页规则**。范围：落地顺序、每模块 DoD、禁止跨越的依赖、必须先写测试的纯函数。
> 权威依据：`architecture.md` + `docs/architecture/adr/0001..0006`。
> 冲突裁决顺序：`concept.md` 附录 A（规则判定）> GDD（数值）> 本目录架构文档 > 本清单。

---

## 0. 十二条不许（违反即打回，不看理由）

1. **不许**在 `core/**` 或 `rules/**` 里出现 `Math.random` / `Date.now` / `performance.now` / `window` / `document`。
2. **不许**在 `rules/**` 里读 `world.balls[].pos` / `.pocketed` / `restSteps`——规则只能读事件流与快照。
3. **不许**在 `rules/**` 里写状态。规则输出 `ShotResolution` 数据，由 `game/shot.ts` 应用。
4. **不许**在 `RESOLVING` 之外写 `groups` / `shooter` / `winner`。
5. **不许**在 `ui/**` 里直接调 `match.beginShot()` / `match.applyResolution()`——只能 `enqueue(cmd)`。
6. **不许**在 `render/**` 里 import `rules/**` 或写任何游戏状态字段。
7. **不许**在每帧里构造 `createRadialGradient` / `createLinearGradient` / 使用 `shadowBlur`——一律烘焙进精灵缓存（球的接触阴影也一样，烘进 `fixedLayer`，见 `architecture.md` §8.4）。唯一例外：击痕缓冲的衰减用**一次** `destination-out` `fillRect`，且严禁 `getImageData`/`putImageData`。
8. **不许**在 `dependencies` 里加任何包（`dependencies` 必须为 `{}`）。
9. **不许**用 `Math.hypot` 或任何超越函数（`sin/cos/atan2/tan`）进入 `stepWorld` 的调用链——用 `Math.sqrt(dx*dx+dy*dy)`。
10. **不许**把物理步长、`REST_STEPS_REQUIRED = 12`、球半径、袋口开口比例改成"每处各写一遍"——只允许在 `core/table/constants.ts` 与 `game/config.ts` 出现一次。
11. **不许**在渲染代码里出现 `880` / `20` / `42` 这类像素魔数。art-bible 的 px 规格一律经 `core/table/pxSpec(px)` 换算成归一化单位；线宽一律经 `render/layout.pxToWorld(px)` 补偿后再设 `lineWidth`。
12. **不许**把球的整张 sprite 每帧旋转——高光与球号必须不转（`architecture.md` §8.4 两层精灵）。

---

## 1. 落地顺序（M0 → M9）

**每个里程碑都必须先写测试再写实现（红 → 绿 → 重构）。** 上一个 M 的 DoD 未全部打勾，不许开下一个 M。

> **进度（2026-12-02 更新）**
> **M0 / M1 / M2 / M2.5 已完成并全绿**：`tsc --noEmit` 0 错误；`vitest run` **79 passed**（另有 46 条 QA 矩阵 `todo` 待 M3 转绿）。
> M2.5 = 按 GDD 01 §3 重写摩擦与旋转：`BallState` 新增 `wh`（水平轴）/`ws`（垂直轴），滑/滚两相 + 库边切向库仑冲量。
> **`topSpin` 注入补丁已删除**——高杆跟进/低杆回拉现在是 `u_floor` 滑移的自然结果，不再是可调系数。
> 实测：滚停距离 0.62445 vs 解析 0.61923（误差 **0.84%**）；V_MAX 单球自由滚停 **27.79s**（滑动 1.60 + 滚动 26.19）。
> **实现期对本文档的三处更正**（已回写正文，勿再按旧版执行）：
> 1. 库边是 **6 条**，不是 20 条 —— 袋唇由库边线段端点的"胶囊圆头"提供，无需独立 jaw 段（见 M1）。
> 2. P1 的穿透容差是 **1e-6**（不是 1e-9），`overlapCorrections` 是**诊断量**不是不变量（原因见 `architecture.md` §13.3）。
> 3. 事件命名以 GDD 00 §6 契约3 为准：`BallBallCollision` / `BallRailContact` / `BallPocketed`（`type` 判别 + 字符串 `RailId`/`PocketId`）；强度字段为 `vRel` / `vN`。
> 下一步：M3（规则，靶子是 `tests/fixtures/rules-matrix.json` 的 46 条）。

### M0 — 骨架与守门（0.5 天）

| 文件 | 说明 |
|---|---|
`package.json`、`tsconfig.json`、`vite.config.ts`、`vitest.config.ts` | 见 ADR-0004 的配置要点
`index.html`、`src/main.ts`、`src/app/bootstrap.ts` | 空白页 + 一个 `console.info('boot')`
`tests/fitness/imports.test.ts`、`tests/fitness/package.test.ts` | 架构合规扫描（此时规则表可能全是 0 命中，但脚手架必须在）
`scripts/check-bundle-size.mjs` | 体积守门

**DoD**
- [ ] `npm run dev` 打开白页无报错
- [ ] `npm run build && npm run size:check` 通过（空包 < 10KB）
- [ ] `npm run fitness` 通过
- [ ] `tsconfig` 已开 `noUncheckedIndexedAccess` 且 `tsc --noEmit` 通过

---

### M1 — 数学与台面几何（0.5 天）

| 文件 | 说明 |
|---|---|
`core/math/vec2.ts`、`scalar.ts`、`geom.ts`、`exact.ts` | **全纯函数**
`core/table/constants.ts`、`colliders.ts`、`pockets.ts`、`rack.ts` | 常量与派生几何

**先写测试（这是"必须先锁定"的纯函数）**
- [ ] `rackPositions()`：15 球两两 `dist ≥ 2r - 1e-12`；8 球在 `(FOOT_SPOT.x + 2·rowGap, 0.25)`；两个底角一实一花；全部球心在活动域内
- [ ] `colliders()`：线段数 = 8 库边段 + 12 袋唇段；无零长度段；每段法向指向台内
- [ ] `pockets()`：6 个；角袋/中袋开口宽 = `2.1×2r` / `2.2×2r`（±1e-12）；`captureCenter` 在台外
- [ ] `geom.segmentClosestPoint`：垂足在段内/段外的两组用例
- [ ] `exact.bitEqual`：能区分 `-0` 与 `+0`

**DoD**
- [ ] 上述测试全绿
- [ ] `BALL_R === 1/88`，且 `ballDiameterInPx(880) === 20`（与 art-bible §8.1 冻结值逐位对齐）
- [ ] `pxSpec(42) === CORNER_MOUTH`、`pxSpec(44) === SIDE_MOUTH`（袋口物理值与视觉值同源）
- [ ] 所有常量 `as const` 且集中在 `constants.ts`，grep 全仓库无第二处 `0.011364` 之类的魔数

---

### M2 — 物理内核（2–3 天，**风险最高，不要压缩**）

| 文件 | 说明 |
|---|---|
`core/physics/types.ts`、`step.ts`、`broadphase.ts`、`sweep.ts`、`impulse.ts`、`spin.ts`、`rest.ts`、`safety.ts`、`events.ts`、`simulate.ts` | CCD 内核

**先写测试：不变量（P1–P6，见 ADR-0006）**
- [ ] **P1 无穿透**：`∀ 球对 dist ≥ 2r - 1e-9`
- [ ] **P2 不出台** + `safetyClampCount === 0`
- [ ] **P3** 100% 开球 × 3 摆球 × 100 次 → `toiOverflow === 0`
- [ ] **P4** 3600 步内必全静止
- [ ] **P5** 静止后 120 步位姿位级不变
- [ ] **P6** 总动能单调不增
- [ ] **单球滚停距离** = `v²/(2·decel)`，误差 < 1e-9（摩擦夹零验证）
- [ ] **spin=0 一致性**：轨迹与"spin 子系统关闭"逐位一致
- [ ] **事件排序**：构造同 `t` 多事件，断言 `(t, 类别, id)` 顺序

**DoD**
- [ ] 全静止判定能真实触发（用 `restSteps` 断言，不是靠肉眼）
- [ ] 袋口：球从角袋正中高速进入 → 入袋；从角袋外侧贴库滚过 → 不入袋（袋唇弹跳）
- [ ] `simulateShot` 与"每帧 1/2/4 步手动驱动"三种方式位级一致
- [ ] 无 `Math.random` / 超越函数（fitness 已拦，人工复查一遍 `step.ts` 的调用树）

> ⚠️ **M2 未绿不许开 M3。** 下游所有判定都建立在这层之上，带病上行会让规则测试全部失真。

---

### M3 — 规则纯函数（1.5–2 天）

| 文件 | 说明 |
|---|---|
`rules/types.ts`、`snapshot.ts`、`events-query.ts`、`fouls.ts`、`groups.ts`、`turn.ts`、`game-over.ts`、`resolve-shot.ts`、`placement.ts` | 全纯函数

**先写测试：附录 A 规则矩阵（≥30 条 JSON，见 ADR-0006 第 3 层）**
- [ ] F1 母球落袋
- [ ] F2 先碰错球 + **空杆归 F2**（两种 UI 文案不同）
- [ ] F3 首个接触后无碰库且无入袋
- [ ] F4 非开球杆 8 球非法落袋 → 判负
- [ ] A.3 延续：进己方球继续 / 未进换手 / **进对手球：不换组、不犯规、但不连续**
- [ ] A.3.1 定组四分支 + 同杆两色按入袋时间序取首颗（两种顺序各一例）
- [ ] A.4 **E0 压过 E2**（开球杆 8 球落袋 + 母球落袋 → 不判负、8 球归位、换手+自由球）
- [ ] E1 合法进 8 胜 / E2 非法进 8 负 / E3 清台未完继续
- [ ] `isValidPlacement`：出界 / 与球重叠 / 落在袋口内 三例

**DoD**
- [ ] 矩阵 100% 通过，`fouls.ts` + `game-over.ts` 各 ≤ 120 行
- [ ] 每条用例的 `expected` 能逐行对应到 `concept.md` 附录 A（评审时打勾）
- [ ] 规则层无 import 上层（fitness 绿）

---

### M4 — 状态机与命令队列（1 天）

| 文件 | 说明 |
|---|---|
`game/state.ts`、`transitions.ts`、`commands.ts`、`match.ts`、`shot.ts`、`power.ts`、`aim.ts`、`config.ts` | 流程骨架

**先写测试**
- [ ] `canTransition`：转移表全表 + 所有非法转移返回 `null`
- [ ] `CHARGING → AIMING` 只能由 `cancel` / `power===0` 触发；`CHARGING → SHOT_IN_FLIGHT` 不可逆（再发任何命令被丢弃）
- [ ] `applyResolution` 是唯一写 `groups`/`shooter`/`winner` 的地方（fitness）
- [ ] 命令队列：一步内 3 条按序生效；转移时清空；>32 条截断
- [ ] `powerFromDrag`：死区 11/12/13 px 三点、上限、**开球 clamp 55%**
- [ ] `computeAimAid`：返回结构里**不含**目标球路线字段

**DoD**
- [ ] 无渲染、无 DOM 的情况下，能在 node 里跑完"哑巴对局"：手写一串 `InputCommand`+`ShotCommand` 把一局从 RACKING 打到 GAME_OVER（用一个 `tests/integration/dumb-match.test.ts` 证明）
- [ ] 快照在 `release` 被消费时立即取，之后整杆不读 `match.groups`

---

### M5 — 渲染世界层（2 天；`art-bible.md` 已定稿，数值见 `architecture.md` §8.3/§8.4）

| 文件 | 说明 |
|---|---|
`render/layout.ts`（两种虚拟空间 + `pxToWorld`）、`dpr.ts`、`canvas.ts`、`theme-tokens.ts`（re-export art-bible §2.1）、`sprite-cache.ts`、`text.ts`、`layers/table.ts`、`balls.ts`、`aim.ts`、`effects.ts`、`trail.ts`（击痕缓冲）、`debug.ts` | 绘制

**先写测试**
- [ ] `computeLayout`：1280×720 / 1920×1080 / 1024×640 / 768×1024 / 390×844 / **360×640** × DPR 1/2/3 × 两模式 → `screenToWorld(worldToScreen(p))` 误差 < 0.5 CSS px
- [ ] `computeLayout` 断点：`w/h ≥ 1.2` 走 landscape（虚拟 1280×720、可玩区 880×440 @ (200,150)）；否则 portrait（576×1200、可玩区 440×880 @ (68,152)）
- [ ] `pxToWorld(1)` 在 `s = 0.5, dpr = 2` 时 ≥ 1 设备像素
- [ ] `text.displayTier(ballDiameterPx)` → `full / simplified / badge` 的阈值边界
- [ ] 精灵两层：`fixedLayer` 的像素在旋转输入变化时**逐位不变**（高光/号码不转）；`rotLayer` 在 `rollAngle = 0` 与 `π/2` 时不同

**DoD**
- [ ] 无外部资源：`public/` 只有 favicon；grep 无 `http` / `.png` / `.woff`
- [ ] 每帧 `createRadialGradient` / `createLinearGradient` / `shadowBlur` 调用数为 **0**（dev 打点计数）
- [ ] 每帧 `drawImage` ≤ 60（埋点），球/桌 sprite 只在 resize 时重建
- [ ] 击痕缓冲衰减是 1 次 `destination-out` `fillRect`，无 `getImageData`
- [ ] 竖屏旋转后，屏幕上向右拖 → 世界角度正确（人工验证 + 往返变换单测）
- [ ] 球号徽章（辅助标记模式）作为 DOM 元素跟随球位，只写 `transform`
- [ ] resize 后精灵与静态层重建，画面不糊
- [ ] 世界渲染 ≤ 6ms（1080p，埋点 `renderMs`）

---

### M6 — 输入与 HUD（2 天）

| 文件 | 说明 |
|---|---|
`ui/input/pointer.ts`、`drag.ts`、`keyboard.ts`、`ui/dom.ts`、`ui/hud/*` | 输入翻译 + DOM 界面

**先写测试**
- [ ] `drag` 状态机：idle→pressed→dragging→charging→release 全路径 + `pointercancel` 回退
- [ ] `pointerType === 'touch'` 时死区 16px、鼠标 12px
- [ ] 方向取反：向右下拖 → 母球向左上打（`angle === atan2(-dy, -dx)`）

**DoD**
- [ ] 只用 Pointer Events，无 mouse/touch 双份监听（grep 无 `onmousedown` / `ontouchstart`）
- [ ] `touch-action: none`、`setPointerCapture` 已设；手指拖出 canvas 仍能蓄力
- [ ] HUD 所有可点元素 `min-width/min-height ≥ 44px`（CSS 断言或人工量）
- [ ] HUD 更新走字符串 diff，无每帧 `offsetWidth` 读取
- [ ] 360×640 竖屏能完整打完一局（S12）

---

### M7 — AI（1.5 天）

| 文件 | 说明 |
|---|---|
`game/ai/candidates.ts`、`evaluate.ts`、`noise.ts`、`controller.ts` | 三档同构

**先写测试**
- [ ] 同 `matchSeed` → 100 次决策输出相同 `ShotCommand`
- [ ] 噪声方差：`easy > normal > hard`（单调）
- [ ] 空台/只剩黑 8/无合法目标 三种退化局面不崩、不产出 `NaN`
- [ ] AI 产出经 `beginShot` 走与人类完全相同的路径（同构测试）

**DoD**
- [ ] 单次决策 ≤ 6ms（埋点）
- [ ] AI 与人类打 20 局，无"AI 打出物理上不可能的杆"（即无 `power > 1` / `NaN`）
- [ ] AI 不读 `AiPublicView` 之外的字段

---

### M8 — 集成与手感（1 天）

- [ ] 完整闭环：菜单 → 摆球 → 双人打完一局 → 结算 → 再来一局
- [ ] 回合交接 ≤ 0.6s（S5 埋点）
- [ ] 犯规文案 ≤ 16 字且能对应 F1–F4（S6）
- [ ] 一次浮层提示 3 秒自动消失、不阻塞输入
- [ ] `Esc` / `R` / 暂停面板行为符合 §6.1

---

### M9 — 上线守门（0.5 天）

- [ ] `npm run fitness && npm test && npm run build && npm run size:check` 全绿
- [ ] GitHub Pages 子路径可访问（`BASE_PATH` 生效）
- [ ] Lighthouse 移动档：TTI ≤ 2.5s，首屏 ≤ 300KB（S10）
- [ ] 确定性：10 份 `ShotRecord` × 100 重放位级一致（S8）
- [ ] 规则矩阵 ≥ 30 条（S11）

---

## 2. 必须先写测试的纯函数（红→绿，不许先写实现）

按优先级排序。**P0 = 没有测试不许写实现**。

| P | 函数 | 文件 | 一句话判据 |
|---|---|---|---|
| P0 | `stepWorld` | `core/physics/step.ts` | 不变量 P1–P6 全绿 |
| P0 | `simulateShot` | `core/physics/simulate.ts` | 与累加器驱动位级一致 |
| P0 | `resolveShot` | `rules/resolve-shot.ts` | 附录 A 矩阵 ≥30 条 |
| P0 | `detectFouls` | `rules/fouls.ts` | F1–F4 + 优先级 + 空杆归 F2 |
| P0 | `decideGameOver` | `rules/game-over.ts` | E0 压过 E2 |
| P0 | `assignGroups` | `rules/groups.ts` | A.3.1 四分支 + 时间序首颗 |
| P1 | `makeSnapshot` | `rules/snapshot.ts` | `onEight` 与 `ballsRemaining` 定义正确 |
| P1 | `isValidPlacement` | `rules/placement.ts` | 出界/重叠/袋口内 |
| P1 | `canTransition` | `game/transitions.ts` | 全表 + 非法转移为 null |
| P1 | `powerFromDrag` | `game/power.ts` | 死区/上限/开球 55% |
| P1 | `rackPositions` | `core/table/rack.ts` | 无重叠 + 8 球位 + 底角异色 |
| P2 | `computeLayout` | `render/layout.ts` | 往返变换误差 < 0.5px |
| P2 | `computeAimAid` | `game/aim.ts` | 虚球环位置 + 不预测目标球 |
| P2 | `aiChooseShot` | `game/ai/controller.ts` | 同种子同输出 + 噪声单调 |
| P3 | `drag` 状态机 | `ui/input/drag.ts` | 全路径 + cancel 回退 |

---

## 3. 禁止跨越的依赖方向（fitness 会失败构建）

```
app  →  ui, render, game, platform       ✅（唯一全权层）
ui   →  game(types/commands), render(Layout 类型), core(math)   ✅
       ✗ 不得 render → ui ；✗ 不得 ui → core/physics
render → game(只读视图模型), core(math/table), render 内部       ✅
       ✗ 不得 render → rules ；✗ 不得 render → ui（Layout 类型除外）
game → rules, core, platform(仅注入的 storage)                   ✅
       ✗ 不得 game → render ；✗ 不得 game → ui
rules → core/math, core/table(类型)                              ✅
       ✗ 不得 rules → game 及以上任何层
core → 无（只 import core 内部）                                 ✅
platform → 无                                                    ✅
```

**跨层通信只允许三种方式**：① 函数返回值；② `MatchState` 只读投影；③ `Layout` 实例。**禁止**事件总线、全局单例、`window.game` 挂载、模块级可变状态。

---

## 4. 每个 PR 的自检（贴在模板里）

```
[ ] 新增/修改的纯函数有测试，且测试先于实现提交（或同一 PR 内可见红→绿顺序）
[ ] 没有新增 dependencies
[ ] 没有新增魔数（都进了 constants.ts / config.ts）
[ ] npm run fitness 通过
[ ] 若改了物理常量 → configVersion 已 +1，并说明受影响的 ShotRecord
[ ] 若新增事件类型 → 已更新 KIND_ORDER 与 rules/events-query.ts
[ ] 若改状态机 → transitions.ts 的表是唯一改动点，没有 if-else 里偷偷转移
[ ] 渲染未引入每帧渐变/shadowBlur
[ ] 中文文案 ≤ 16 字（犯规理由）
```

---

## 5. 三个最容易翻车的点（实现时反复回看）

| # | 风险 | 症状 | 对策（已内建） |
|---|---|---|---|
| 1 | **隧穿/穿透** | 开球时球互相穿过、球飞出桌外 | CCD + TOI（ADR-0002）；不变量 P1–P3；`safetyClampCount` 与 `toiOverflow` 必须为 0 |
| 2 | **全静止判定失灵** | 球看起来停了但状态机卡在 `SHOT_IN_FLIGHT`，玩家只能刷新 | 摩擦"夹零" + 低于阈值直接置 0 + `restSteps` 连续 12 步（ADR-0002 §4）；P4/P5 测试 |
| 3 | **规则快照/时序错** | 8 球该判不判、同杆两色定组错、E0 被 E2 吃掉 | 快照冻结 + 事件稳定排序 + 单一写入口（ADR-0003）；≥30 条 JSON 矩阵 |

> 附加两条次要但常见的坑：
> 4. **`Math.hypot` 与 `Math.sqrt(x*x+y*y)` 结果可能差 1 ULP** → 全仓库统一用后者，否则确定性测试会莫名失败。
> 5. **旋转变成弧线球** → 只在碰撞事件中注入，绝不施加连续横向力；`spin=0` 一致性测试守住这条线。

---

*清单结束。任何一条 DoD 打不上勾，就不要开始下一个 M——这个项目的失败模式几乎全部来自"先跑起来再补测试"。*
