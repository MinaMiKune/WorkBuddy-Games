# CR-01 → 架构 v2 差异清单（草案，待确认后动全文）

> 作者：程基岩（engineering-lead）｜状态：**待 team-lead 确认**
> 本文不是架构正文，只说明「v2 会怎么改」，预计 ≤150 行。确认后我按此落地 `architecture.md v2` + ADR 0007–0012 + `control-checklist.md v2`。

## 1. 文件层面 diff

| 文件 | 动作 | 说明 |
|---|---|---|
| `architecture.md` | **升 v2，增量修订** | 加「v2 变更记录」；§1 分层图插入 `net/` `audio/` `meta/` `tutorial/`；§2 目录树 diff；§3.1 帧时序改写；§8 渲染层整章替换为 Three 场景层；§11 性能预算重算；§14 构建（依赖白名单放宽）；§16 保留 |
| `adr/0001-rendering-canvas2d.md` | **标 Superseded by 0007** | 正文保留（记录"为什么曾经选 Canvas 2D"的决策链），顶部加 supersede 横幅 |
| `adr/0002-fixed-timestep-physics.md` | **保留，仅补 1 段** | 2D 定步长物理不变；补「在 3D 表现下仍是平面物理」的坐标契约指针 |
| `adr/0003/0004/0005/0006` | **保留** | 规则/状态/测试三层与渲染无关。0004 需改 1 条：`dependencies` 白名单（见 §7） |
| `adr/0007`–`0012` | 新增 6 条 | 0007 3D 渲染与坐标契约｜0008 联机（主机权威）｜0009 音频｜0010 存档与排行榜｜0011 相机与光照｜0012 触感 |
| `control-checklist.md` | **升 v2** | M0–M9 保留，插入 M5a / M6a / M10 / M11；M11 标注可裁剪 |

**保持不变（这是资产，v2 不碰）**：`core/`（math/table/physics/rng/time）、`rules/`（含刚并入的 `assignGroups` 两步契约、E0、`respotBall`）、`game/` 的状态机与命令队列骨架、`ui/input` 的 Pointer 抽象与拖拽状态机。

## 2. 目录树 diff

```
+ src/render3d/                  ← 替换原 src/render/（Canvas 2D 层整目录退役）
+   scene.ts / table-mesh.ts     # Scene+Renderer+resize；程序化台面/木框/库边/袋口（BufferGeometry，无 GLB）
+   ball-mesh.ts / aim-overlay.ts# SphereGeometry + canvas 生成的 equirect 纹理；瞄准线/幽灵球贴在 y=0
+   camera-rig.ts / lighting.ts  # 4 预设 + 过渡 + 瞄准约束；单 spotlight + ambient + env（ADR-0011）
+   picking.ts / quality.ts      # screen → y=0 平面 raycast；画质档（阴影/DPR/抗锯齿）
+   effects.ts                   # 粉笔灰/入袋闪光（Points 池）
+ src/audio/
+   graph.ts                    # AudioContext + bus + compressor（ADR-0009）
+   bank.ts                     # CC0 解码与预加载、句柄池
+   unlock.ts                   # iOS 手势解锁
+ src/net/
+   transport.ts                # DataChannel 封装（可靠有序 + 非可靠通道）
+   signaling.ts                # 云信令客户端 + 手动 SDP 降级
+   host.ts / guest.ts          # 权威/从属两端
+   protocol.ts                 # 消息定义 + 版本号
+   reconnect.ts                # 断线重连 + 超时
+ src/meta/
+   storage.ts                  # localStorage 读写 + schemaVersion 迁移（ADR-0010）
+   leaderboard.ts              # 本地排行榜
+   settings.ts                 # 音量/画质/辅助强度/触感/静音
+ src/tutorial/
+   steps.ts                    # 分步教程的状态与触发条件（不阻塞输入的浮层）
+ src/game/net-match.ts         # MatchController 的联机适配（本地对局走同一接口）
```

`ui/` 增加 `hud/room.ts`（房间码/连接状态）、`hud/quality.ts`（画质档）。其余不变。

## 3. 每帧时序 v2

