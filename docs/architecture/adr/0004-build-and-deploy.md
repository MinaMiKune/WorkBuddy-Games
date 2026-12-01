# ADR-0004：构建与部署——Vite + TS strict + GitHub Pages 子路径 + 零后端

- **状态**：Accepted（待用户审批）
- **日期**：Phase 3
- **决策者**：engineering-lead
- **相关**：`architecture.md` §14；`concept.md` §6.1、§6.4、S10

---

## 背景

产品形态是"一个 URL，点开就在球桌前"（concept §5.2、§6.4 明确排除 PWA 与桌面打包）。部署目标是 **GitHub Pages 静态托管**。由此产生五个具体问题：

1. **子路径**：GitHub Pages 项目站点 URL 形如 `https://user.github.io/<repo>/`，所有资源路径必须带前缀，否则 404。这是新手项目最常见的上线失败原因。
2. **首屏体积**：S10 要求 gzip 后 JS+CSS ≤ 300KB、4G 下 TTI ≤ 2.5s。
3. **类型安全**：物理与规则充满"数组下标 = 球 id""事件可能为空"这类假设，必须靠类型系统兜住。
4. **零运行时依赖**：不得引入 matter.js / planck.js / Phaser。
5. **无构建服务器**：任何人都能 `npm ci && npm run build` 得到同样的 `dist/`。

## 决策

### 1. Vite 5+ 作为唯一构建工具，`base` 由环境变量注入

```ts
// vite.config.ts
import { defineConfig } from 'vite'
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    sourcemap: false,
    rollupOptions: { output: { manualChunks: undefined } },   // 单 chunk
  },
})
```

- CI 里设 `BASE_PATH=/<repo-name>/`。本地 `npm run dev` 走 `/`。
- **禁止**在代码里写死 `/assets/...` 绝对路径。所有资源引用经 Vite 处理（`import url from './x'`）或干脆不存在（本项目无外部资源）。
- 单 chunk：本作代码量小（预计 < 70KB gzip），拆包只会增加请求数与 TTFB 抖动。同时让体积守门脚本有唯一可比对象。

### 2. TypeScript 严格档（不是"strict: true"就完事）

```jsonc
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,       // 关键：balls[i] 可能是 undefined
    "noImplicitOverride": true,
    "exactOptionalPropertyTypes": true,
    "noFallthroughCasesInSwitch": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "verbatimModuleSyntax": true,
    "target": "ES2020",
    "lib": ["ES2020", "DOM", "DOM.Iterable"],
    "moduleResolution": "bundler",
    "noEmit": true
  }
}
```

`noUncheckedIndexedAccess` 是刻意选的：`BallId` 是数字、球数组按 id 索引，编译器若允许 `balls[0].pos` 静默通过，一次 `undefined` 访问就是运行期崩溃。代价是少量 `!` 或显式断言，但换来"下标越界在编译期暴露"。

### 3. 零运行时依赖，devDependencies 白名单

```jsonc
"dependencies": {},
"devDependencies": { "vite": "^5", "typescript": "^5", "vitest": "^2" }
```

`tests/fitness/package.test.ts` 断言 `dependencies` 是空对象。想做体积优化可以加 `vite-plugin-*`，但**任何进入 bundle 的东西都必须是自研代码**。

### 4. GitHub Actions 部署

```yaml
# .github/workflows/pages.yml（要点）
on: { push: { branches: [main] }, workflow_dispatch: {} }
permissions: { contents: read, pages: write, id-token: write }
jobs:
  build:
    steps:
      - checkout
      - setup-node@v4 (node 20, cache: npm)
      - npm ci
      - npm run fitness          # 架构违规先拦在测试阶段
      - npm test
      - npm run build            # env: BASE_PATH=/<repo>/
      - npm run size:check       # gzip ≤ 300KB
      - upload-pages-artifact (dist/)
  deploy: needs build → deploy-pages
```

顺序刻意如此：**fitness → test → build → size**。架构违规和规则用例不应该等到部署阶段才暴露；体积超预算不应该静默上线（S10 是硬指标）。

