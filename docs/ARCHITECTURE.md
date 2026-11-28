# 李笑笑厨房 · 架构设计（v0.1）

| 项 | 内容 |
|---|---|
| 文档 | `docs/ARCHITECTURE.md` |
| 版本 | v0.1 |
| 状态 | 待评审 |
| 作者 | 诸小构（架构） |
| 输入 | `docs/PRD.md` v0.1、`README.md`、任务 `LXXCOOK-1X` |
| 日期 | 2026-11-28 |

**一句话结论**：v0.1 采用「TypeScript 单体 + SQLite + React SPA」的本地优先 Web 形态；库存、推荐、菜单、扣减的全部权威计算放在服务端，前端只做展示与交互；用一份 OpenAPI 契约把两侧隔开。

## 0. 结论与关键决策

### 0.1 推荐方案

**方案 A：TypeScript 单体**——Node.js + Fastify + SQLite（WAL）+ React + Vite SPA，单进程同时提供 `/api/v1` 与静态前端，数据落在本机一个 SQLite 文件里。

选择它的核心原因不是「TypeScript 更好」，而是这三条与 PRD 验收直接相关：

1. **扣减必须原子且幂等**（AC-20、AC-21、AC-23、AC-24）：服务端 + SQLite 事务是最短路径，纯浏览器方案要自己补事务语义。
2. **推荐必须可复现**（AC-12）：把匹配与排序做成服务端纯函数，输入相同则输出相同，测试不依赖 UI。
3. **载体未定**（PRD Q1）：服务端形态保留远程访问与多端的可能；纯前端方案会把 Q1 锁死在一个浏览器里。

### 0.2 关键决策

| 编号 | 决策 | 一句话理由 |
|---|---|---|
| D1 | 一个 API 进程 + 一个 SQLite 文件，不做微服务 | 单人、低并发；ACID 与零运维比弹性更重要 |
| D2 | 派生字段由服务端计算：临期状态、在库条数、菜单完成度、推荐顺序 | 避免前后端各算一套导致 AC 对不上 |
| D3 | 推荐是确定性纯函数，不缓存、不依赖外部服务 | AC-12 要求同一库存两次结果完全一致 |
| D4 | 扣减写「账本」，用一次事务覆盖库存 + 菜单状态 + 账本 | 支持撤销、幂等与「不扣一半」 |
| D5 | 契约优先：Zod 定义 → OpenAPI → 前端生成客户端 | 防止前后端字段漂移；契约可被测试 |
| D6 | v0.1 不做账号，默认只绑定 `127.0.0.1` | PRD 明确单人自用；无鉴权时不得公网暴露 |
| D7 | 食材/菜谱种子数据带稳定 ID、版本与内容哈希 | 内置 60 食材 / 20 菜谱可复现、可增量更新 |
| D8 | 「今天」由服务端按 `Asia/Shanghai` 计算，客户端只传日期 | 避免设备时区与时钟造成临期/过期判断不一致 |

### 0.3 本文不决定

- 具体 UI 视觉、组件库、页面布局：属于前端实现，架构只约束「前端不持有权威业务状态」。
- 部署主机、域名、是否容器化：只给单进程与数据文件的约束。
- 菜谱文案的来源与版权：见第 11 节风险，需产品确认。
- PRD Q2（是否支持自定义菜谱）、Q3（是否有第二个人使用）：本文按「v0.1 不做」设计，但保留扩展点。

## 1. 现状、约束与架构驱动力

### 1.1 仓库现状

本文动笔前，仓库只有 2 个提交、4 个文件：`README.md`、`docs/README.md`、`docs/PRD.md`、`.gitignore`。没有代码、没有依赖、没有数据模型，也没有使用数据。`docs/README.md` 写明产品与架构 Agent 只写 `docs/`。

因此本文的所有结论都来自 PRD 的推演，不是从既有实现里读出来的。PRD 自己也标注了它是推演（PRD 第 1 节），本文延续这个口径：**没有验证过的判断标「待验证」，不写成既成事实。**

### 1.2 架构驱动力

| 编号 | 驱动力 | PRD 依据 | 对架构的含义 |
|---|---|---|---|
| K1 | 单人、单设备、无账号 | 第 3 节、第 6 节、A1 | 不做鉴权与租户；但数据层不要写死「只有一个用户」的假设 |
| K2 | 库存 → 推荐 → 菜单 → 扣减必须闭环 | 第 2 节、4.4 | 模块按业务能力切，不按技术层切；扣减是跨聚合用例 |
| K3 | 数字必须对得上 | 4.4、5.5、AC-20～AC-24 | 一次扣减一个事务；库存不允许负数；重复「已做」不重复扣 |
| K4 | 推荐可复现 | 4.4、AC-12、AC-13 | 匹配与排序是纯函数；排序键稳定；不使用随机/缓存/外部服务 |
| K5 | 重开应用数据还在 | 4.4「其他」、AC-26 | 必须落盘；迁移与种子可重放；不能只存内存 |
| K6 | 菜谱内置且只读 | A4、R8、5.3 | 菜谱是参考数据，不提供写接口；种子导入要幂等 |
| K7 | 中文界面、`Asia/Shanghai` 的「今天」 | 第 3 节、A2、F8 | 服务端统一时区；日期只传 `YYYY-MM-DD`，不传时间戳做业务判断 |
| K8 | 26 条 AC 是发布门槛 | 第 7 节 | 契约测试与集成测试要能逐条映射 AC，而不是只测「页面能打开」 |
| K9 | 载体与部署形态未定 | 第 6 节、Q1 | 选型要保留远程访问可能，不能把数据锁进浏览器 |

### 1.3 质量属性排序

本项目的数据量很小（60 种食材、20 道菜谱、单人每天几条记录），性能不是主要矛盾。排序如下：

1. **正确性与一致性**：库存数字、扣减结果、状态推导不能错。
2. **可复现**：同一输入同一输出，验收可重复执行。
3. **可测试、可维护**：26 条 AC 能落到自动化测试；模块边界清晰。
4. **交付速度**：单人项目，首版尽快闭环。
5. **性能**：本地单用户，目标是「无感」，不是高并发。
6. **可扩展**：多用户、多端、自定义菜谱是以后的事，只留扩展点，不提前实现。

这个排序直接决定了后面的选型：**不为未来的规模付现在的运维成本，但也不为省事把事务和持久化丢掉。**

### 1.4 本文边界

本文只写到契约层：

- 写清楚资源、字段、枚举、错误码、幂等语义、事务边界、状态机。
- 不写路由实现、SQL、ORM 模型代码、组件代码。
- 目录结构是建议，不是已经创建的工程。
- 接口路径与字段一经评审，前端、后端、测试三方都以本文和第 7 节为准。

## 2. 技术栈方案

三个方案是**整体组合**，不是逐项正交对比；每个方案内部仍有替代选择，在「取舍」里说明。所有「交付速度」都以团队熟悉该语言为前提，不熟悉时结论会变。

### 2.0 组合一览

| | 后端语言与框架 | 数据库 | 前端形态 | 部署形态 |
|---|---|---|---|---|
| **A** | TypeScript + Fastify（Node.js） | SQLite（WAL）+ Drizzle + SQL 迁移 | React + Vite SPA，TanStack Query | 单进程，同源提供 API 与静态文件 |
| **B** | Python + Django（ORM + 迁移 + Admin） | SQLite，后续可换 PostgreSQL | Django 模板 + HTMX + Alpine.js，无独立前端构建 | 单进程 WSGI/ASGI，服务端渲染 |
| **C** | 无后端（纯浏览器） | IndexedDB（Dexie）；可选 SQLite WASM | React + Vite PWA，Service Worker 离线 | 静态托管，数据在浏览器 |

### 2.1 方案 A：TypeScript 单体 + SQLite + React SPA

#### 组成

| 层 | 选型 | 作用 |
|---|---|---|
| 运行时 | Node.js LTS | 单进程，开发与部署同一套语言 |
| API | Fastify + TypeScript | 轻量 HTTP 框架，schema 校验、插件封装、静态文件服务 |
| 数据访问 | SQLite（WAL）+ Drizzle；迁移用版本化 SQL 文件 | 嵌入式数据库，ACID、唯一约束、检查约束齐全；无独立数据库进程 |
| 契约 | Zod schema 集中在 `packages/contracts`，生成 OpenAPI 3.x 与前端类型 | 单一事实源，运行时校验与编译期类型同源 |
| 前端 | React + Vite + TypeScript；TanStack Query 管服务端状态；React Router | 库存列表、推荐卡、扣减预览等高频局部交互 |
| 测试 | Vitest（单元/集成）+ Playwright（端到端） | 纯函数、API、浏览器三层覆盖 AC |
| 工程 | pnpm workspace：`apps/api`、`apps/web`、`packages/contracts` | 一个仓库、两个构建产物、一个契约包 |

#### 取舍

- **为什么 Fastify，不是 NestJS**：本产品业务模块不到 10 个，NestJS 的 DI 容器、装饰器、模块元数据带来的结构收益小于心智成本。Fastify 的 schema-first 校验与契约优先正好同向，插件封装足够隔离路由。
- **为什么不是 Next.js 全栈**：本产品不需要 SSR/SEO/RSC；把 API 放进 Next 的 Route Handler 会让「服务端权威计算」和「前端渲染」耦合，契约边界反而模糊。独立 API 进程 + SPA 的边界更直。
- **为什么 SQLite，不是 PostgreSQL**：单用户、单进程、写入串行，SQLite 的并发短板在这个场景不出现；而它带来的零运维、单文件备份、事务与约束是实打实的。PostgreSQL 要多一个服务、连接池、备份与升级，收益是当前不存在的并发与远程连接。
- **为什么不是 JSON 文件 / lowdb**：扣减要同时改库存多行、菜单状态、账本，还要么全成要么全不成；JSON 文件没有跨实体事务与唯一约束，AC-20/21/23 会靠手写回滚，长期一定出不一致。
- **为什么 React SPA，不是服务端模板**：库存的「+ / −」、即时搜索、推荐结果分组、扣减预览弹层都是频繁局部更新；SPA 的交互上限更高。代价是前端构建链，见下。
- **Drizzle 的取舍**：它贴近 SQL、迁移文件可读、类型推导直接；如果 spike 发现迁移或关系查询能力不满足，退回 Kysely + 手写 SQL 迁移即可，**不影响本文契约**。这是实现层可替换项，不是架构承诺。