```
RAF(t) → elapsed = clamp(t - last, 0, 100)
 ├─ [1] 固定步物理（不变）：N = min(累加器, 4) 步 × 1/120
 │        SHOT_IN_FLIGHT → stepWorld → 事件 → 全静止 12 步 → RESOLVING
 ├─ [2] 场景更新（新增）：render3d.syncFromWorld(插值后位姿, alpha)
 │        球 mesh 的 pos/rot（rot 由 rollAngle 累积，纯表现）
 ├─ [3] 相机更新：过渡插值 / 瞄准约束（仅 AIMING/CHARGING 有约束逻辑）
 ├─ [4] 渲染：renderer.render(scene, camera)      ← 单次，含 1 张阴影贴图
 ├─ [5] HUD（DOM）：仅在投影值变化时写，字符串比对后 set
 └─ [6] 埋点：frameMs / physicsMs / renderMs / steps / drawCalls / tris
```

**关键顺序约束**：物理**永远在**场景更新之前；场景更新**只读**插值后的位姿，不回写物理。HUD 在渲染之后（避免与 GPU 提交争主线程）。

## 4. 坐标契约（3D 表现 / 2D 物理）—— 这是 v2 的核心风险点

```
物理世界：归一化平面 x∈[0,1]（长边）、y∈[0,0.5]（短边），无 z
渲染世界：台面 = y=0 平面；1 台面长 = 1.0 世界单位（与物理同比例）
physics(x,y) → three(x-0.5, 0, y-0.25)      // 居中，Y 轴向上
three(p)     → physics(p.x+0.5, p.z+0.25)   // 只取平面分量，忽略 p.y
```

**三条硬规则**（写进 ADR-0007，fitness 可检查）：
1. **球的 mesh 只有 `position.x/z` 由物理驱动**，`position.y` 恒为 `r`；`rotation` 只由 `rollAngle` 驱动，**绝不回写物理**。物理层不知道 3D 存在。
2. **所有"点选/拖拽/放置"一律走 `picking.screenToPlane()`**（raycast 到 `y=0`），**禁止**在屏幕空间算角度。斜视相机下屏幕角度 ≠ 世界角度，这是"看到的不等于发生的"最直接的破坏方式。
3. 幽灵球/瞄准线的几何一律由 `game/aim.ts`（纯函数，2D）算出，3D 层只做绘制。**瞄准精度不依赖渲染层**。

## 5. 性能预算（重算，需你确认口径）

**帧（桌面 1080p，60fps → 16.6ms）**

| 项 | 预算 | 备注 |
|---|---|---|
| 物理 2 步 | ≤ 4ms（不变） | M2 冻结 |
| 场景同步 + 相机 | ≤ 1ms | 16 个 mesh 的 position/rotation |
| 渲染提交 | ≤ 8ms | 16 球 + 桌体 + 阴影贴图 1024，三角形量级 < 2 万 |
| HUD | ≤ 1ms | DOM，字符串 diff |
| AI 决策 | ≤ 6ms，仅 TURN_START 一帧 | 三档共用候选生成 |
| 余量 | ≥ 2ms | |

移动端（360×640 最差断点）：默认画质档 `DPR ≤ 1.5` + **烘焙 blob 阴影**（见 §9），30–60fps 自适应。

**体积 / 首屏（4G 口径，S10 重设）**

| 项 | 预算 | 说明 |
|---|---|---|
| three（tree-shaken） | ≤ 170KB gz | 只引 WebGLRenderer/Scene/两种 Camera/Mesh/BufferGeometry/光照/PMREM |
| 自研代码 | ≤ 90KB gz | 比 v1 大（多了 net/audio/meta/tutorial） |
| 音效（CC0, ogg） | ≤ 300KB | 8–12 个短音效，按需解码 |
| 环境贴图 HDRI | ≤ 120KB | **512 分辨率**，或改用程序化 `RoomEnvironment`（0 素材） |
| 贴图 | **0** | 球/台面纹理一律 canvas 生成 |
| 音乐 | **不阻塞首屏**，懒加载 | 建议 30s loop ≤ 400KB，进入对局后才拉 |
| **首屏合计** | **≤ 600KB gz**（原 300KB 作废） | |
| TTI（4G，移动端） | **≤ 4.0s**；桌面 ≤ 2.0s | 若超标，第一刀砍 HDRI → 程序化环境 |