### 5. 体积与首屏守门

`scripts/check-bundle-size.mjs`：

- 读取 `dist/**/*.{js,css}`，gzip 后求和，断言 ≤ 300KB（预计 40–70KB）。
- 断言 JS 文件数 ≤ 2（单 chunk + 可能的 polyfill 例外），CSS ≤ 1。
- 失败输出按文件摊开的体积表，便于定位。

### 6. 零后端纪律

- 无 `fetch` / `XMLHttpRequest` / WebSocket / Service Worker。
- `localStorage` 只用于设置（应有层），全部 try/catch 包裹，失败降级为内存对象（隐私模式、禁用 Cookie 场景）。
- 无第三方字体：字体用系统字体栈（`ui-sans-serif, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif`）；球号数字也用 canvas 绘制或系统字体，不引 webfont（一个中文字体子集就 100KB+，直接击穿 S10）。

## 备选方案与放弃理由

| 备选 | 为什么放弃 |
|---|---|
| **无构建（原生 ESM + import maps）** | 浏览器直接吃 `.ts` 不现实；无 bundler 就没有 gzip 前的死代码消除，且 TS 类型检查失去统一入口。开发体验与体积双输。 |
| **Webpack / Rollup 手写配置** | 配置量是 Vite 的 3–5 倍，收益为 0。Vite 的 `base` 处理与 `dev` HMR 正是本项目需要的全部。 |
| **esbuild 裸用** | 缺 dev server、缺 HTML 处理、缺 `base` 语义。要自己拼装等于重造 Vite。 |
| **Netlify / Vercel / Cloudflare Pages** | 用户已选 GitHub Pages；且本作零后端，Pages 足够。加平台只会增加账号与配置面。 |
| **把 `base` 写死为 `/midnight-billiards/`** | 仓库改名或 fork 到别的仓库即 404，且本地 `dev` 路径错乱。**必须走环境变量。** |
| **上线带 sourcemap** | 体积翻倍（sourcemap 通常比 bundle 大），直接威胁 S10。调试期本地有 map 足够。 |
| **PWA / Service Worker 离线缓存** | concept §6.4 明确不做。SW 会引入缓存失效这一整类线上事故。 |
| **CSS 框架（Tailwind 等）** | HUD 元素总数十来个，手写 CSS 约 200 行。引框架需构建插件 + 配置 + 体积，净负。 |
| **TS 用 `strict` 但不开 `noUncheckedIndexedAccess`** | 见上。对这个项目的具体代码形态（下标即身份），这条是最有价值的一条严格项。 |

## 后果

**正面**

- 一条命令本地可跑，一条 workflow 可上线。fork 到任何仓库、改个环境变量即可部署。
- 体积与首屏指标在 CI 阶段即被守门，不会"上线后才发现"。
- `noUncheckedIndexedAccess` 把一类最常见的崩溃挡在编译期。

**负面 / 代价（必须接受）**

- `noUncheckedIndexedAccess` 会让"遍历 16 颗球"的代码出现一批 `!` 断言或 `const b = balls[i]; if (!b) continue;`。写起来啰嗦，但这是有意的摩擦。
- 单 chunk 意味着任何代码改动都会让用户重新下载整包。在本作体量（< 70KB gzip）与"一次会话打一局"的使用形态下，可接受。
- 无 webfont 意味着中文排版只能用系统字体，字形在不同平台不同。视觉上必须接受（也让 `art-bible` 的排版规范不能依赖特定字体度量）。
- GitHub Pages 无自定义 404 处理、无 gzip/brotli 配置权（Pages 自动 gzip）。若未来需要更强的缓存头，需换平台——已记录为已知限制。

## 验证方式

- CI 全绿：`npm run fitness && npm test && npm run build && npm run size:check`。
- 手动：在 `https://user.github.io/<repo>/` 上打开，确认无 404、无控制台报错、无 CORS 抱怨。
- 手动：Lighthouse 移动档，TTI ≤ 2.5s、首屏传输 ≤ 300KB（S10）。
- 手动：隐私模式下打开（`localStorage` 抛错）仍可完整打完一局。