#### 长期代价

- **Node 生态升级节奏快**：Fastify、Drizzle、Vite 的大版本升级要跟；如果 SQLite 驱动用原生模块（如 better-sqlite3），Node 大版本升级时需要重新编译，CI 要覆盖目标平台。
- **SQLite 单写者**：写入串行。单用户无感，但未来多用户、多进程部署会先撞墙；到那时换 PostgreSQL，领域层不动，仓储与迁移要改。
- **契约生成链本身要维护**：Zod → OpenAPI → 客户端，任何一环失败都会阻塞前端；必须在 CI 里做「生成物无 drift」检查。
- **TypeScript 类型只在编译期**：运行时校验必须真的走 schema；漏挂 schema 的字段就是契约漏洞。
- **没有内置鉴权与后台**：v0.1 够用，但远程访问前必须补反向代理鉴权或应用内鉴权；不能直接 `0.0.0.0` 暴露。
- **前端状态缓存是主要 bug 源**：TanStack Query 的失效策略、乐观更新要立规矩，否则「扣减后列表没刷新」这类问题会反复出现。

#### 适用条件

- 1～2 名开发者，熟悉 TypeScript/React，能维护一个 Node 进程。
- 需要本机或局域网访问，未来可能远程访问。
- 接受「一个 SQLite 文件就是全部数据」，备份靠文件复制/备份命令。
- 希望保留换 PostgreSQL、加鉴权、加移动端的演进路径。

### 2.2 方案 B：Python + Django + SQLite + 服务端模板/HTMX

#### 组成

| 层 | 选型 | 作用 |
|---|---|---|
| 运行时 | Python 3.x + Django | 一体化的 ORM、迁移、模板、表单、Admin、Auth |
| 数据库 | SQLite（默认），后续 PostgreSQL | 与 A 相同的单文件/零运维优势 |
| 前端 | Django 模板 + HTMX + Alpine.js | 服务端渲染，局部刷新用 HTMX，少量交互用 Alpine |
| 契约 | Django REST Framework 或手写 JSON 视图 + OpenAPI 生成 | 若未来要移动端，再补 API 层 |
| 测试 | pytest + Django TestCase + Playwright | 模型/视图/浏览器三层 |

#### 取舍

- **为什么 Django，不是 FastAPI**：Django 自带 ORM、迁移、Admin、Auth、表单校验。对「库存 + 菜单」这种 CRUD 密集、未来可能要账号的产品，这些是直接省掉的工作量。FastAPI 更轻、API 更纯粹，但 Admin、Auth、迁移要自己拼。
- **为什么服务端模板，不是 SPA**：首版没有复杂前端状态，HTMX 的局部替换足够覆盖「+ / −」「搜索过滤」「扣减预览」。省掉 Node 构建链与前后端两套类型，交付更快。
- **为什么 SQLite 仍然够**：与 A 相同；Django 的迁移在 SQLite 上做约束变更时需要重建表，但 v0.1 数据量小、停机可接受。
- **取舍核心**：用「框架约定」换「结构自由度」。Django 帮你做很多决定，代价是遇到它不擅长的交互时，绕开成本较高。

#### 长期代价

- **交互天花板**：扣减预览、推荐卡的局部状态如果继续变复杂，模板会碎；迁到 SPA 意味着重写视图层，后端 API 可能也要补。
- **Python 部署比 Node 单进程重**：虚拟环境、依赖、WSGI/ASGI、静态文件收集；Docker 可以抹平，但多一层。
- **SQLite 约束变更成本**：Django 在 SQLite 上改字段/约束常走「建新表→拷数据→换名」，数据量大时停机明显；本项目数据小，暂不构成问题。
- **Admin 容易变成第二个产品界面**：内部用很方便，但要防止把业务规则散落在 Admin 配置里。
- **类型契约跨语言**：如果未来加 SPA/移动端，Python 类型到 OpenAPI 再到 TS 的链路比 A 长，生成质量要额外验证。
- **异步/实时能力弱**：本产品不需要，但未来做提醒推送时要另加组件。

#### 适用条件

- 团队以 Python 为主，Django 经验充足。
- UI 以表单、列表、详情为主，能接受服务端渲染与整页/局部刷新。
- 未来大概率要账号、权限、后台管理，希望直接用 Django 的成熟件。
- 不要求离线、不强依赖复杂前端交互。

### 2.3 方案 C：纯前端本地优先（React PWA + IndexedDB，无后端）

#### 组成

| 层 | 选型 | 作用 |
|---|---|---|
| 后端 | 无（或仅静态文件托管） | 全部逻辑在浏览器执行 |
| 数据库 | IndexedDB（Dexie）；如需 SQL 语义可选 SQLite WASM | 本地持久化 |
| 前端 | React + Vite + PWA + Service Worker | 安装到桌面/主屏，离线可用 |
| 领域逻辑 | 纯 TypeScript 包：推荐匹配、扣减计算、校验 | 可单测，可将来搬到服务端 |
| 测试 | Vitest + Playwright（浏览器存储） | 逻辑与端到端 |

#### 取舍

- **为什么诱人**：没有服务器、没有数据库进程、没有部署；静态托管即可，离线可用，首版交付最快。
- **为什么事务是硬伤**：IndexedDB 有事务，但跨对象仓库的约束、唯一索引、复杂查询能力弱于 SQL；「库存多行 + 菜单状态 + 扣减账本」要么全成要么全不成，要在应用层手写补偿，测试成本高。若改用 SQLite WASM，其持久化依赖 OPFS/IndexedDB，浏览器兼容、配额与多标签写冲突都需要实测（**待验证**）。
- **为什么数据风险高**：数据在浏览器 profile 里。清缓存、换浏览器、换设备、隐私模式、系统清理都可能丢；备份必须自己实现导出/导入。Safari 等浏览器对脚本可写存储的驱逐策略需要实测（**待验证**），不能假设「一直在」。
- **为什么未来会返工**：一旦要远程访问、多端同步、多人共用，必须加后端；届时数据访问层、迁移脚本、校验逻辑都要重写或搬迁。
- **为什么仍然列出**：如果 Q1 的答案是「永久只在这台电脑、这个浏览器、零运维、可接受手动导出备份」，它确实是成本最低的方案。架构不应因为「以后可能」就否定它，而应把条件写清楚。

#### 长期代价

- 数据锁定在浏览器，排障时无法直接看数据库文件。
- 无服务端审计与权限；XSS 即可读写全部数据。
- 种子数据打包进前端，更新要发版；数据修复只能靠客户端迁移脚本。
- 备份/恢复/导出是自建功能，不是「顺手就有」。
- 未来加后端时，推荐/扣减纯函数可以复用，但仓储、事务、迁移要重做。

#### 适用条件

- 明确永久单设备、单浏览器使用，不需要远程访问。
- 接受「数据可能因清缓存/换设备丢失」，并愿意定期手动导出。
- 零运维是硬要求，或只是个人原型/离线工具。
- 不计划多用户、多端同步、服务端集成。

### 2.4 方案对比

| 维度 | A：TS 单体 | B：Django SSR | C：纯前端 PWA |
|---|---|---|---|
| 首版交付速度 | 快（熟悉 TS 时） | 快（Admin/ORM 省事） | 最快（无后端） |
| 契约一致性 | 高：单语言 + Zod/OpenAPI | 中：跨语言生成，需校验 | 中：前端内部类型，无对外契约 |
| 事务与一致性 | 强：SQLite ACID + 单事务 | 强：ORM 事务 | 弱：IndexedDB 能力有限，需手写补偿 |
| 持久化与备份 | 单文件，复制/备份命令 | 单文件，复制/备份命令 | 浏览器内，需自建导出 |
| 远程/多端 | 可，加鉴权即可 | 可，Django Auth 现成 | 不可 |
| 运维成本 | 低：一个 Node 进程 | 中：Python 运行环境 | 极低：静态托管 |
| 长期演进 | 好：可换 PostgreSQL、拆服务 | 好：Django 生态完整 | 差：加后端要重写数据层 |
| 团队门槛 | TS 全栈 | Python + 模板/HTMX | 前端 + 浏览器存储 |
| 主要风险 | Node/原生模块升级、无内置鉴权 | 模板交互天花板、部署较重 | 数据丢失、设备锁定 |

### 2.5 未纳入对比的方案

- **Java/Spring Boot + PostgreSQL + React**：技术上都可行，但对单人、单机、26 条 AC 的 v0.1 来说，启动成本、构建时间、运维面都明显过量；除非团队本来就是 Java 且要长期企业化，否则不选。
- **Ruby on Rails / Laravel**：CRUD 开发很快，但与 B 同属「服务端模板 + 另一门语言」，在本项目没有比 B 更强的理由；若团队更熟 Rails/Laravel，可把 B 整体替换，架构结论不变。

## 3. ADR-001：技术栈与载体

### 背景

PRD 把载体与部署形态留给了技术方案（Q1），但验收 AC-26 要求「刷新或重开应用后数据还在」，AC-20/21/23/24 要求扣减原子、幂等、可撤销。仓库没有既有代码，选型不受历史包袱限制，但必须在「交付速度」与「长期代价」之间做一次明确取舍。

### 决策

采用**方案 A**：

- **后端**：Node.js LTS + TypeScript + Fastify。
- **数据库**：SQLite（WAL 模式）+ Drizzle + 版本化 SQL 迁移；数据文件默认 `data/lxx-cook.sqlite`。
- **前端**：React + Vite + TypeScript SPA；TanStack Query 管服务端状态，React Router 管路由。
- **契约**：Zod schema 放 `packages/contracts`，生成 OpenAPI 3.x 与前端客户端；服务端用同一份 schema 做运行时校验。
- **部署**：一个 Node 进程同时提供 `/api/v1` 与构建后的前端静态文件；默认绑定 `127.0.0.1`。
- **测试**：Vitest 覆盖领域纯函数与 API 集成；Playwright 覆盖 AC 的关键用户路径。

### 备选方案与为什么不选