## 6. 两条裁决的落地

1. **竖屏旋转相机而非世界**：`camera-rig` 把相机绕台面中心转 90°（保持 up 向量与光照不变）。`Layout` 的旋转变换**只服务 HUD**；世界层不再有旋转矩阵。→ 代价：竖屏时"拖拽方向"与屏幕的关系由相机方位决定，`picking.screenToPlane` 自动处理，输入层无需知道朝向（这是选这条路的主要好处）。
2. **默认相机 = 俯视正交**（`OrthographicCamera` 垂直向下）：保证 `screen→plane` 是均匀缩放，拖拽距离↔力度、拖拽方向↔角度的映射与 v1 完全一致，瞄准精度不打折。斜视/跟随/特写为氛围视角；进入 `CHARGING` 时若处于非正交俯视，**自动切回**（并给出一次轻提示），接口留 `camera.requireTopDownForAiming: boolean`，具体由 design-strategist 在 02/09 定。

## 7. 因 CR-01 而失效、需要你确认改写的既有条款（**最重要的部分**）

| # | 原条款 | 冲突 | 我的建议 |
|---|---|---|---|
| 1 | `concept.md §6.4`「不做：外部美术/音频/字体资源；贴图、法线、着色器」 | CR-01 允许 CC0 音效/音乐/贴图/HDRI，且 3D 必有材质与着色 | **必须改写 concept §6.4**（它是"规则唯一真相源"级别的文档）。建议改为"模型必须程序化几何；贴图/HDRI/音频可用 CC0，需登记来源与许可" |
| 2 | ADR-0004「`dependencies` 必须为 `{}`」+ fitness 测试 | three 是运行时依赖 | 改为**白名单**：`{ "three": "…" }`，fitness 断言"键集合 ⊆ 白名单"。这条改动很小，但**必须现在改**，否则 CI 从第一天就红 |
| 3 | S10「首屏 JS+CSS ≤ 300KB gz」 | 3D + 音频必然超 | 按 §5 重设为 600KB / TTI 4.0s。**这是 KPI，需要用户点头** |
| 4 | 我的控制清单禁令第 8 条「不许加任何包」 | 同上 | 改为"不许加白名单外的包" |
| 5 | art-bible 的"球 sprite 两层 + 8 角度烘焙"方案 | 3D 下不需要 sprite | 见 §9 第 1 条：3D 反而**简化并修正**了这个问题 |
| 6 | `concept.md §6.4`「不做 PWA / 不做联网对战」 | CR-01 加联机 | 同 #1，需改写；并注意"局域网 + 云信令"实际是**需要服务端**的（信令），与"零后端"冲突 → 见 ADR-0008 的降级路径 |

## 8. 需要你确认的 6 件事（阻塞我落地 v2）

1. **体积/首屏预算**按 §5 的数字定？还是你有别的上限（比如用户明确要求 ≤ 400KB）？
2. **联机的"局域网"是严格 LAN（同一 WiFi / mDNS）还是"任意网络 + 房间码"**？两者技术栈差别很大：严格 LAN 可以完全不用信令服务器（手动输入 IP 或用 mDNS），而"房间码"必须有云信令。
3. **云信用哪个**（自建 / 第三方 / 云厂商）？我没有可用凭据，ADR-0008 只能写成"接口 + 手动 SDP 降级"，实际联调需要你提供端点或明确"仅做接口 + 手动降级，不做云端联调"。
4. **CC0 素材由谁落地**（art-director 选型登记 / 我下载入库）？我的原则：**素材文件进仓库前必须有 LICENSE 与来源登记**，且总量按 §5 预算卡死。
5. **排行榜指标**（胜场 / 最少杆数 / 最短用时 / 最长连击）与"是否要区分人机与双人"——这决定 localStorage schema（ADR-0010），改起来要迁移。
6. **`prefers-reduced-motion` 与触感是否默认开**（iOS 无 `navigator.vibrate`，Android 有；默认开会让部分用户被震）。

