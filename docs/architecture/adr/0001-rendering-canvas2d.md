# ADR-0001：渲染采用 Canvas 2D（世界层）+ DOM（HUD 层）

- **状态**：Accepted（待用户审批）
- **日期**：Phase 3
- **决策者**：engineering-lead
- **相关**：`architecture.md` §8、§10；`concept.md` §6.1、§10、附录 B

---

## 背景

《午夜球房》是纯前端单页、静态托管、零外部美术资源的网页台球游戏。需要渲染的全部内容：

1. 一块 2:1 的球桌（台呢渐变、深木库边、6 个纯黑袋口、一盏吊灯的照明渐变）。
2. 16 颗有质量的球（径向高光、接触阴影、花色条纹、球号、滚动感）。
3. 瞄准辅助（瞄准线、目标球上的虚球环、母球偏转短线）。
4. 少量粒子（粉笔灰、入袋消散）。
5. HUD 与菜单（力度条、旋转圆盘、状态条、结算面板、规则速览）。

约束：目标 60fps；桌面 + 移动触控；首屏 JS+CSS gzip ≤ 300KB（S10）；无构建服务器以外的服务端；`dependencies` 必须为空（不得引入 matter.js / planck.js / Phaser / PixiJS）。

## 决策

**世界层用 Canvas 2D（`CanvasRenderingContext2D`），HUD 与菜单用 DOM 覆盖层。**

具体：

1. **Canvas 只画世界**：静态桌层烘焙成离屏位图（resize 时重建），每帧 1 次 `drawImage`；17 颗球的球面各自预渲染为离屏精灵（按 `min(DPR,2)` 缩放），每帧 `drawImage` + 旋转。禁止每帧构造渐变、禁止每帧 `shadowBlur`。
2. **HUD 用 DOM**：力度条、旋转圆盘、状态条、菜单、结算面板全部是原生 HTML + CSS（由 TS 直接创建/更新元素，不用任何框架）。命中区 `≥44px` 由 CSS 保证；键盘焦点环、文本排版、屏幕阅读器由浏览器免费提供。
3. **唯一的跨界契约**是 `Layout`：`worldToScreen()` / `screenToWorld()` 同一实例供渲染与输入共用（这也顺带解决了竖屏旋转时"拖左打上"的错位风险）。
4. context 以 `{ alpha: false, desynchronized: true }` 创建；canvas backing store = CSS 尺寸 × `min(devicePixelRatio, 2)`。

## 备选方案与放弃理由

| 备选 | 为什么放弃 |
|---|---|
| **WebGL（手写）** | 本作的视觉预算是"一块台面 + 16 颗球"。WebGL 的收益（批处理几千个精灵、着色器级光照）在这里完全用不上，而成本是：自写 shader、自写 2D 批处理器、自写文字渲染与路径描边、移动端 context loss 处理、可访问性归零。**净负收益。** 而且要在 300KB gzip 预算内手写一套 2D 渲染栈，风险远高于 Canvas 2D。 |
| **Phaser 3 / PixiJS** | 违反"零运行时依赖"与体积预算（Phaser min+gzip ≈ 300KB 单独占满全部预算）。且它们的场景图/物理/输入抽象与本项目"单一状态机 + 命令队列"模型重叠，会引入两套真理源。真正需要的只有"画圆和画线"，不值得为此背上一个引擎。 |
| **纯 DOM + CSS（每球一个 div，transform 定位）** | 16 颗球 + 瞄准线 + 粒子用 DOM 实现，每帧修改 40–60 个元素的 `transform` 会持续触发布局/合成层压力，在移动端比 Canvas 明显更差；且圆形/渐变/裁剪的表达力受限（球面高光、"袋口内不画任何结构"的纯黑开口都需要 clip）。 |
| **Canvas 2D 全包 HUD（含菜单）** | 需要在 Canvas 里手写文本布局、按钮命中、焦点环、44px 命中区、滚动（规则速览）。这是把浏览器已经做好的事情重做一遍，且违背 §6.2 的可访问性要求。**放弃**，改为 DOM 覆盖。 |
| **SVG 世界层** | 球是每帧移动的对象，SVG DOM 更新成本高于 Canvas 绘制；且 16 个 `<circle>` 带径向渐变滤镜在低端机上帧率不稳。 |
| **OffscreenCanvas + Worker 渲染** | 增加线程间状态同步复杂度，收益在 16 球规模下接近 0。留作后期选项，不进 MVP。 |

## 后果

**正面**

- 渲染栈 ≈ 300 行，全部可读；无需 shader 调试；移动端兼容性由浏览器负责。
- 样式（色值、高光位置、描边宽度）是纯数据（`ThemeTokens`），art-director 改色板不需要改渲染代码。
- 首屏体积预计 40–70KB gzip（S10 预算 300KB，余量 4 倍以上）。
- HUD 的键盘可达性、44px 命中区、文本排版一次性达标。

**负面 / 代价（必须接受）**

- Canvas 2D 无法做真实光照/反射/景深。视觉上限受 `art-bible` 的"硬质高光 + 极窄接触阴影 + 烘焙渐变"路线约束——这与 concept §8「视觉禁区：无渐变炫技」一致，不构成冲突。
- 球面细节是"画上去的"而非算出来的，因此**必须在 sprite 缓存里按 DPR 预渲染**，否则缩放会糊。已进架构。
- DOM 与 Canvas 两套坐标系需要严格共用 `Layout`，否则出现"面板对不上球桌"。已用"唯一 Layout 实例 + 纯函数 `computeLayout`"约束，并有单测 `screenToWorld(worldToScreen(p)) ≈ p`。
- 世界层不能有真实模糊/发光后处理。需要发光时用"叠加半透明圆"近似（成本低）。

## 验证方式

- `tests/unit/render/layout.test.ts`：任意 viewport（含 360×640、1280×720、2560×1440、DPR 1/2/3）+ 两种朝向，`screenToWorld∘worldToScreen` 往返误差 < 0.5 CSS px。
- 性能：1080p 下 P95 帧时间 ≤ 16.6ms（S9），世界渲染 ≤ 6ms（埋点 `renderMs`）。
- 体积：`npm run size:check` gzip ≤ 300KB。