| 备选 | 不选的理由 |
|---|---|
| **B：Django + 模板/HTMX** | 不是能力不够，而是组合取舍：本项目前端交互集中在库存加减、推荐分组、扣减预览，SPA 的上限更高；同时团队若以 TS 为主，单语言带来的契约一致性更值钱。若团队以 Python 为主，B 是合理的首选，见「改选条件」。 |
| **C：纯前端 PWA** | 事务与持久化是 AC 的核心，而浏览器存储的驱逐/备份/跨设备风险不可控；AC-26 虽可在单浏览器通过，但「数据只有一个副本且用户无法直接备份」不符合「数字必须对得上」的长期要求。仅当 Q1 明确永久单设备、零运维优先时才改选。 |
| **A 内部：NestJS** | DI/装饰器对不到 10 个模块是过度结构；Fastify 的 schema-first 更贴近契约优先。 |
| **A 内部：Next.js 全栈** | 不需要 SSR/SEO；API 与渲染耦合会模糊服务端权威边界。 |
| **A 内部：PostgreSQL** | 当前没有并发、远程连接、复杂分析需求；多一个服务就多一份运维与备份责任。等出现多用户/多进程再换。 |
| **A 内部：JSON 文件存储** | 无法用数据库约束保证「一种食材一条」「同一餐次同一道菜一条」，跨实体扣减也没有事务。 |

### 代价与影响范围

- **影响范围**：`apps/api`、`apps/web`、`packages/contracts` 三个工程；部署面是一个 Node 进程 + 一个数据文件；备份面是一个 SQLite 文件。
- **长期代价**：Node 与原生 SQLite 模块的升级成本；SQLite 单写者；无内置鉴权/Admin；契约生成链需要 CI 守护；前端缓存失效策略需要纪律。
- **缓解措施**：
  - SQLite 开 WAL、设置 `busy_timeout`，写入串行在单用户下无感。
  - 单进程部署，禁止多进程同时写同一个库文件。
  - 迁移在启动时执行，失败即拒绝启动，不做「半迁移」。
  - 默认只绑定回环地址；远程访问必须另加鉴权与 TLS，见第 9 节。
  - CI 校验 OpenAPI 与生成客户端无 drift。

### 验收方式

在进入正式开发前，用 3 个 spike 验证选型，任一失败则回到选型而不是硬写：

1. **事务 spike**：建库存、菜谱、菜单、账本四张表，跑通「预览 → 确认扣减 → 撤销 → 重复确认」。AC-20、AC-21、AC-23、AC-24 全部通过；在扣减中途注入异常，库存必须完全不变。
2. **持久化 spike**：写入数据后杀掉进程、重启，AC-26 通过；空库启动能自动迁移 + 导入种子。
3. **契约 spike**：从 Zod 生成 OpenAPI 与前端客户端，前端能编译并对接至少 5 个端点；CI 能检出生成物 drift。

补充门槛：

- 推荐接口在种子数据下本地响应目标 < 100 ms（**待实测**，不作为 AC）。
- 代码依赖检查通过：`apps/web` 不得 import `apps/api`。
- 评审确认：如果 spike 发现 Fastify/Drizzle 的组合无法稳定满足事务与契约，优先换实现库（Kysely/手写 SQL），而不是降低 AC。

### 改选条件

| 条件 | 改选 |
|---|---|
| 团队没有 TS 经验、Python/Django 经验充足 | B |
| Q1 明确「永久单设备、单浏览器、零运维」，且接受手动导出备份 | C |
| 需要公网访问或多用户 | A + 鉴权 + PostgreSQL（或 B + PostgreSQL） |
| 需要复杂后台管理、权限、运营配置 | B（Django Admin/Auth）更省事 |
| 推荐逻辑变成重计算/机器学习 | A 保持不变，把推荐拆成独立服务，契约不变 |

## 4. ADR-002：模块划分与依赖方向

### 背景

PRD 的三块功能（库存、推荐、菜单）不是三个独立的 CRUD：推荐要读库存和菜谱，扣减要同时改库存、菜单状态并写快照，菜单完成度又由条目推导。如果按「控制器/服务/模型」技术分层，跨模块 SQL 会迅速长成一张网；如果按页面拆，推荐与扣减规则会被复制多份。

模块划分的目标只有两个：**每个业务规则只有一个归属地；依赖方向不出现环。**

### 决策

#### 4.1 上下文地图

```mermaid
flowchart LR
    Web["Web SPA"] -->|/api/v1| HTTP["HTTP 接口层"]
    HTTP --> Catalog["食材目录"]
    HTTP --> Inventory["冰箱库存"]
    HTTP --> Recipe["菜谱库"]
    HTTP --> Recommend["推荐"]
    HTTP --> Menu["菜单"]
    HTTP --> Deduction["扣减"]

    Recommend -->|只读| Inventory
    Recommend -->|只读| Recipe
    Menu -->|只读| Recipe
    Deduction -->|读写命令| Inventory
    Deduction -->|读写命令| Menu
    Inventory -->|只读| Catalog
    Recipe -->|只读| Catalog

    Seed["种子数据"] --> Catalog
    Seed --> Recipe
```

说明：

- 箭头表示「调用/依赖」，不是数据流。
- `Deduction` 是唯一同时触碰库存与菜单的模块；它通过两个模块的**命令**改状态，不直接写对方的表。
- `Recommend` 不写任何表；它的输出完全由输入快照决定。
- `Seed` 只在启动/CLI 运行，不在请求链路里。

#### 4.2 模块职责

| 模块 | 职责 | 拥有的数据 | 允许依赖 | 明确不做 |
|---|---|---|---|---|
| `shared` 共享内核 | ID 生成、时钟与时区、数量/单位规则、错误分类、分页/排序工具 | 无业务表 | 无 | 不持有任何业务状态 |
| `catalog` 食材目录 | 内置/自定义食材、别名归一、名称唯一性、选择器搜索 | `ingredient`、`ingredient_term` | `shared` | 不管库存数量、不管菜谱 |
| `inventory` 冰箱库存 | 在库条目 CRUD、数量校验、临期/过期派生、归零耗尽、单条库存命令 | `inventory_item` | `shared`、`catalog`（只读食材） | 不读菜单、不读菜谱、不做扣减编排 |
| `recipe` 菜谱库 | 菜谱与用料/步骤的只读查询、种子校验 | `recipe`、`recipe_ingredient`、`recipe_step` | `shared`、`catalog` | 不提供写接口、不读库存 |
| `recommendation` 推荐 | 可做/缺料匹配、分组、确定性排序、只读快照 | 无（纯计算） | `shared`、库存读端口、菜谱读端口 | 不写库、不缓存、不做扣减 |
| `menu` 菜单 | 按日期+餐次组织菜单、条目增删改、份数、自定义菜名、完成度派生、状态命令 | `menu`、`menu_item` | `shared`、`recipe`（只读） | 不直接改库存、不写扣减账本、不知道扣减模块 |
| `deduction` 扣减 | 扣减预览、确认扣减、仅标记、撤销、账本、跨聚合事务编排 | `menu_item_deduction` | `shared`、`inventory` 命令、`menu` 命令、`recipe` 只读 | 不做菜单 CRUD、不直接写库存/菜单表 |
| `seed` 种子数据 | 食材/菜谱 fixture 校验、幂等导入、版本与内容哈希 | `seed_meta` | `catalog`、`recipe` 仓储 | 不在请求链路运行、不覆盖用户自定义数据 |
| `http` 接口层 | 路由、入参校验、错误映射、OpenAPI、静态文件 | 无 | 各模块 application 服务 | 不写 SQL、不持有业务规则 |
| `web` 前端 | 页面、交互、展示、缓存失效 | 无（服务端为权威） | `packages/contracts` | 不实现权威扣减/推荐/校验逻辑 |

#### 4.3 依赖规则

| 规则 | 原因 |
|---|---|
| `web → contracts`，`web` 不得 import `apps/api` | 前端只能依赖契约，不能依赖服务端内部实现 |
| `http → 模块 application`，`http` 不得直接 import repository/SQL | 路由只做协议转换；业务规则在模块内 |
| `deduction → menu / inventory / recipe`，反向禁止 | 扣减是编排者；菜单/库存不知道扣减存在，避免环 |
| `menu → recipe`，`recipe` 不得 import `menu` | 菜单只读菜谱摘要；菜谱是参考数据 |
| `recommendation → inventory 读端口 / recipe 读端口`，不得 import 其 repository 实现 | 推荐只依赖读契约，便于单测与替换 |
| `inventory → catalog`，`catalog` 不得 import `inventory` | 食材是参考数据；库存引用食材 |
| 领域层不得 import Fastify、数据库驱动、React | 领域规则可在无 IO 环境下单测 |
| 只有 `deduction` 可以创建跨库存+菜单的事务上下文 | 事务边界集中，避免模块各自开事务导致部分提交 |
| `seed` 只在启动/CLI 调用 | 请求链路不应触发批量写 |

补充一条**字段级所有权**：`menu_item` 表由 `menu` 模块唯一写入；`deduction` 改「已做/计划中」必须调用 `menu` 的命令，不直接 UPDATE。`inventory_item` 表由 `inventory` 模块唯一写入；`deduction` 通过 `inventory` 的扣减/回补命令改数量。这样「表归属」清晰，跨模块事务仍可由上层统一提交。

#### 4.4 分层与事务所有权

每个业务模块内部按四层组织，依赖只朝内：

| 层 | 内容 | 约束 |
|---|---|---|
| `http` | 路由、schema 校验、错误映射 | 无业务规则、无 SQL |
| `application` | 用例编排、事务边界、权限（未来） | 只调用 domain 与端口 |
| `domain` | 实体规则、匹配/排序、扣减计算 | 纯函数/纯对象，无 IO |
| `infrastructure` | repository 实现、SQL、外部适配 | 实现端口，不反向依赖 application |

事务所有权：

- `deduction.complete/undo` 创建**一个**事务上下文，依次调用 `menu` 状态命令、`inventory` 扣减/回补命令、写账本；任一步失败整体回滚。
- `menu` 的 CRUD 在独立调用时各自一个短事务；被 `deduction` 编排时复用传入的事务上下文。
- `inventory` 的单条修改在独立调用时一个短事务；被 `deduction` 编排时复用传入的事务上下文。
- `recommendation` 只读，不需要写事务；读取时使用一致性快照，避免读到「扣了一半」的中间态（单写者下天然少见，但契约上要保证）。

### 备选方案与为什么不选