## 9. 三条技术风险与建议（写进 v2 风险表）

1. **3D 反而修好了 v1 的一个美术矛盾（好消息）**：art-bible 的球是"2D 假光照"，滚动时高光不能转，我 v1 只能拆两层 sprite 打补丁；3D 下高光由真实光照算出，**天然不随球转**，条纹随球滚是物理正确的。做法：每球一张 canvas 生成的 equirect 纹理 + `MeshStandardMaterial`——**零贴图文件、零 sprite 缓存、零"高光跑了"风险**。附带作废 art-bible 的 A1/A3/A18 sprite 规格（需 art-director 同步）。
2. **阴影是移动端最大不确定性**：16 个动态投影体 + 单 spotlight 每帧重绘阴影贴图。建议**默认烘焙 blob 阴影**（贴地平面 + 径向渐变，与 art-bible 的接触阴影一致），高画质档才开真实阴影，并做成运行时可自动降级的档位。**不要一开始承诺实时阴影。**
3. **确定性 ≠ 联机同步机制**（明确支持你的裁决）：锁步+回滚在浏览器 WebRTC 上不可控（丢包重传、无固定时钟、无回滚预算），会做出"卡一下就永久不同步"的对局。**主机权威是唯一正确选择**；物理确定性降级为调试资产（可重放/可复现 bug）+ **作弊检测**（guest 上报球位与主机重放不一致即异常）。写死在 ADR-0008。

## 10. 排期影响

CR-01 让 P5/P6 工程量约为 1.8–2.2 倍（3D 场景层 ≈ 原渲染 ×1.6，加音频/联机/存档/教程/视角/触感/多浏览器兼容）。
**建议把 M11（联机）、音乐、实时阴影、排行榜分享列为可裁剪**，先交付"3D 单机 + AI 三档 + 音频 + 暂停/教程"的可发布版本。core/rules 已冻结，这条路径**不需回退任何规则工作**——这正是我先前坚持先把 rules 冻死的原因。

## 附录 A：首帧编译约束（来自 `art-bible §15`，待并入 ADR-0007 与 M5a 的 DoD）

> 这 4 条决定 `render3d` 的初始化顺序，写错的话卡顿只是从"点开始"被挪到"对局中"，非常难查。

**A.1 Three.js 的 program 缓存按「shader 源码 + defines 的哈希」去重**，与是否共享 material 实例无关。共享实例既不必要（共享了就没法单独改球色）也不可行。真正要守的是**让所有球的 defines 完全一致**：

- **实色球也必须贴一张纯色 equirect 贴图**。否则实色球 `USE_MAP = 0`、条纹球 `USE_MAP = 1` → 2 个 program。
- **rim 光与 `envMap` 必须在建场景图时就挂上**。从"无"到"有"会改 defines，触发全场景重编译。
- **画质档必须在 compile 之前定**。运行中改 `receiveShadow` 会改 `USE_SHADOWMAP` → 重编译。

**A.2 初始化顺序写死（不可调换）**

```
外壳/加载画面渲染 → 建场景图（材质 + 灯 + envMap + 阴影全部就位）
→ 定画质档 → compileAsync（不支持则同步 compile）
→ 1×1 离屏渲染预热一帧 → 菜单可交互
```

**A.3 两条 CI 级断言（进 M5a 的 DoD，不是"看帧率"）**

- **P4**：对局中 `renderer.info.programs.length` 恒定；整局结束与开局**逐位相等**。
- **P5**：对局中不出现任何**新** program（记录开局快照，每帧比对集合）。

这两条比"帧率看起来正常"强得多：program 数一旦增长，就说明有编译漏到了运行时——那会在某个特定球型出现的瞬间卡一下，靠手感永远抓不到。

**A.4 验收**

点「开始」到台面出现：桌面 **≤100ms**；低端 Android（A55 / 骁龙 6 系）**≤200ms**；预热窗口内单次长任务 **≤120ms**。
