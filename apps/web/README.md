# 李笑笑厨房 · Web（v0.1）

Vite + React + TypeScript 前端。第一批把主流程三页接上接口（默认 Apifox Mock，可切本地后端）：今日菜单、冰箱库存、找菜推荐，并附带菜谱库与菜谱详情。

## 快速开始

要求：Node.js ≥ 20.19，pnpm ≥ 9。

```bash
cd apps/web
pnpm install
pnpm dev
```

默认地址：**http://localhost:5173**（Vite 默认端口 5173）。

```bash
pnpm build     # tsc -b && vite build，产物在 dist/
pnpm preview   # 预览构建产物，默认 http://localhost:4173
pnpm typecheck # 只跑 TypeScript
pnpm lint      # oxlint
```

## 环境变量

| 变量 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `VITE_API_BASE` | 否 | `https://m1.apifoxmock.com/m1/9099631-0-8976443` | 接口基地址；只改变量，不改组件 |

本地覆盖示例（`apps/web/.env.local`，已被仓库忽略）：

```bash
VITE_API_BASE=https://m1.apifoxmock.com/m1/9099631-0-8976443
```

说明：

- `src/api/client.ts` 是唯一读取该变量的地方；组件不硬编码域名。
- 未配置 `VITE_API_BASE` 时，`pnpm dev` 通过 Vite 同源代理 `/mock-api` 转发到默认 Mock。原因是 Mock 在浏览器请求下会重复返回 `Access-Control-Allow-Origin`，Chrome 会按 CORS 规范拒绝；代理只解决开发期 CORS，不改变业务基地址。
- 显式配置 `VITE_API_BASE` 后，开发与构建都直连该地址；后端就绪时只替换这个变量。
- `pnpm build` 的产物在未配置变量时使用默认 Mock 绝对地址；若直接用 `pnpm preview` 访问 Mock，仍可能触发上述 CORS 问题，联调以 `pnpm dev` 为准。

## 切到本地后端（联调）

后端代码在 `apps/api`，默认监听 `http://127.0.0.1:4000`，已对 `http://127.0.0.1:5173` 放开 CORS。前端不改业务代码，只换环境变量：

```bash
# 终端 1：起后端
cd apps/api
pnpm install
pnpm dev                 # http://127.0.0.1:4000

# 终端 2：起前端并指向本地后端
cd apps/web
VITE_API_BASE=http://127.0.0.1:4000 pnpm dev
```

当前后端只实现 3 个操作（`GET /health`、`GET /inventory`、`PATCH /inventory/{id}`），所以：

| 页面 | 切本地后端后的状态 |
|---|---|
| `/inventory` | 可用，展示真实库存与临期状态 |
| `/`、`/recommend`、`/recipes`、`/recipes/:id` | 后端返回 404，页面显示「请求的接口不存在，后端可能还没实现这个端点」；这是接口缺口，不是前端异常 |

补充约定：

- 后端路由没有 `/api/v1` 前缀，与 `contracts/openapi.yaml` 的 `paths` 一致，但与契约 description 和 `servers` 写的 `3000 + /api/v1` 不一致；在契约统一前，前端继续按无前缀路径调用。
- `/health` 返回 `{ "ok": true }`，不是契约的 `HealthResponse`；前端目前不消费该端点。
- 联调发现的不一致记录在任务 [LXXCOOK-8](https://app.hifox.com/jhqxx/task/LXXCOOK-8) 的评论里。

## 路由

| 路由 | 页面 | 接口 | 说明 |
|---|---|---|---|
| `/` | 今日菜单（首页） | `GET /menus/{date}` | 固定展示早餐/午餐/晚餐/加餐四餐，日期按 `Asia/Shanghai` 取今天 |
| `/inventory` | 冰箱库存 | `GET /inventory` | 按服务端顺序展示，不重排 |
| `/recommend` | 找菜推荐 | `GET /recommendations` | 支持 `?onlyCookable=true`，分组与顺序按服务端 |
| `/recipes` | 菜谱库 | `GET /recipes` | 支持 `q`、`category` 查询参数 |
| `/recipes/:id` | 菜谱详情 | `GET /recipes/{id}` | 用料按主料/辅料/调料分组，步骤有序展示 |
| `*` | 404 | — | 回今日 / 回冰箱 |

## 三态

三个主页面与菜谱相关页面都实现了：

- **加载中**：与最终内容同形的骨架屏，容器 `aria-busy="true"`，附视觉隐藏的「正在加载…」；请求失败或重试期间保留旧数据。
- **空数据**：区分「真空 / 筛选无结果 / 业务上无内容」，带说明与下一步入口；不使用错误色。
- **出错**：`role="alert"` 错误面板，展示原因、重试、错误码与 `requestId` 诊断信息；已有缓存时保留列表并提示刷新失败。

## 契约与 Mock

- 字段名、枚举、必填、长度与日期格式以 [`contracts/openapi.yaml`](../../contracts/openapi.yaml) 为准。
- 收到响应后先经过 `src/api/normalize.ts` 归一化：补齐固定四餐、日期只取日期段、未知枚举回退中性值、菜单子项继承父餐次；不新增契约字段。
- Mock 的随机数据与契约存在多处冲突，已登记在 [LXXCOOK-8X](https://app.hifox.com/jhqxx/task/LXXCOOK-8X)，包括 CORS 重复头、菜单四餐不固定、`expiresOn` 非日期、`total` 与列表条数不一致、推荐计数矛盾等。Mock 数据只用于验证结构与交互，不作为验收数据。

## 设计 token

- 唯一来源：`src/styles/tokens.css`（颜色、间距、字号、圆角、阴影、动效）。
- 组件样式在 `base.css`、`app.css`、`pages.css`，只消费 token；没有引入第三方 UI 库。
- 跟随系统深浅色；尊重 `prefers-reduced-motion`；提供跳过导航、可见焦点、键盘可达的控件与 `aria-current` 导航。

## 目录

```text
apps/web/
├─ src/
│  ├─ api/          # 请求封装、端点、契约类型、响应归一化
│  ├─ components/   # 页面骨架、状态面板、徽标、图标、错误边界
│  ├─ hooks/        # 查询状态、文档标题、防抖
│  ├─ lib/          # 枚举中文、日期/数字格式化
│  ├─ pages/        # 今日菜单、库存、推荐、菜谱、详情、404
│  ├─ styles/       # design tokens 与页面样式
│  ├─ App.tsx       # 路由、导航、页脚、路由焦点
│  └─ main.tsx
├─ index.html
├─ vite.config.ts   # 端口与 Mock 开发代理
└─ package.json
```