| 备选 | 不选的理由 |
|---|---|
| **按技术层分（controllers/services/models）** | 库存、推荐、扣减的规则会被拆散到多个技术层；跨模块 SQL 难以约束；新人无法从目录看出业务边界。 |
| **按页面分（inventory-page/recommend-page/menu-page）** | 推荐与扣减会被复制到多个页面；同一规则两处实现，AC 必然对不上。 |
| **微服务（库存服务/推荐服务/菜单服务）** | 单用户、单机，网络调用、服务发现、分布式事务的复杂度没有任何收益；反而让 AC-20 的原子性变难。 |
| **把扣减并入菜单模块** | 菜单 CRUD 与跨聚合事务混在一起，测试与复用都变差；扣减是最高风险的用例，值得独立边界。 |
| **推荐用 SQL 实现** | 20 道菜谱的匹配在内存里是纯函数，易测、易解释、排序稳定；SQL 实现受方言与排序规则影响，AC-12 的可复现性更难保证。 |

### 代价与影响范围

- **目录变多**：业务与支撑模块约 10 个，每个模块 4 层目录；小项目会显得「重」。缓解：模块是文件夹，不是独立包/服务；`shared` 保持很小；没有数据或规则的空模块不建。
- **映射成本**：领域对象、数据库行、契约 DTO 之间需要映射；这是隔离边界的必要成本，禁止为了省事让 DTO 直接进 SQL。
- **跨模块事务需要 Unit of Work**：`deduction` 要把事务上下文传给 `menu`/`inventory` 的命令；实现上要避免模块自己开启事务。这是本项目最需要代码评审的点。
- **影响范围**：新增功能时必须先回答「归哪个模块、拥有哪张表、依赖谁」；不能随手在路由里写 SQL。

### 验收方式

- **依赖检查**：引入 import 边界检查（如 dependency-cruiser / ESLint `no-restricted-imports`），CI 中禁止：`web → api`、`recommendation → repository 实现`、`domain → fastify/db/react`、`menu → deduction`、`inventory → menu`。
- **无环检查**：模块依赖图必须无环；新增边要在评审中说明理由。
- **事务测试**：扣减中途注入失败，库存、菜单状态、账本三者都不变；撤销中途失败同理。
- **归属评审**：每个 PR 的模块归属与表写入方必须与 4.2 表一致；出现新的写入方要更新本文。

## 5. 目录结构建议

```text
lxx-cook/
├── apps/
│   ├── api/                          # Node + Fastify + SQLite
│   │   ├── src/
│   │   │   ├── main.ts               # 启动：配置、迁移、种子、HTTP
│   │   │   ├── config.ts             # 端口、DB 路径、时区、环境
│   │   │   ├── http/
│   │   │   │   ├── routes/           # 按资源分文件，只做协议转换
│   │   │   │   ├── errors.ts         # 错误码 → HTTP 状态映射
│   │   │   │   ├── openapi.ts        # 从 contracts 生成 OpenAPI
│   │   │   │   └── plugins/          # 请求 ID、日志、静态文件
│   │   │   ├── modules/
│   │   │   │   ├── shared/           # 时钟、ID、数量、错误、排序
│   │   │   │   ├── catalog/
│   │   │   │   │   ├── domain/
│   │   │   │   │   ├── application/
│   │   │   │   │   ├── infrastructure/   # repository 实现
│   │   │   │   │   └── index.ts          # 模块公开面
│   │   │   │   ├── inventory/
│   │   │   │   ├── recipe/
│   │   │   │   ├── recommendation/       # 纯函数 + 读端口
│   │   │   │   ├── menu/
│   │   │   │   └── deduction/
│   │   │   ├── seed/
│   │   │   │   ├── import.ts
│   │   │   │   └── validate.ts
│   │   │   └── db/
│   │   │       ├── client.ts
│   │   │       └── unit-of-work.ts
│   │   ├── migrations/               # 版本化 SQL，只前进
│   │   ├── seed/
│   │   │   ├── ingredients.json
│   │   │   └── recipes.json
│   │   ├── test/
│   │   │   ├── contract/             # OpenAPI 契约测试
│   │   │   ├── integration/          # 临时 SQLite
│   │   │   └── fixtures/
│   │   └── package.json
│   └── web/                          # React + Vite SPA
│       ├── src/
│       │   ├── app/                  # 路由、Provider、布局
│       │   ├── pages/
│       │   │   ├── inventory/
│       │   │   ├── recommend/
│       │   │   ├── recipes/
│       │   │   └── menu/
│       │   ├── features/             # 按业务动作组织的组件与 hooks
│       │   │   ├── inventory/
│       │   │   ├── recommend/
│       │   │   └── menu/
│       │   ├── api/                  # 生成客户端 + Query hooks
│       │   ├── components/           # 通用展示组件
│       │   └── styles/
│       ├── e2e/                      # Playwright，映射 AC
│       └── package.json
├── packages/
│   └── contracts/                    # 唯一契约源
│       ├── src/
│       │   ├── schemas/              # Zod：请求/响应/枚举
│       │   ├── errors.ts             # 错误码常量
│       │   └── index.ts
│       └── openapi.json              # 生成物，CI 校验 drift
├── data/                             # 运行时 SQLite（gitignore）
├── docs/
├── scripts/
│   ├── backup.ts                     # SQLite 备份
│   └── seed.ts                       # 手动重放种子
├── package.json
├── pnpm-workspace.yaml
└── README.md
```

目录规则：

| 规则 | 说明 |
|---|---|
| `apps/api/src/modules/*/index.ts` 是模块唯一公开面 | 跨模块只能 import `index.ts`，不能深入 `infrastructure/` |
| `domain/` 不出现 IO | 不 import 数据库、HTTP、React、文件系统 |
| `http/routes/` 只做参数解析、调用 application、映射响应 | 不写 SQL、不写业务分支 |
| `packages/contracts` 不依赖任何 app | 只依赖 Zod；可被 api/web/测试同时引用 |
| `data/` 与 `*.sqlite*` 加入 `.gitignore` | 数据不进仓库；种子是 JSON，不是数据库文件 |
| `migrations/` 只前进 | 已发布的迁移不改；修复用新迁移 |
| `e2e/` 按 AC 编号命名用例 | 让验收与自动化一一对应 |

## 6. ADR-003：接口契约风格与一致性语义

### 背景

本项目最容易出错的不是页面，而是「预览看到的数字」与「确认后实际扣的数字」不一致、重复点击导致重复扣减、撤销回补错量。PRD 的 AC-18～AC-24 几乎都在测这些语义。接口契约必须把这些语义写死，而不是留给前端「注意一下」。

### 决策

采用 **REST + JSON + OpenAPI 3.x**，Zod 作为唯一 schema 源；契约只描述资源、字段、状态、错误码、幂等与事务语义，不描述实现。

核心约定：

1. **服务端权威**：临期状态、在库条数、推荐顺序、菜单完成度、扣减结果都由服务端计算；客户端不得自行推导后回写。
2. **动作显式**：状态迁移用动作端点（`/complete`、`/undo`），不用「PATCH status」让客户端决定状态机。
3. **错误可编程**：稳定 `code` + 结构化 `details` + 中文 `message`；客户端按 `code` 分支，不解析文案。
4. **幂等显式**：重复「已做」「撤销」不产生第二次副作用；重复创建返回既有资源 ID。
5. **事务显式**：扣减/撤销是一个事务；预览不写库；确认以服务端重算为准。
6. **版本显式**：`/api/v1`；新增字段向后兼容，删除/改语义升 v2。

### 备选方案与为什么不选

| 备选 | 不选的理由 |
|---|---|
| **GraphQL** | 本产品资源少、查询形态固定；GraphQL 的 schema、resolver、N+1、缓存复杂度换不来收益。扣减这类动作也不适合用 mutation 隐藏事务语义。 |
| **tRPC** | TS 单仓内开发体验最好，但契约绑定 TS 客户端，未来移动端/外部调用要重做；OpenAPI 是语言中立的可测试产物。 |
| **Next.js Server Actions** | 与 Next 强耦合，动作不是显式 HTTP 契约，测试与排障都更难；本项目已决定独立 API 进程。 |
| **gRPC / Protobuf** | 浏览器支持与调试成本高；本产品不需要强 schema 的二进制协议。 |
| **直接在 PATCH 里传 status** | 客户端可以跳过预览、绕过状态机；与「确认后才改库存」「已做幂等」冲突。 |

### 代价与影响范围

- **契约文件变长**：每个端点、字段、错误码都要写；但这是一次性成本，换来前后端与测试的共同依据。
- **生成链维护**：Zod → OpenAPI → 客户端；CI 必须校验 drift，否则契约会退化。
- **REST 的过度/不足获取**：本产品资源小，不构成问题；不要为此引入 GraphQL。
- **影响范围**：`packages/contracts`、`apps/api/src/http`、`apps/web/src/api`、契约测试；数据模型需按契约的枚举与状态设计。

### 验收方式

- OpenAPI 覆盖第 7 节全部端点与错误码；用 schemathesis 或等价工具做契约测试（**待验证工具选型**）。
- 生成客户端能在 `apps/web` 编译，且 CI 对 `openapi.json` 做 `git diff --exit-code`。
- 每个错误码至少一个集成测试；客户端对未知 `code` 有兜底。
- AC-18～AC-24 的语义在契约测试中逐条覆盖，不依赖手工点页面。

## 7. 接口契约明细

### 7.1 通用约定

| 项 | 约定 |
|---|---|
| Base path | `/api/v1` |
| 编码 | `application/json; charset=utf-8` |
| ID | 不透明字符串，客户端不得解析；种子用稳定 ID（如 `ing_tomato`、`recipe_tomato_egg`），用户创建用 UUID |
| 日期 | `YYYY-MM-DD`，无时区；「今天」由服务端按 `Asia/Shanghai` 计算 |
| 时间戳 | RFC3339，带 `+08:00` 偏移 |
| 数量 | JSON number，0～9999，必须是 0.5 的整数倍，最多 1 位小数；服务端拒绝其他值 |
| 单位 | 1～5 个字符；不做换算，库存单位与菜谱单位各记各的 |
| 份数 | `0.5`、`1`、`1.5`、`2`；`1` 表示按菜谱基准 2 人份的用量 |
| PATCH 语义 | 缺省字段 = 不改；显式 `null` = 清空（仅可空字段）；未知字段 = 400 |
| 列表 | 默认返回全部匹配项；`limit` 可选，最大 200；v0.1 不做游标分页 |
| 鉴权 | v0.1 无；默认只监听 `127.0.0.1`，同源部署，无 CORS |
| 请求追踪 | 响应头 `X-Request-Id`；错误体带同一 `requestId` |

**成功响应**：单资源直接返回对象；列表返回 `{ items, total }`；创建返回 201 + 资源；删除返回 204。

**错误响应**：统一为 `{ error: { code, message, details?, requestId } }`。`message` 是可直接展示的中文；`code` 稳定、英文大写下划线；`details` 是结构化补充，客户端不得依赖其文案。

### 7.2 枚举与中文映射

| 契约值 | 中文 | 用于 |
|---|---|---|
| `breakfast` / `lunch` / `dinner` / `snack` | 早餐 / 午餐 / 晚餐 / 加餐 | `Meal` |
| `fridge` / `freezer` / `pantry` | 冷藏 / 冷冻 / 常温 | `Location` |
| `vegetable` / `meat_egg` / `seafood` / `soy` / `staple` / `seasoning` / `other` | 蔬菜 / 肉蛋 / 水产 / 豆制品 / 主食 / 调料 / 其他 | `IngredientCategory` |
| `meat` / `vegetable` / `soup` / `staple` / `other` | 荤菜 / 素菜 / 汤羹 / 主食 / 其他 | `RecipeCategory` |
| `main` / `aux` / `seasoning` | 主料 / 辅料 / 调料 | `IngredientRole` |
| `recipe` / `custom` | 菜谱 / 自定义 | `MenuItemKind` |
| `planned` / `done` | 计划中 / 已做 | `MenuItemStatus` |
| `expired` / `soon` / `fresh` / `none` | 已过期 / 临期 / 正常 / 无到期日 | `ExpiryStatus` |
| `ok` / `insufficient` / `missing` / `unit_mismatch` | 可扣 / 不足 / 缺 / 需手动确认 | `DeductionLineStatus` |
| `pending` / `deducted` / `none` | 待扣 / 已扣 / 不扣 | `StockImpact` |
| `empty` / `planned` / `done` | 未排 / 计划中 / 已做 | `MenuCompleteness` |

`vegetable`、`staple`、`other` 在食材分类与菜谱分类中同名但属于不同枚举，客户端按字段语境处理。

### 7.3 公共对象

**`IngredientView`**

- `id` string；`name` string；`aliases` string[]；`category` IngredientCategory；`defaultUnit` string；`source` `builtin|custom`。

**`InventoryItemView`**

- `id`、`ingredient`（`{ id, name, category }`）、`quantity`、`unit`、`location`、`addedOn`、`expiresOn`（可空）、`note`、`expiryStatus`、`daysUntilExpiry`（可空，负数表示已过期）、`updatedAt`。

**`RecipeSummary`**

- `id`、`name`、`category`、`durationMinutes`（可空）、`baseServings`（固定 2）、`mainIngredientCount`。

**`RecipeDetail`**

- `RecipeSummary` 全部字段，加 `ingredients`：`[{ ingredientId, displayName, quantity, unit, role }]`；`steps`：`[{ seq, text }]`，`seq` 从 1 开始；`source` 固定 `builtin`。

**`MenuItemView`**

- `id`、`menuId`、`date`、`meal`、`kind`、`recipe`（`{ id, name }` 或 null）、`customName`（可空）、`servings`、`status`、`doneAt`（可空）、`stockImpact`、`deductionSummary`（可空，`{ lineCount, appliedAt }`）。

`stockImpact` 的口径：服务端在 `complete` 时记录 `completionMode`（`deduct` 或 `mark_only`），`stockImpact` 由其推导：`planned` 的菜谱条目为 `pending`；`done` 且 `completionMode=deduct` 为 `deducted`；`done` 且 `completionMode=mark_only` 或 `kind=custom` 为 `none`。全部缺料时仍为 `deducted`，但 `lineCount=0`。

**`DeductionLine`**

- `ingredientId`、`displayName`、`role`（`main|aux`）、`requiredQuantity`、`unit`、`inventoryItemId`（可空）、`beforeQuantity`（可空）、`afterQuantity`（可空）、`status`、`note`（可空）。

**`Error`**

- `error.code`、`error.message`、`error.details`（可空对象）、`error.requestId`。

### 7.4 食材与库存

| 方法与路径 | 用途 | 请求契约 | 响应契约 | 主要错误 |
|---|---|---|---|---|
| `GET /ingredients` | 食材选择器/搜索 | `q`（名称或别名模糊匹配）、`category`、`limit` | `{ items: IngredientView[], total }` | 400 |
| `POST /ingredients` | 新建自定义食材 | `{ name, aliases?, category, defaultUnit }` | 201 `IngredientView` | 400、409 `INGREDIENT_TERM_CONFLICT` |
| `GET /ingredients/{id}` | 食材详情 | — | `IngredientView` | 404 |
| `GET /inventory` | 在库列表 | `q`、`category`、`location`、`expiryStatus`、`limit` | `{ items: InventoryItemView[], totalInStock, filteredCount }` | 400 |
| `POST /inventory` | 新增库存条目 | `{ ingredientId, quantity, unit, location, addedOn?, expiresOn?, note? }` | 201 `InventoryItemView` | 400、404、409 `INVENTORY_ITEM_EXISTS` |
| `PATCH /inventory/{id}` | 改数量/单位/位置/日期/备注 | `{ quantity?, unit?, location?, addedOn?, expiresOn?, note?, expectedUpdatedAt? }` | 200 `InventoryItemView`；数量为 0 时 `{ depleted: true, item }` | 400、404、409 `STALE_WRITE` |
| `DELETE /inventory/{id}` | 手动删除 | — | 204（不存在也 204） | — |

**库存契约要点**

- 字段约束按 PRD 5.1/5.2 执行：食材 `name` 1～20 字、`aliases` 0～5 个且每个 1～20 字、`defaultUnit` 1～5 字；库存 `quantity` 0～9999、0.5 步长、最多 1 位小数，`unit` 1～5 字，`note` 0～50 字。
- v0.1 食材只支持「创建自定义食材 + 查询」，不提供改/删；内置食材只读。自定义食材建错时只能新增正确条目，不能改名（改名会牵动库存与菜谱绑定，留到 v0.2）。
- `POST /inventory` 的 `quantity` 必须 > 0（0 只通过 `PATCH` 归零）；`addedOn` 默认今天且不得晚于今天；`expiresOn` 不得早于 `addedOn`。
- `GET /inventory` 默认排序由服务端保证：`expired → soon → fresh → none`；同组按 `addedOn` 倒序；`totalInStock` 是**未过滤**的在库条数，`filteredCount` 是当前结果数。
- 搜索 `q` 是展示用模糊匹配（名称/别名包含即可）；**推荐匹配禁止子串**，两者口径不同，不能复用同一个匹配函数。
- `POST /inventory` 命中「在库已存在」→ 409，`details.inventoryItemId` 指向既有条目，前端转入数量编辑；命中「已耗尽的历史行」→ 复用该行并返回 201（不产生第二条）。
- `PATCH` 不允许改 `ingredientId`（400 `IMMUTABLE_FIELD`）；`quantity=0` 是合法输入，表示耗尽。
- `expectedUpdatedAt` 可选：若与当前值不一致且请求体与当前状态不同，返回 409 `STALE_WRITE`；若请求体与当前状态完全相同，视为幂等重放，返回 200。
- `DELETE` 是硬删除；已产生的扣减账本保留，但 `inventoryItemId` 置空；之后撤销该扣减时跳过该行（见 7.7）。

### 7.5 菜谱与推荐

| 方法与路径 | 用途 | 请求契约 | 响应契约 | 主要错误 |
|---|---|---|---|---|
| `GET /recipes` | 菜谱库列表 | `q`、`category`、`limit` | `{ items: RecipeSummary[], total }` | 400 |
| `GET /recipes/{id}` | 菜谱详情 | — | `RecipeDetail` | 404 |
| `GET /recommendations` | 用现有食材找菜 | `onlyCookable?`（默认 false）、`limit?` | `RecommendationResponse` | 400 |

`RecommendationResponse`：

- `inventoryItemCount`：参与匹配的在库条目数（数量 > 0）。
- `generatedAt`：服务端时间戳。
- `groups`：有序数组，元素为 `{ key: "cookable"|"missing", title, items: RecommendationItem[] }`；`onlyCookable=true` 时不返回 `missing` 组。
- `fallback`：有食材但「可做」为 0 时为 true，`missing` 组只给缺料最少的 5 道。
- `emptyReason`：库存为空时为 `INVENTORY_EMPTY`，否则为 null。

`RecommendationItem`：

- `recipe`：`RecipeSummary`。
- `status`：`cookable|missing`。
- `missingMainIngredients`：`[{ ingredientId, name }]`，只统计主料。
- `matchedMainCount`、`mainCount`：用于展示「2/3」与排序解释。
- `missingCount`：`missingMainIngredients.length`。

**推荐契约要点**

- 菜谱是只读参考数据，字段约束按 PRD 5.3：`name` 1～20 字、`baseServings` 固定 2、`durationMinutes` 1～240 或空、`steps` 3～20 步且每步 1～200 字；用料 `quantity` > 0、0.5 步长、`unit` 1～5 字。v0.1 不提供菜谱写接口。
- 别名在食材写入/种子导入时归一为同一个 `ingredientId`；推荐只比较 ID，**禁止字符串包含匹配**。
- 排序由服务端一次确定，客户端不得重排：可做在前；缺料组按 `missingCount` 升序；同缺料数按 `matchedMainCount` 降序；仍相同按菜名排序键升序；最终以 `id` 兜底，保证全序。
- 菜名排序键在种子/写入时持久化（拼音或字典序），不依赖运行环境 ICU；避免不同机器排序不一致（**待验证**目标运行环境的排序行为）。
- 不使用缓存；每次请求基于当前在库快照重新计算。
- 库存只有调料、没有任何主料时，`fallback=true`，返回缺料最少的 5 道；不返回空白页。

### 7.6 菜单

| 方法与路径 | 用途 | 请求契约 | 响应契约 | 主要错误 |
|---|---|---|---|---|
| `GET /menus/{date}` | 某天四餐菜单 | — | `MenuDayView` | 400 |
| `GET /menus?from=&to=` | 日期区间菜单（未来 7 天） | `from`、`to`，跨度 ≤ 31 天 | `{ days: MenuDayView[] }` | 400 |
| `POST /menus/{date}/{meal}/items` | 加菜 | `{ kind, recipeId?, customName?, servings }` | 201 `MenuItemView` | 400、404、409 `MENU_ITEM_DUPLICATE` |
| `PATCH /menu-items/{id}` | 改份数 | `{ servings }` | 200 `MenuItemView` | 400、404、409 `MENU_ITEM_DONE` |
| `DELETE /menu-items/{id}` | 移除条目 | — | 204（不存在也 204） | 409 `MENU_ITEM_DONE` |

`MenuDayView`：

- `date`；`meals`：固定 4 项，顺序为早餐/午餐/晚餐/加餐，每项 `{ meal, menuId（可空）, completeness, items: MenuItemView[] }`；`completeness` 由条目推导，不单独存储。

**菜单契约要点**

- `POST` 时若该「日期 + 餐次」的 `Menu` 不存在，服务端在同一事务内创建；调用方不需要先建菜单。
- `kind=recipe`：`recipeId` 必填，`customName` 必须为空；`kind=custom`：`customName` 必填 1～20 字，`recipeId` 必须为空。
- 同一餐次同一 `recipeId` 只允许一条；同一餐次同一自定义菜名（归一化后）也只允许一条。重复返回 409，`details.menuItemId` 指向既有条目。
- `servings` 只允许 `0.5/1/1.5/2`；其他值 400。
- 已做条目对 `PATCH`/`DELETE` 返回 409 `MENU_ITEM_DONE`；必须先 `undo` 再改/删。这是本文对 PRD「已做要先撤销再移除」的契约化，**待产品确认**是否允许改已做条目的份数。
- `custom` 条目 `stockImpact="none"`，标记已做不产生库存变化。

### 7.7 扣减

| 方法与路径 | 用途 | 请求契约 | 响应契约 | 主要错误 |
|---|---|---|---|---|
| `POST /menu-items/{id}/deduction-preview` | 扣减预览，不写库 | `{ servings? }` | `DeductionPreview` | 400、404、409 `MENU_ITEM_DONE` |
| `POST /menu-items/{id}/complete` | 确认已做/扣减 | `{ mode: "deduct" 或 "mark_only", overrides?, previewedAt? }` | `CompleteResult` | 400、404、409、422 `DEDUCTION_OVERRIDE_INVALID`、503 `DB_BUSY` |
| `POST /menu-items/{id}/undo` | 撤销已做/回补 | — | `UndoResult` | 404、503 `DB_BUSY` |

`DeductionPreview`：

- `lines`：`DeductionLine[]`，只含主料/辅料；调料不出现在扣减行里。
- `excludedSeasonings`：`[{ ingredientId, displayName, quantity, unit }]`，仅用于说明「调料不扣」。
- `summary`：`{ deductibleCount, insufficientCount, missingCount, unitMismatchCount }`。
- `canComplete`：`recipe` 条目恒为 true（缺料/单位不一致不阻止确认，只是那几行不自动扣）；`custom` 条目没有预览，返回 400。
- 请求里的 `servings?` 是 what-if 参数：传了就按该份数预览，不传按菜单项当前份数；预览不持久化。

`CompleteResult`：

- `item`：更新后的 `MenuItemView`。
- `deduction`：`{ appliedAt, lines: DeductionLine[], overridesApplied: number }`；`mark_only` 时 `lines` 为空。
- `replayed`：true 表示该条目此前已完成，本次未产生任何副作用。
- `changedSincePreview`：请求带 `previewedAt` 且参与扣减的库存条目在该时间后有更新时为 true；服务端仍按当前值执行，响应里的 `lines` 是实际结果。

`UndoResult`：

- `item`：回到 `planned` 的 `MenuItemView`。
- `restored`：`[{ ingredientId, amount, unit, inventoryItemId, capped? }]`；`capped=true` 表示回补后超过 9999，已按上限截断。
- `skipped`：`[{ ingredientId, reason: "TARGET_DELETED"|"TARGET_MISSING" }]`。
- `replayed`：true 表示此前已撤销，本次无副作用。

**扣减契约要点**

- 扣减范围：主料 + 辅料；调料不扣。
- 扣减量 = 菜谱用量 × 菜单项份数；份数 `1` = 基准 2 人份的用量。
- 单位不一致：状态 `unit_mismatch`，默认不扣；`overrides` 可给该行提供**库存单位**下的数量，服务端校验单位必须与库存一致，否则 422。
- `overrides` 的结构是 `[{ ingredientId, quantity, unit }]`；只允许指向 `unit_mismatch` 行。指向其他状态的行、单位不一致、数量非 0.5 步长 → 422 `DEDUCTION_OVERRIDE_INVALID`。
- 库存没有该食材：状态 `missing`，不扣、不报错，不允许 override（没有目标库存行）。
- 库存不足：状态 `insufficient`，扣到 0，不出现负数；扣后为 0 的条目标记耗尽。
- `mark_only`：只改菜单状态，不写库存、不写扣减账本（`deduction` 为空）；撤销时库存不变。
- 已做幂等：同一菜单项重复 `complete` 返回 200、`replayed=true`，不重复扣；已做状态下 `mode` 不可切换，直到 `undo`。
- 撤销是**相对回补**：按账本记录的 `amount` 加回，而不是把库存设回 `beforeQuantity`。这样不会覆盖扣减之后用户的手动修改；没有手动修改时，结果与 AC-23 的「回补到扣前」一致。
- 回补后若超过 9999，按 9999 截断并在该行标 `capped=true`；不因溢出失败。
- 目标库存行已被手动删除：撤销跳过该行并在 `skipped` 说明，不重建、不报错；这是「不影响之后的手动修改」的落地口径。
- 预览只读，不预留库存；确认时服务端重新计算，预览与确认之间库存变化不阻塞完成，但会通过 `changedSincePreview` 告知。
- `custom` 条目没有菜谱，`deduction-preview` 返回 400 `CUSTOM_ITEM_NOT_DEDUCTIBLE`；`complete` 只允许 `mode="mark_only"`，传 `deduct` 返回同一错误。撤销时 `restored=[]`。
- `undo` 对 `planned` 条目是幂等的：返回 200、`replayed=true`、`restored=[]`、`skipped=[]`，不改任何数据；不返回 409。

### 7.8 错误码

| HTTP | code | 触发 | `details` |
|---|---|---|---|
| 400 | `VALIDATION_FAILED` | 字段缺失、类型/枚举/范围/步长不合法、未知字段 | `{ fields: [{ path, rule }] }` |
| 400 | `IMMUTABLE_FIELD` | 试图修改不可变字段（库存的 `ingredientId`） | `{ field }` |
| 400 | `CUSTOM_ITEM_NOT_DEDUCTIBLE` | 对 `custom` 菜单项做扣减预览或 `mode=deduct` | `{ menuItemId }` |
| 404 | `INGREDIENT_NOT_FOUND` | 食材不存在 | `{ id }` |
| 404 | `INVENTORY_ITEM_NOT_FOUND` | 库存条目不存在 | `{ id }` |
| 404 | `RECIPE_NOT_FOUND` | 菜谱不存在 | `{ id }` |
| 404 | `MENU_ITEM_NOT_FOUND` | 菜单项不存在 | `{ id }` |
| 409 | `INGREDIENT_TERM_CONFLICT` | 名称/别名与其他食材冲突 | `{ term, ingredientId }` |
| 409 | `INVENTORY_ITEM_EXISTS` | 该食材已有在库条目 | `{ inventoryItemId }` |
| 409 | `MENU_ITEM_DUPLICATE` | 同餐次同菜/同名自定义菜已存在 | `{ menuItemId }` |
| 409 | `MENU_ITEM_DONE` | 对已做条目做改/删/预览 | `{ menuItemId, status }` |
| 409 | `STALE_WRITE` | `expectedUpdatedAt` 与当前不一致且内容不同 | `{ currentUpdatedAt }` |
| 422 | `DEDUCTION_OVERRIDE_INVALID` | override 指向不存在的行/单位不匹配/数量非法 | `{ ingredientId, reason }` |
| 429 | `RATE_LIMITED` | 预留：远程部署时由网关返回 | `{ retryAfterSeconds }` |
| 500 | `INTERNAL_ERROR` | 未预期异常 | `{ requestId }` |
| 503 | `DB_BUSY` | SQLite 写锁超时 | `{ retryAfterSeconds }` |

约定：

- 客户端必须能处理未知 `code`，按 HTTP 状态与 `message` 兜底。
- 新增错误码是兼容变更；修改既有 `code` 的含义是破坏性变更，需升 v2。
- 业务错误不使用 200 包裹；成功就是 2xx。

### 7.9 幂等

| 用例 | 重复调用的结果 | 机制 |
|---|---|---|
| `complete` 已做条目 | 200，`replayed=true`，库存不变 | 菜单状态 + 账本唯一约束（每个菜单项最多一条有效账本） |
| `undo` 已撤销或未做条目 | 200，`replayed=true`，库存不变 | 状态已是 `planned`；有效账本不存在 |
| `PATCH /inventory/{id}` 相同内容 | 200 | 内容与当前一致时忽略 `expectedUpdatedAt` |
| `PATCH /inventory/{id}` 不同内容 + 过期版本 | 409 `STALE_WRITE` | 乐观并发 |
| `POST /inventory` 在库重复 | 409，返回既有 ID | 数据库唯一约束 `inventory_item.ingredient_id` |
| `POST /inventory` 已耗尽重复 | 201，复用历史行 | 唯一约束 + 耗尽标记 |
| `POST /menus/.../items` 重复 | 409，返回既有 ID | 部分唯一索引 |
| `DELETE` 库存/菜单项 | 204（不存在也 204） | 删除幂等 |

前端建议：按钮点击后立即禁用并等待响应；409 视为「已经发生」，刷新而不是重试；网络超时用同一请求重试，依赖上述语义。

### 7.10 事务边界

| 用例 | 事务范围 | 隔离/锁 | 失败语义 |
|---|---|---|---|
| 加菜单项 | 必要时创建 `menu` + 插入 `menu_item` + 唯一约束检查 | 单写事务 | 任一步失败全部回滚，不留下空菜单 |
| 确认扣减 | 读菜单项/菜谱/库存 → 写账本 → 改库存多行 → 改菜单状态 | SQLite 立即写事务（写锁） | 任一步失败全部回滚；库存不变、状态不变、无账本 |
| 撤销 | 读有效账本 → 逐行加回库存 → 标记账本撤销 → 菜单回 `planned` | SQLite 立即写事务 | 任一步失败全部回滚；已跳过的行只是业务结果，不是失败 |
| 单条库存修改 | 更新一行 + 耗尽标记 | 单写事务 | 失败不改 |
| 种子导入 | 每个 fixture 一个事务 | 单写事务 | 失败回滚该 fixture；已成功的保留，可重放 |
| 推荐 | 只读一致性快照 | 读事务 | 不写，无回滚 |

补充：

- 扣减/撤销的事务上下文由 `deduction` 创建并传给 `menu`/`inventory` 命令；被编排调用时模块不得自行开启事务，否则会出现嵌套/部分提交。
- `menu`/`inventory` 的命令在独立调用时各自开短事务；是否复用外部事务由调用方注入，不靠全局状态判断。
- SQLite 开启 WAL 与 `busy_timeout`；写锁超时返回 503 `DB_BUSY`，客户端可重试一次。
- 单进程部署；多进程同时写同一 SQLite 文件不在 v0.1 支持范围。

### 7.11 状态机

**菜单项**

```mermaid
stateDiagram-v2
    [*] --> 计划中: 加入菜单
    计划中 --> 已做: complete（扣减或仅标记）
    已做 --> 计划中: undo
    计划中 --> [*]: 移除
    已做 --> [*]: 先 undo 再移除
```

**库存条目**

| 状态 | 进入条件 | 是否出现在在库列表 | 可执行动作 |
|---|---|---|---|
| 在库 | 新建/回补，数量 > 0 | 是 | 改数量、改属性、删除、参与推荐、被扣减 |
| 已耗尽 | 数量减到 0 | 否 | 回补/重新入库、删除；不参与推荐 |
| 已删除 | 手动删除 | 否 | 不可恢复；账本保留但引用置空 |

菜单完成度是派生值：无条目 = `empty`；全部 `done` = `done`；其余 = `planned`。不存 `menu.status`。

### 7.12 契约版本与生成

- OpenAPI 文件由 `packages/contracts` 生成，提交到仓库；CI 重新生成并检查无 diff。
- 前端客户端由 OpenAPI 生成，禁止手写重复类型；生成物不手改。
- 新增可选字段、增加枚举值（客户端需容忍未知值）、新增端点 = 兼容变更。
- 删除字段、改字段含义、改错误码语义、改状态迁移 = 破坏性变更，升 `/api/v2`。
- 契约测试至少覆盖：所有端点 2xx、主要 4xx、错误体结构、幂等重放。

### 7.13 系统端点

| 方法与路径 | 用途 | 响应契约 | 主要错误 |
|---|---|---|---|
| `GET /health` | 存活与依赖检查 | `{ status: "ok" 或 "degraded", db: "ok" 或 "error", schemaVersion, seedVersion }` | 503（degraded 时） |

`/health` 不放在 `/api/v1` 下，避免版本升级影响探活；它不返回任何业务数据。

## 8. 数据模型

### 8.1 聚合与主键

| 聚合根 | 子对象 | 主键 | 说明 |
|---|---|---|---|
| `Ingredient` | `IngredientTerm`（名称/别名） | `ingredient.id` | 名称与别名全局唯一；术语归一后入 `ingredient_term` |
| `InventoryItem` | 无 | `inventory_item.id` | 一种食材最多一条在库记录；耗尽行保留为墓碑 |
| `Recipe` | `RecipeIngredient`、`RecipeStep` | `recipe.id` | 只读参考数据；基准份数固定 2 |
| `Menu` | `MenuItem` | `menu.id` | 日期 + 餐次唯一；菜单本身不存状态 |
| `MenuItem` | `MenuItemDeduction` | `menu_item.id` | 状态与扣减账本；账本记录每次扣减/撤销 |

主键统一用字符串（种子稳定 slug，用户创建 UUID），不用自增整数：便于种子幂等、未来多端合并、迁移到 PostgreSQL。

### 8.2 逻辑表

> 以下是逻辑模型，不是 DDL；字段名用于对齐契约与讨论，最终类型由迁移文件决定。

| 表 | 关键字段 | 关键约束/索引 |
|---|---|---|
| `ingredient` | `id`、`name`、`category`、`default_unit`、`source`、`created_at`、`updated_at` | `source in (builtin, custom)`；名称唯一性由 `ingredient_term` 保证 |
| `ingredient_term` | `id`、`ingredient_id`、`term`、`term_normalized`、`kind`（name/alias） | `unique(term_normalized)`；`index(ingredient_id)` |
| `inventory_item` | `id`、`ingredient_id`、`quantity`、`unit`、`location`、`added_on`、`expires_on`、`note`、`depleted_at`、`updated_at` | `unique(ingredient_id)`；`check(quantity >= 0 and quantity <= 9999)`；`check(expires_on is null or expires_on >= added_on)` |
| `recipe` | `id`、`name`、`category`、`base_servings`、`duration_minutes`、`source`、`name_sort_key` | `unique(name)`；`check(base_servings = 2)`；`index(category)` |
| `recipe_ingredient` | `id`、`recipe_id`、`ingredient_id`、`display_name`、`quantity`、`unit`、`role` | `unique(recipe_id, ingredient_id, role)`；`check(quantity > 0)` |
| `recipe_step` | `recipe_id`、`seq`、`text` | `primary key(recipe_id, seq)`；`check(seq between 1 and 20)` |
| `menu` | `id`、`date`、`meal` | `unique(date, meal)` |
| `menu_item` | `id`、`menu_id`、`kind`、`recipe_id`、`custom_name`、`custom_name_normalized`、`servings`、`status`、`completion_mode`、`done_at`、`created_at` | `check(kind in (recipe, custom))`；`check(servings in (0.5,1,1.5,2))`；`check(completion_mode is null or completion_mode in (deduct, mark_only))`；部分唯一 `(menu_id, recipe_id) where recipe_id is not null`；部分唯一 `(menu_id, custom_name_normalized) where kind='custom'` |
| `menu_item_deduction` | `id`、`menu_item_id`、`inventory_item_id`、`ingredient_id`、`amount`、`unit`、`quantity_before`、`mode`、`applied_at`、`undone_at` | 部分唯一 `(menu_item_id) where undone_at is null`；`index(menu_item_id)` |
| `schema_migration` | `version`、`applied_at` | 主键 `version` |
| `seed_meta` | `seed_key`、`version`、`content_hash`、`applied_at` | 主键 `seed_key` |

`menu_item_deduction` 就是 PRD 5.4 中 `MenuItem.deduction` 的落地：契约上按数组返回，存储上按行保存，便于撤销时逐行处理与审计。

### 8.3 约束与派生

- **一种食材一条在库记录**：`inventory_item.ingredient_id` 唯一。耗尽后不物理删除，置 `depleted_at`；再次入库复用该行，清空 `depleted_at` 并重置字段。手动删除才物理删除。
- **菜单项类型与字段互斥**：`kind=recipe` 必须有 `recipe_id` 且 `custom_name` 为空；`kind=custom` 必须有 `custom_name` 且 `recipe_id` 为空；`status` 只能是 `planned/done`；由检查约束保证，不能只靠应用层。
- **名称/别名全局唯一**：所有名称与别名写入 `ingredient_term`，`term_normalized` 唯一。归一规则：NFKC、去首尾空格、英文小写；中文不做繁简转换（**待验证**是否需要「西红柿/番茄」之外的繁简归一）。
- **临期/过期是派生值**：`expiryStatus` 与 `daysUntilExpiry` 不落库，查询时按 `Asia/Shanghai` 的今天计算；`到期日 - 今天 ∈ [0,3]` 为 `soon`，`< 0` 为 `expired`，无到期日为 `none`。
- **菜单完成度是派生值**：不存 `menu.status`；按条目状态聚合。
- **完成方式要落库**：`completion_mode` 在 `complete` 时写入（`deduct`/`mark_only`），撤销时清空；`stockImpact` 由它和 `kind` 推导，不能只靠「有没有账本行」判断（全部缺料时账本可能为空）。
- **库存数量是权威值**：扣减只在事务内改；金额类字段不存在，避免精度问题。
- **菜谱只读**：`recipe.source` 固定 `builtin`；v0.1 不提供写接口，数据库层也不给应用写权限之外的入口。
- **别名归一到 ID**：推荐/扣减只比较 `ingredient_id`；字符串匹配只用于展示搜索。

### 8.4 迁移

- 迁移文件只前进、按版本号排序、启动时在事务内依次执行；失败则拒绝启动，避免半迁移。
- 已发布的迁移不修改；修复用新迁移。
- SQLite 改约束通常需要「建新表 → 拷数据 → 换名」；迁移脚本要显式处理外键与索引，先在备份上演练。
- 迁移前自动备份数据文件（或要求运维先备份）；备份失败则中止迁移。
- 数据量小，允许短暂停机；不做在线迁移。
- 若未来换 PostgreSQL：保持逻辑模型与 ID 策略不变；避免 SQLite 特有 SQL（如 `INSERT OR REPLACE` 的语义差异），把方言差异收在 infrastructure 层。

### 8.5 种子数据

- 来源：`apps/api/seed/ingredients.json`（≥ 60 种，含别名）、`apps/api/seed/recipes.json`（≥ 20 道）。
- 稳定 ID：`ing_tomato`、`recipe_tomato_egg` 这类 slug；种子内容变更时 ID 不变，靠 `content_hash` 判断是否需要更新。
- 幂等：按 `seed_key` + `content_hash` 判断；已应用且未变更则跳过；变更则在一个事务内 upsert。
- 只读：种子菜谱不提供写接口；`source=builtin` 的食材不允许删除/改名（v0.1 无接口）。
- 不覆盖用户数据：只更新 `source=builtin` 的行；自定义食材、库存、菜单、账本一律不动。
- 校验（启动/CI 都跑）：
  - 食材 ≥ 60，名称/别名全局无冲突。
  - 菜谱 ≥ 20；每道主料 ≥ 2 种、步骤 3～20；主料覆盖蛋类、猪肉、鸡肉、鱼虾、豆制品、叶菜、根茎、主食 8 类，每类 ≥ 1 道。
  - 每道菜的用料都能绑定到内置食材（`ingredient_id` 存在）。
  - AC 前置数据「番茄炒蛋」精确为：番茄 2 个、鸡蛋 3 个、葱 10 克、盐 2 克（盐为调料）。
- 版权：菜谱步骤与用量必须是原创或已授权文本；来源与授权情况**待产品确认**，不能直接抓取第三方站点。

### 8.6 待确认：数量归零后的墓碑行

PRD F4 写「数量减到 0 时，条目自动从在库列表移出」「不保留 0 数量的条目」；AC-23 要求撤销后回补到扣前数值。如果物理删除归零行，撤销时就缺少 `location`、`addedOn`、`expiresOn` 等字段，无法完整恢复。

本文的选择是：**归零不物理删除，置 `depleted_at` 并从在库视图隐藏；手动删除才物理删除。** 用户看到的行为与 F4 一致（列表消失、条数减一、搜索无结果），但数据库保留墓碑，撤销可以精确恢复。

> **待确认 Q-ARCH-1**：产品是否接受「视图层不保留、存储层保留墓碑」？如果要求物理删除，则撤销在「扣减导致归零」场景只能恢复数量，无法恢复位置/到期日，需要产品明确降级口径。建议按本文墓碑方案执行。

## 9. 部署、运维与安全

### 9.1 进程与端口

- 生产：一个 Node 进程，监听 `127.0.0.1:3000`（可配置）；同源提供 `/` 静态前端与 `/api/v1`。
- 开发：API 与 Vite dev server 分开，Vite 代理 `/api` 到本地 API；仅开发环境允许 CORS 到 `http://localhost:5173`。
- 数据文件：`LXXCOOK_DB_PATH`，默认 `./data/lxx-cook.sqlite`；WAL 会产生 `-wal`/`-shm` 文件，备份时要一起处理。
- 不要求 Docker；如使用，数据目录挂 volume，且只运行一个副本。

### 9.2 启动顺序

1. 读取配置，校验数据目录可写。
2. 打开 SQLite，设置 WAL、`busy_timeout`、外键约束。
3. 执行待应用迁移；失败即退出。
4. 校验种子 fixture；按 `content_hash` 幂等导入；失败即退出。
5. 注册路由与静态文件，开始监听。
6. 健康检查 `GET /health` 返回 `{ status, schemaVersion, seedVersion, db }`。

### 9.3 备份与恢复

- 备份：使用 SQLite 在线备份能力（或先 checkpoint 再复制），不要直接复制正在写入的库文件；备份产物带时间戳。
- 恢复：停止进程 → 替换数据文件（含 `-wal`/`-shm` 清理）→ 启动 → 健康检查 → 抽查库存与菜单。
- 保留策略：至少保留最近 7 份；备份文件可能含个人饮食数据，不放公共云盘。
- 迁移前强制备份；备份失败不迁移。

### 9.4 安全

- **无鉴权是 v0.1 的明确边界**：默认只绑定回环地址；不得直接暴露到公网。需要远程访问时，必须加 TLS + 鉴权（反向代理 Basic Auth/OAuth，或应用内会话），并补 CSRF 防护（若用 Cookie）。
- 输入校验全部在服务端 schema 层执行；数据库访问参数化；前端输出由 React 转义。
- 不在仓库提交 `.env`、数据库文件、备份文件；`.gitignore` 已覆盖 `.env*`，需补充 `data/` 与 `*.sqlite*`。
- 日志不记录完整请求体中的个人信息；单用户场景也要避免把备注等写入长期日志。
- 依赖审计：CI 跑依赖漏洞扫描；原生模块升级先在目标平台验证。

### 9.5 可观测性

- 结构化日志：时间、级别、`requestId`、方法、路径、状态码、耗时；错误带 `code`。
- 健康检查含数据库连通与 schema/seed 版本。
- v0.1 不引入 APM/指标系统；本地排障以日志 + 数据文件为准。

## 10. 演进路线

| 触发条件 | 演进动作 | 不需要动的部分 |
|---|---|---|
| 需要远程访问 | 加 TLS + 鉴权（反向代理或应用内），绑定地址改为内网/回环 + 代理 | 领域层、契约（加 401/403 语义） |
| 第二个人使用 / 多用户 | 加 `user_id`/租户维度、鉴权、权限；SQLite 换 PostgreSQL | 推荐/扣减纯函数；契约加用户上下文 |
| 多端同步 | 服务端已是权威；前端可加 PWA；冲突用版本号/`updatedAt` | API 资源模型 |
| 自定义菜谱（Q2） | `recipe` 加写接口与 `source=custom`；种子校验区分来源 | 推荐匹配逻辑 |
| 营养/热量分析 | 食材与菜谱用料加营养字段；可能引入外部数据源 | 库存/菜单主流程 |
| 推荐变重（ML/外部服务） | 保持 `GET /recommendations` 契约，后端换实现或拆服务 | 前端、菜单、扣减 |
| 数据量/并发超出 SQLite | 换 PostgreSQL；仓储接口不变；迁移脚本重写 | 领域层、契约 |
| 移动端 | 复用 `/api/v1`；前端重写 | 后端与契约 |

演进原则：**先保持契约，再换实现。** 任何演进都不应让 AC-20～AC-26 的语义退化。

## 11. 风险与待验证

| 编号 | 风险/假设 | 影响 | 缓解/验证方式 | 状态 |
|---|---|---|---|---|
| R1 | Q1 载体未定：是否需要远程访问 | 无鉴权时不能公网暴露；部署方式不同 | 默认回环；远程前必须加鉴权；评审确认 | 待产品确认 |
| R2 | Q2 是否必须自定义菜谱 | 若必须，`recipe` 要加写模型与权限 | 架构保留 `source=custom` 扩展点；v0.1 不做 | 待产品确认 |
| R3 | Q3 是否有第二个人使用 | 单写者/无用户维度假设失效 | 加 `user_id` + PostgreSQL；当前不做 | 待产品确认 |
| R4 | 归零墓碑与 PRD「不保留 0 数量条目」字面冲突 | 撤销能否完整恢复 | 见 Q-ARCH-1；建议墓碑方案 | 待产品确认 |
| R5 | 撤销与「不影响之后手动修改」的边界 | 手动删除/改量后撤销结果不符合预期 | 采用相对回补 + `skipped`；契约已写明 | 待评审 |
| R6 | 已做条目是否允许改份数 | 契约当前禁止，产品可能想允许 | 见 7.6「待产品确认」；若要允许，改为「先 undo」或新增语义 | 待产品确认 |
| R7 | 菜谱文案版权与准确性 | 不能发布侵权/错误内容 | 原创或授权；上线前人工审；记录来源 | 待验证 |
| R8 | SQLite 原生驱动与 Node 升级兼容 | 构建/运行失败 | CI 覆盖目标平台；spike 验证；必要时换 WASM/其他驱动 | 待验证 |
| R9 | 运行环境排序规则（ICU/拼音）不一致 | 推荐顺序在不同机器不同，违反 AC-12 | 持久化 `name_sort_key`；测试固定期望顺序 | 待验证 |
| R10 | 浏览器存储驱逐（仅方案 C） | 数据丢失 | 不选 C；若改选，必须做导出/备份与实测 | 不适用 |
| R11 | 时区固定 `Asia/Shanghai`，用户跨时区 | 「今天」判断偏差 | 按 PRD A2 固定；若跨时区，改为用户配置并升契约 | 待确认 |
| R12 | 单进程故障导致不可用 | 本地使用中断 | 进程守护/手动重启；数据在文件中，恢复简单 | 可接受 |

## 12. 架构验收清单

在进入编码前，以下各项全部满足才算「架构就绪」：

| 编号 | 验收项 | 判定方式 | 责任 |
|---|---|---|---|
| A-01 | 契约覆盖 PRD 全部 F/R/M 功能 | 逐条对照第 4 节功能表，每个用户动作都有端点/字段；无孤儿动作 | 架构 + 后端 |
| A-02 | AC-01～AC-26 都有测试层归属 | 输出 AC → 单元/集成/E2E 映射表；无「只手工测」的 AC | 架构 + 测试 |
| A-03 | 扣减事务原子 | 注入失败，库存/菜单状态/账本三者不变 | 后端 |
| A-04 | 扣减与撤销幂等 | 连续两次 `complete` 只扣一次；连续两次 `undo` 只回补一次 | 后端 |
| A-05 | 推荐确定性 | 同一库存连续 100 次请求，道数、顺序、缺料标注完全一致 | 后端 |
| A-06 | 种子可复现 | 空库启动后食材 ≥ 60、菜谱 ≥ 20、覆盖 8 类；番茄炒蛋用量精确匹配 AC 前置 | 后端 |
| A-07 | 持久化 | 写入后杀进程重启，AC-26 通过 | 后端 + 测试 |
| A-08 | 迁移可重放 | 空库迁移 + 种子；重复启动不重复导入、不报错 | 后端 |
| A-09 | 模块边界 | import 检查通过；依赖图无环；无跨模块直接写表 | 架构 + 后端 |
| A-10 | 契约无 drift | CI 重新生成 OpenAPI/客户端后 `git diff --exit-code` 通过 | 后端 |
| A-11 | 安全边界 | 默认绑定 `127.0.0.1`；仓库无数据文件/密钥；远程方案有文档 | 架构 |
| A-12 | 关键 AC 的 spike | AC-20、AC-21、AC-23、AC-24、AC-26 在临时库上通过 | 后端 |

AC 与模块/测试层的建议映射：

| AC 范围 | 主要模块 | 主要测试层 |
|---|---|---|
| AC-01～AC-07 | `inventory`、`catalog` | API 集成 + E2E |
| AC-08～AC-15 | `recommendation`、`recipe` | 领域单元 + API 集成 |
| AC-16～AC-25 | `menu`、`deduction`、`inventory` | API 集成 + E2E（扣减重点） |
| AC-26 | `inventory`、`menu`、持久化 | 进程重启 E2E |

## 13. 变更记录

| 日期 | 版本 | 改了什么 | 为什么 |
|---|---|---|---|
| 2026-11-28 | v0.1 | 初稿：3 个技术栈方案与取舍、推荐方案、模块划分、目录结构、契约层接口、数据模型与验收清单 | PRD v0.1 需要第一版架构作为开发输入；Q1 由本文给出建议 |

## 9. 变更记录

- 日期：2026-11-29
- 本次定稿内容：v0.1 八份文档完成
- 下一步待办：技术栈待拍板后进入编码
