# 李笑笑厨房 · 测试基建设计（v0.1）

| 项 | 内容 |
|---|---|
| 文档 | `docs/TEST-INFRA.md` |
| 版本 | v0.2 |
| 状态 | 库存切片冒烟已落地（`pnpm smoke`，见第 11 节）；SQLite 全量回归仍是设计契约 |
| 作者 | 诸小工（测试基建） |
| 日期 | 2026-11-28 |
| 依据 | `docs/ARCHITECTURE.md` v0.1、`docs/TEST-STRATEGY.md` v0.1、`docs/TEST-CASES.md` v0.1、`docs/RUNBOOK.md` v0.1 |
| 范围 | 一键回归入口、夹具与数据工厂、外部依赖替身、数据隔离、CI 执行与产物、重试边界 |

**一句话结论**：唯一回归入口是 `pnpm verify`；默认「每个测试文件一个 SQLite 文件 + 每个用例 SAVEPOINT 回滚」，只有重开、并发、迁移、WAL 类用例升级为「每个用例一个文件」；只 fake 时钟、ID 与故障注入，不 mock SQLite、不 mock 业务结果；单元/集成/契约 **0 重试**，E2E 默认 0，仅夜间 `full` 显式开启时允许 1 次，发布 0 次；CI 只调用 `verify` 并归档报告，不另写一套编排。

## 0. 范围、依据与前提

### 0.1 本文覆盖什么

| 主题 | 本文回答 | 本文不回答 |
|---|---|---|
| 一键入口 | 命令名、参数、档位、退出码、输出契约 | 具体测试用例内容（见 `TEST-CASES.md`） |
| 夹具 | 食材/库存/菜单怎么造、怎么清、怎么断言基线 | 分层职责与覆盖率阈值（见 `TEST-STRATEGY.md`） |
| 外部依赖 | 哪些用真的、哪些 fake、fake 放在哪 | 部署与备份（见 `RUNBOOK.md`） |
| 隔离 | 独立文件 vs 事务回滚的取舍与决策 | 数据库表结构（见 `ARCHITECTURE.md` 第 8 节） |
| CI | 阶段、触发、缓存、分片、产物、门禁 | 具体 CI 平台选型（`TBD-INF-02`） |
| 重试 | 什么能重试、几次、怎么记录、怎么治理 | 缺陷分级（见 `TEST-STRATEGY.md` 第 7 节） |

### 0.2 当前状态与写法约定

- 仓库现状（v0.2）：已有 `apps/web`（Vite + React）、`apps/api`（Fastify + JSON 文件）、`contracts/openapi.yaml`、`.github/workflows/ci.yml`，以及根目录 `package.json` 与 `scripts/smoke.mjs`。
- 第 2～8 节仍是**待落地的全量契约**：`pnpm verify`、`scripts/verify.mjs`、SQLite 夹具与分片都还没有实现；不要按这些命令判断当前可跑什么。
- 当前**唯一可执行的回归入口**是第 11 节的 `pnpm smoke`：16 条库存切片用例，覆盖 `GET /health`、`GET /inventory`、`PATCH /inventory/{id}` 与前端 `/inventory` 真实浏览器渲染。
- 凡是需要代码、依赖或 CI 平台才能确定的，标 `TBD-INF-*`，集中见第 9 节，并给出默认建议。
- 文中「必须」表示落地时的硬约束；「建议」表示可以按实际情况调整，但要在变更记录说明。
- 本文不写实现代码；shell 片段只是命令约定，最终以 `scripts/verify.mjs` 的 `--help` 为准。

### 0.3 与既有文档的衔接

| 既有约定 | 出处 | 本文怎么接 |
|---|---|---|
| `pnpm test` = 单元 + 集成 + 契约 | `TEST-STRATEGY.md` 5.2 | 保留为「内层三层命令」；`verify` 是外层唯一回归入口 |
| 每个测试文件一个临时 SQLite 文件 | `TEST-STRATEGY.md` 3.3 | 采纳为默认；补充用例级 SAVEPOINT 与 `@isolated` 例外 |
| 固定「今天」= `2026-03-15` | `TEST-STRATEGY.md` 6.2 | 全文件统一为 `T0`；边界用例显式改时钟 |
| 报告落在 `test-results/` | `TEST-STRATEGY.md` 3.3、8.3 | 扩展为统一产物目录，见 6.6 |
| 种子 60 食材 / 20 菜谱、稳定 ID | `ARCHITECTURE.md` 8.5 | 工厂只读种子，最小种子用 ID 白名单派生，不另写一份 JSON |
| 种子回归档位 R0–R3 | `TEST-STRATEGY.md` 7.4 | 映射为 `smoke` / `pr` / `full` / `release` 四个档位 |
| 退出码/CI 平台未定 | 当前无 | 本文先定语义，平台映射见 6.9 |

## 1. 设计目标与约束

### 1.1 目标（按优先级）

| 编号 | 目标 | 可判定标准 |
|---|---|---|
| I1 | 一条命令跑完回归 | 开发者只记 `pnpm verify`；CI 不出现第二套编排脚本 |
| I2 | 可复现 | 同一 commit 连跑 3 次，通过/失败集合与耗时量级一致；不依赖系统时间、随机数、执行顺序、宿主机时区 |
| I3 | 失败可定位 | 控制台 10 秒内能看出「哪层、哪条、期望/实际、报告在哪」；完整证据在产物里 |
| I4 | 离线可跑 | 装完依赖后，默认套件不访问任何外网；E2E 只连本机回环 |
| I5 | 不碰产品代码 | 测试开关、故障注入、固定时钟都通过端口注入，不在产品代码里加 `if (TEST)` |
| I6 | 可增量扩展 | 新增用例只加测试文件与夹具，不改 CI、不改编排器 |

### 1.2 非目标

- 不替代 26 条 AC 的黑盒验收：`verify` 给出白盒与 E2E 证据，发布判定仍以 `TEST-CASES.md` 的 AC 全通过为准。
- 不做性能压测、兼容性矩阵、可访问性扫描；这些没有 PRD 依据，不凭空设阈值。
- 不定义覆盖率阈值与缺陷分级；沿用 `TEST-STRATEGY.md` 第 7、8 节。
- 不引入容器、测试数据库服务、云测试平台；v0.1 的 SQLite 是进程内文件，容器只会增加启动成本。

### 1.3 硬约束

1. 运行时 Node.js 22 LTS、pnpm 9（以 `package.json#packageManager` 为准），不为测试单独引入第二套包管理器。
2. 测试框架沿用架构已定的 Vitest + Fastify `inject()` + Playwright；不新增测试运行时。
3. 集成层用真实 SQLite、真实迁移、真实种子；不 mock 仓储、不 mock 数据库。
4. 不引入未说明的依赖。新增任何测试依赖必须在 PR 中写明「替代方案、体积、维护成本、为什么现有工具不够」，并经评审。
5. 不为让流水线变绿而放宽断言、删除用例、加无条件 `skip`；跳过必须有缺陷单号与到期日。

## 2. 一键回归入口

### 2.1 命令名与命令分层

| 层级 | 命令 | 谁用 | 说明 |
|---|---|---|---|
| **唯一回归入口** | `pnpm verify` | 开发者、CI | 编排预检、构建、三层测试、覆盖率、依赖边界、E2E、报告聚合 |
| 无 pnpm 环境垫片 | `./scripts/verify.sh` | 新机器、救援 | 只做 `exec node scripts/verify.mjs "$@"`，参数与退出码完全一致，不复制逻辑 |
| 内层三层 | `pnpm test` | 调试、单层排查 | 等价于 `test:unit && test:integration && test:contract`，沿用 `TEST-STRATEGY.md` 5.2 |
| 单层 | `pnpm test:unit` / `test:integration` / `test:contract` | 定位 | 不做覆盖率门禁、不聚合报告 |
| 单用例 | `pnpm verify --profile=pr --grep "AC-21"` | 定位 | 仍走同一编排器，保证环境一致 |
| E2E | `pnpm verify --profile=release --layer=e2e` | 发布前 | E2E 只在 `release` 档位默认开启 |

**为什么叫 `verify` 而不是 `test:all` 或 `make test`：**

- `test` 已经被 `TEST-STRATEGY.md` 定义为白盒三层；再加 `test:all` 会让「test 到底跑不跑 E2E」产生歧义。`verify` 的语义是「跑门禁」，包含但不等于测试。
- 不提供 `Makefile`：会形成第二套入口与第二套参数解析，且 Windows 原生环境不可用；`verify.sh` 只做垫片，不承载逻辑。
- 编排器用 `scripts/verify.mjs`（Node 内置模块，零新增依赖），不用 `scripts/verify.ts`，避免为了跑编排器再引入 `tsx`。

### 2.2 参数约定

所有参数都走「CLI > 环境变量 > 档位默认值」。未知参数、非法取值一律退出码 2，不做「猜你想传什么」。

| 参数 | 取值 | 默认 | 作用 | 约束 |
|---|---|---|---|---|
| `--profile` | `smoke` / `pr` / `full` / `release` | `pr` | 选择回归档位，决定阶段集合与重试策略 | 见 2.3 |
| `--layer` | `all` / `unit` / `integration` / `contract` / `e2e` | `all` | 只跑某一层 | 只能**缩小**档位范围，不能扩大；`e2e` 只允许 `full`/`release`；请求档位外的层退出码 2 |
| `--grep` | 正则或子串 | 空 | 按测试名过滤 | 匹配 0 条退出码 5，不静默通过 |
| `--ac` | `AC-20`，可重复 | 空 | 按追溯标签过滤，等价于 `@AC-20` | 与 `--grep` 同时给时取交集 |
| `--shard` | `i/n`，`1 ≤ i ≤ n` | 不分片 | 按测试文件稳定哈希分片 | 一个文件不拆到两个分片；`n > 1` 时报告目录必须独立 |
| `--bail` | 布尔 | 开 | 首个失败阶段后停止后续测试阶段 | 报告聚合仍执行 |
| `--no-bail` | 布尔 | — | 跑完所有阶段再汇总 | CI 默认不开，避免浪费机时 |
| `--report-dir` | 路径 | `test-results` | 产物根目录 | 不得指向仓库 `data/`；不得是 `/` 或家目录 |
| `--timeout` | 毫秒 | 档位默认 | 单阶段上限 | 超时退出码 124；不允许 0（无上限） |
| `--workers` | 正整数 | 档位默认 | 测试进程数 | E2E 固定 1；DB 测试每 worker 独立文件 |
| `--retry-e2e` | `0` / `1` | `0` | E2E 失败重试次数 | 只有 `full` 档位允许 `1`；`smoke`/`pr`/`release` 传 `1` 退出码 2 |
| `--seed` | 整数 | `20260315` | 用例顺序打乱的种子 | 仅 `full`/`release` 生效；记录在报告里 |
| `--keep-db` | 布尔 | 关 | 保留临时数据库与 WAL 文件 | 失败时默认已保留；此参数连通过也保留 |
| `--update-golden` | 布尔 | 关 | 更新黄金文件 | CI 下使用退出码 2；本地使用后必须在 PR 说明 |
| `--dry-run` | 布尔 | 关 | 只打印执行计划，不跑测试 | 退出码 0；输出计划到 `summary.json` 的 `plan` 字段 |
| `--verbose` | 布尔 | 关 | 打印每个阶段的完整命令与环境 | 不改变测试行为 |
| `--version` | — | — | 打印编排器与工具版本 | 退出码 0 |
| `--help` | — | — | 打印参数表 | 退出码 0 |

**环境变量（优先级低于 CLI）：**

| 变量 | 默认 | 作用 |
|---|---|---|
| `CI` | 空 | 为 `1` 时禁止 watch、禁止 `--update-golden`、禁止交互式更新快照 |
| `TZ` | `Asia/Shanghai` | 兜底时区；业务时钟仍由注入的 `Clock` 决定，不依赖 `TZ` |
| `LXXCOOK_DB_PATH` | 空 | 单进程/E2E 的数据库文件路径；测试内派生每文件路径 |
| `LXXCOOK_TEST_DB_DIR` | `$TMPDIR/lxx-cook-test/<runId>` | 每文件/每用例临时数据库的父目录 |
| `LXXCOOK_TEST_SEED` | `minimal` | `full` / `minimal` / `empty`，见 3.6；`full`/`release` 档位由编排器自动切 `full` |
| `LXXCOOK_TEST_NETWORK` | `off` | `off` 时出站连接守卫生效；`on` 只允许本地调试，CI 下为 `on` 退出码 2 |
| `LXXCOOK_TEST_WORKERS` | 档位默认 | 与 `--workers` 等价 |
| `LXXCOOK_TEST_REPORT_DIR` | `test-results` | 与 `--report-dir` 等价 |
| `NO_COLOR` | 空 | 为 `1` 时关闭 ANSI 颜色，便于日志检索 |
| `NODE_OPTIONS` | 空 | CI 可加 `--max-old-space-size=4096`；不得塞测试专用 hook |

### 2.3 回归档位

| 档位 | 阶段 | 重试 | 目标耗时 | 触发场景 |
|---|---|---|---|---|
| `smoke` | 预检 + 构建 + 单元核心（`@smoke`）+ 契约 drift + `/health` | 0 | ≤ 2 分钟 | 每次 push、文档-only 变更 |
| `pr` | 预检 + 构建 + 单元 + 契约 + 集成 + 覆盖率 + 依赖边界 | 0 | ≤ 10 分钟 | 每个 PR（对齐 R1，留 2 分钟余量） |
| `full` | `pr` + 全量种子校验 + 顺序打乱 + 迁移重放 + 进程重启 | 0；夜间 E2E 可显式 1 | ≤ 15 分钟（不含 E2E）；夜间含 E2E ≤ 30 分钟 | 合并到主干、每日夜间 |
| `release` | `full` + E2E + 空库启动 + AC 追溯矩阵 + quarantine 零容忍 | 0 | ≤ 30 分钟 | 发布 tag、发布前 |

说明：

- 档位是「阶段集合」的名字，不是「测试子集」的名字；`--layer` 只能在档位内缩小。
- `smoke` 的「单元核心」指标记 `@smoke` 的用例，覆盖扣减行状态、数量步长、临期边界、推荐排序四条主规则；不追求覆盖率。
- `full` 的顺序打乱使用固定种子（默认 `20260315`），失败时可原样重放；禁止无种子随机。
- `release` 的 E2E 重试为 0：发布判定必须一次通过。夜间 job 若跑 E2E，显式加 `--retry-e2e=1`，且不作为发布门禁；PR 默认不跑 E2E。

### 2.4 执行顺序与短路

```mermaid
flowchart TD
    A["pnpm verify"] --> B["预检：Node/pnpm/锁文件/路径"]
    B --> C["构建：contracts → api → web"]
    C --> D["契约 drift + 生成客户端编译"]
    D --> E["单元"]
    E --> F["契约"]
    F --> G["集成"]
    G --> H["覆盖率门禁"]
    H --> I["依赖边界"]
    I --> J{"档位含 E2E？"}
    J -->|是| K["E2E"]
    J -->|否| L["聚合报告"]
    K --> L
    L --> M["退出码"]
```

规则：

1. 预检失败不进入构建；构建失败不跑任何测试。
2. 默认 `--bail`：单元失败后不再跑集成/E2E，但仍生成 `summary.json` 与 JUnit，保证 CI 有证据。
3. 契约 drift 在任何测试之前检查：契约漂移时，后面的业务测试结果没有解释力。
4. 覆盖率与依赖边界在测试之后跑：它们依赖测试产生的覆盖率数据。
5. 报告聚合永远执行，即使前面阶段失败；聚合本身失败按退出码 4 处理。

### 2.5 退出码约定

| 退出码 | 含义 | 典型原因 | CI 动作 |
|---:|---|---|---|
| `0` | 通过 | 全部阶段通过；允许「已登记且未过期」的 quarantine 跳过，并在报告标注 | 绿灯 |
| `1` | 测试失败 | 断言失败、未捕获异常、测试内超时、E2E 业务断言失败 | 红灯，贴失败摘要 |
| `2` | 用法/配置错误 | 未知参数、`--layer` 超出档位、CI 下 `--update-golden`、DB 路径指向 `data/`、E2E `--workers>1` | 红灯，先修命令 |
| `3` | 环境/基础设施错误 | Node/pnpm 版本不符、`pnpm-lock.yaml` 缺失、依赖安装失败、SQLite 原生模块 ABI 不匹配、端口耗尽、迁移无法启动 | 红灯，重跑环境步骤（不是重跑测试） |
| `4` | 质量门禁失败 | 覆盖率低于阈值、契约 drift、依赖边界违规、AC 追溯缺失、隔离违规、quarantine 过期 | 红灯，按门禁项处理 |
| `5` | 未收集到用例 | `--grep`/`--ac` 写错、过滤后为空、测试文件未被发现 | 红灯，失败关闭，不当作通过 |
| `124` | 阶段超时 | `--timeout` 触发 | 红灯，先看卡在哪个阶段 |
| `130` | 被 SIGINT 中断 | 本地 Ctrl-C、CI 取消 | 中性，保留已生成产物 |

**多因并存时的优先级**：先 `2`（命令本身错，后面的结果无意义），再 `3`（环境不可信），再 `1`（测试失败是根因），再 `4`（门禁是派生），再 `5`。`124`/`130` 是终止态，直接返回，不再映射。

**为什么 `5` 要单独存在**：`--grep` 打错字时，测试框架通常以 0 退出，CI 会假绿。回归入口必须失败关闭。

### 2.6 输出契约

**控制台**（人读，末尾固定摘要）：

```text
verify profile=pr commit=<sha> duration=6m12s
  unit          PASS  312 passed, 0 failed, 0 skipped   (48s)
  contract      PASS   87 passed, 0 failed, 0 skipped   (22s)
  integration   FAIL  188 passed, 2 failed, 1 skipped   (3m40s)
  coverage      PASS  lines 87.4% (gate 85%)            (12s)
  deps          PASS  0 violations                       (3s)
FAIL [integration] TC-MENU-013 @AC-20 deduction.complete 扣减后番茄应为 2
     expected 2, received 3 | requestId=... | db=test-results/db/TC-MENU-013.json
reports: test-results/summary.json, test-results/junit/integration.xml
exit=1
```

规则：

- 失败行最多打印 20 条到控制台；完整列表只在 JUnit 与 `summary.json`，不截断产物。
- 每条失败必须带「层、用例 ID、追溯标签、测试名、期望/实际、证据路径」；API 失败附 `X-Request-Id`。
- 不打印完整请求体/备注等可能含个人数据的字段；测试数据本身是构造的，但仍遵守最小打印。
- 颜色只在 TTY 下开启；CI 日志用 `NO_COLOR=1`。

**`test-results/summary.json`**（机读，CI 与 PR 评论的唯一汇总源）：

| 字段 | 内容 |
|---|---|
| `schemaVersion` | 汇总格式版本，当前 `1` |
| `runId` / `commit` / `branch` / `profile` | 运行标识 |
| `startedAt` / `durationMs` / `status` / `exitCode` | 总体结果 |
| `stages[]` | 每阶段 `{name, status, durationMs, counts, command}` |
| `tests` | `{total, passed, failed, skipped, quarantined, retried}` |
| `gates[]` | `{name, status, actual, threshold, evidence}` |
| `failures[]` | `{layer, testId, tags, name, expected, actual, requestId, evidence}` |
| `flakes[]` | `{testId, attempts, firstFailure, passedOnRetry}` |
| `artifacts` | 各产物相对路径 |
| `plan` | `--dry-run` 时的阶段计划 |

**JUnit**：每层一个文件，`test-results/junit/{unit,integration,contract,e2e}.xml`。不引入 JUnit 合并工具；CI 平台按 glob 或多文件上传。若平台只接受单文件，改为一次 Vitest workspace 调用产出单文件（`TBD-INF-05`），不新增依赖。

### 2.7 拒绝执行的输入（失败关闭）

| 输入 | 退出码 | 原因 |
|---|---:|---|
| 未知参数 / 非法枚举值 | 2 | 不猜意图 |
| `CI=1` 且 `--update-golden` | 2 | 防止 CI 改写黄金文件 |
| `--layer=e2e` 但档位是 `smoke`/`pr` | 2 | 这两个档位不包含 E2E；用 `full`（夜间）或 `release` |
| `--workers>1` 且 `--layer=e2e` | 2 | E2E 共享单库/单端口，靠分片并行，不靠 worker |
| `--retry-e2e=1` 且档位不是 `full` | 2 | 只有夜间 `full` 允许 E2E 重试；发布必须 0 次 |
| `LXXCOOK_TEST_DB_DIR` 或 `--report-dir` 落在仓库 `data/`、`/`、家目录根 | 2 | 防止误删真实数据 |
| `LXXCOOK_TEST_NETWORK=on` 且 `CI=1` | 2 | CI 必须离线可复现 |
| `pnpm-lock.yaml` 缺失 | 3 | 构建产物不完整，先修仓库 |
| 过滤后 0 条用例 | 5 | 失败关闭 |

## 3. 夹具与数据工厂

### 3.1 分层与放置

| 层 | 内容 | 建议路径 | 规则 |
|---|---|---|---|
| 种子基线 | 60 食材、20 菜谱、别名、8 类覆盖 | `apps/api/seed/*.json` | 生产参考数据；测试只读；不直接改 |
| 纯载荷构造器 | 只产出请求体/领域对象，不写库 | `apps/api/test/fixtures/payloads/` | 可构造非法值，用于 400/422 反例 |
| 持久化工厂 | 通过 application 命令写库，返回 ID 与视图 | `apps/api/test/fixtures/factories/` | 默认值必须合法；每个用例重新建 |
| 场景预设 | 多个工厂的组合，映射 AC/TC | `apps/api/test/fixtures/scenarios/` | 组合而非 SQL；每次调用重建 |
| 黄金文件 | 推荐顺序、缺料清单、错误体 | `apps/api/test/fixtures/golden/` | 只在规则有意变更时更新，需评审 |
| 故障夹具 | 注入点、失败次数、期望回滚表 | `apps/api/test/fixtures/faults/` | 只进集成层，不进产品代码 |
| 隔离支撑 | 临时库、事务、快照、基线指纹 | `apps/api/test/support/` | 只被测试引用 |

**载荷与持久化分离**是硬规则：`payload.*` 返回纯对象，可以故意非法；`factory.*` 负责写库并保证合法。禁止用一个「既能造非法值又能写库」的工厂，否则负向用例会把脏数据带进基线。

### 3.2 确定性约定

| 项 | 约定 |
|---|---|
| 固定今天 | `T0 = 2026-03-15`（Asia/Shanghai）；默认时钟 `2026-03-15T09:00:00+08:00`，避开午夜边界 |
| 日期写法 | 一律相对 `T0`：`T0-5`、`T0`、`T0+3`、`T0+4`；不写死其他日期 |
| 种子 ID | 稳定 slug：`ing_tomato`、`recipe_tomato_egg`；测试不得改写 |
| 用户创建 ID | 注入确定性生成器：`00000000-0000-4000-8000-0000000000NN`；每个用例从 `01` 重新开始 |
| 自定义食材名 | `测试食材001`、`测试食材002`……每个用例重置序号；长度边界用例显式给字符串，不用序号碰运气 |
| 顺序 | 不依赖种子 JSON 数组顺序、不依赖插入顺序、不依赖测试文件顺序；排序断言用显式期望序列 |
| 随机 | 默认禁用；确需随机（如并发交错）必须固定种子并记录在 `summary.json` |
| 时钟 | 通过 `Clock` 端口注入；禁止 `new Date()` / `Date.now()` 直接取当前时间 |
| 时区 | 业务判断只看注入时钟；`TZ` 只是兜底，不参与断言 |

### 3.3 食材工厂

| 方法 | 关键入参 | 默认值 | 返回 | 说明 |
|---|---|---|---|---|
| `ingredient.seed(id)` | 种子 ID | — | `IngredientView` | 只读；ID 不存在直接失败，不静默跳过 |
| `ingredient.custom(overrides)` | `name`、`aliases`、`category`、`defaultUnit` | `测试食材NNN`、`[]`、`other`、`个` | `IngredientView` | 走 `POST /ingredients` 或 catalog 命令；断言 201 |
| `ingredient.payload(overrides)` | 同上 | 同上 | 纯请求体 | 可传非法长度/别名数量，用于 400 反例 |
| `ingredient.withTerms({name, aliases})` | 名称与别名 | — | `{id, terms[]}` | 专测归一化：全角/半角、大小写、首尾空格 |
| `ingredient.expectConflict(term)` | 名称或别名 | — | 断言 | 期望 409 `INGREDIENT_TERM_CONFLICT`，并核对 `details.ingredientId` |

规则：

- 内置食材只读，测试不改名、不删除；需要「名称冲突」时用自定义食材撞内置别名。
- 名称/别名归一后进入同一唯一空间；工厂不替用例做归一，归一由被测代码做，断言看归一结果。
- 自定义食材创建后不可改/删（v0.1 契约），所以每个用例必须用新名称；不要指望 `afterEach` 改名清理。
- 名称 1～20 字、别名 0～5 个且每个 1～20 字；边界用例用显式字符串（19/20/21 字），不用序号凑。

### 3.4 库存工厂

| 方法 | 关键入参 | 默认值 | 返回 | 说明 |
|---|---|---|---|---|
| `inventory.create(overrides)` | `ingredientId`、`quantity`、`unit`、`location`、`addedOn`、`expiresOn`、`note` | `1`、食材 `defaultUnit`、`fridge`、`T0-5`、`null`、`null` | `InventoryItemView` | 走 `POST /inventory`；断言 201 |
| `inventory.forIngredient(id, overrides)` | 食材 ID | 同上 | `InventoryItemView` | 已有在库行则复用；已耗尽行则复活；**不产生第二条** |
| `inventory.expired()` | — | 到期 `T0-1` | `InventoryItemView` | 对应 `expired` |
| `inventory.soon(days)` | `0` 或 `3` | — | `InventoryItemView` | 对应 `soon`；`days` 只允许 0/3，避免造出「差不多临期」 |
| `inventory.fresh()` | — | 到期 `T0+4` | `InventoryItemView` | 对应 `fresh`，验证 +4 的边界 |
| `inventory.noExpiry()` | — | `expiresOn=null` | `InventoryItemView` | 对应 `none` |
| `inventory.deplete(id)` | 库存 ID | — | `{depleted:true,item}` | 走 `PATCH quantity=0`；断言从在库列表消失、墓碑行仍在 |
| `inventory.expectCounts({totalInStock, filteredCount})` | 期望值 | — | 断言 | 专测筛选/计数口径 |
| `inventory.payload(overrides)` | 同上 | — | 纯请求体 | 造 0 新增、0.25 步长、51 字备注等反例 |

规则：

- 默认 `addedOn=T0-5`，保证 `expiresOn >= addedOn` 对 `T0-1`/`T0`/`T0+3`/`T0+4` 都成立；需要「加入日期晚于今天」的反例时用 `payload`，不写库。
- 一种食材最多一条在库记录；工厂遇到已存在必须复用/复活，禁止盲目插入第二条。
- 单位不一致场景不靠工厂「猜」，由场景预设显式给库存 `葱 1 把` + 菜谱 `葱 10 克`。
- 数量边界：`0.5`、`1`、`9999` 合法；`0` 只允许 `PATCH`；`0.25`、`9999.5`、`-0.5`、`10000` 用 `payload` 造 400。
- 清理不依赖「删库存」：回滚即可；需要物理删除的用例单独测 `DELETE`，不拿它当清理手段。

### 3.5 菜单与菜单项工厂

| 方法 | 关键入参 | 默认值 | 返回 | 说明 |
|---|---|---|---|---|
| `menu.addItem(overrides)` | `date`、`meal`、`kind`、`recipeId`、`customName`、`servings` | `T0`、`dinner`、`recipe`、`recipe_tomato_egg`、`null`、`1` | `MenuItemView` | 走 `POST /menus/{date}/{meal}/items`；菜单不存在时由服务端同事务创建 |
| `menu.customItem(overrides)` | `customName` | `红烧肉` | `MenuItemView` | `kind=custom`；断言 `stockImpact=none` |
| `menu.done(itemId, {mode})` | `mode` | `deduct` | `CompleteResult` | 走 `POST .../complete`；账本与库存变化由真实链路产生 |
| `menu.undo(itemId)` | — | — | `UndoResult` | 走 `POST .../undo` |
| `menu.day(date)` | 日期 | `T0` | `MenuDayView` | 只读；断言四餐固定顺序与完成度 |
| `menu.week(from)` | 起始日期 | `T0` | `{days[]}` | 只读；7 天边界 |
| `menu.ledger(itemId)` | 菜单项 ID | — | 账本行数组 | 只读查询；断言 `amount`、`undone_at`、有效行唯一 |
| `menu.payload(overrides)` | 同上 | — | 纯请求体 | 造重复菜、非法份数、双字段互斥反例 |

规则：

- 工厂不直接 `UPDATE menu_item.status`；「已做」必须走 `complete`，否则测不到账本、库存与幂等。
- 默认份数 `1`；`0.5/1/1.5/2` 之外的值只出现在 `payload` 反例里。
- 同一餐次同一 `recipeId`、同一归一化自定义名只允许一条；工厂遇到重复应报错，而不是静默返回既有条目（除非用例显式测 409）。
- 日期范围：7 天视图用 `T0`～`T0+6`；`T0+7` 是边界外，单独断言。
- 「先撤销再删」的用例必须真的先 `undo`，不能改库绕过守卫。

### 3.6 菜谱与种子

| 种子模式 | 内容 | 用途 | 约束 |
|---|---|---|---|
| `full` | 生产种子全量：食材 ≥ 60、菜谱 ≥ 20 | 种子校验、推荐黄金文件、E2E、`full`/`release` | 唯一事实源是 `apps/api/seed/*.json` |
| `minimal` | 上述 JSON 的 **ID 白名单子集**：番茄炒蛋 + 7 个基础食材 + 单位不一致、空时长、恰好 3 步各 1 道 | 集成/契约的快速基线 | 不另写一份 JSON；启动时校验白名单 ID 都存在 |
| `empty` | 只跑迁移，不导种子 | 空库启动、迁移、`/health` | 用于验证「没有种子也能启动」的边界 |

- `minimal` 的默认白名单建议：`ing_tomato`、`ing_egg`、`ing_scallion`、`ing_salt`、`ing_potato`、`ing_cilantro`、`ing_pork`、`ing_rice`；菜谱 `recipe_tomato_egg` + 1 道空时长 + 1 道恰好 3 步。最终以种子实际 ID 为准（`TBD-INF-04`）。
- 测试需要「同缺料数、同匹配数、按菜名排序」等生产种子覆盖不到的组合时，用 `recipe.synthetic({...})`：ID 前缀 `test_`，通过测试专用仓储写入，**只在当前用例事务内存在**。
- `recipe.synthetic` 是唯一允许测试直接写参考表的入口；`afterEach` 必须断言没有 `test_` 前缀的菜谱逃逸到基线。
- 菜谱没有写接口；不要为了造数据新增产品端点。合成菜谱也不进 `seed_meta`。

### 3.7 场景预设

| 预设 | 组成 | 覆盖 |
|---|---|---|
| `scenario.expiryBoundary` | 4 条库存，到期 `T0-1`、`T0`、`T0+3`、`T0+4`，加入日期均 `T0-5` | AC-06 / TC-INV-003 |
| `scenario.tomatoEggCookable` | 番茄 2、鸡蛋 6、葱 1 把 | AC-08 / TC-REC-001 |
| `scenario.missingEgg` | 番茄 2、葱 1 把，无鸡蛋 | AC-09 / TC-E2E-002 |
| `scenario.unitMismatchScallion` | 库存葱 1 把 + 菜谱葱 10 克 | AC-22 / TC-MENU-015 |
| `scenario.insufficientEgg` | 鸡蛋 1，做需要 3 个鸡蛋的菜 | AC-21 / TC-MENU-014 |
| `scenario.fullDeduction` | 番茄 4、鸡蛋 6 + 今天晚餐番茄炒蛋 1 份 | AC-20 / TC-MENU-013 |
| `scenario.tombstoneAfterDeduct` | 鸡蛋 1，扣到 0，验证墓碑与推荐不再匹配 | AC-05 / AC-21 / TC-E2E-003 |
| `scenario.menuWeek` | `T0`～`T0+6` 各有条目，`T0+7` 留空 | AC-16 / TC-MENU-024 |

规则：

- 预设是工厂的组合，不是 SQL 脚本；每次调用重建，返回 `{ids, view}`，不在模块级缓存。
- 预设只提供「最小可判定数据」，不铺满 60/20；铺满只在种子校验用例里做。
- 预设名称引用 AC/TC，失败时能直接反查需求；新增预设必须更新本表。

### 3.8 构造与清理的生命周期

| 阶段 | 动作 | 失败处理 |
|---|---|---|
| `beforeAll` | 建临时目录 → 为当前文件分配 `LXXCOOK_DB_PATH` → 迁移 → 导入 `minimal`/`full` 种子 → 记录基线指纹 | 失败退出码 3，不跑用例 |
| `beforeEach` | 开 `SAVEPOINT test_case` → 记录前置指纹 → 用例自建数据 | 失败退出码 1 |
| 用例失败时 | 在同一连接上 `snapshotTables()` 导出 9 张业务表 JSON → 写 `test-results/db/<testId>.json` | 快照失败不掩盖原始失败 |
| `afterEach` | `ROLLBACK TO test_case` → `RELEASE` → 断言指纹回到前置值 | 指纹不符按隔离违规退出码 4 |
| `afterAll` | `PRAGMA wal_checkpoint(TRUNCATE)` → 关闭连接 → 删除 `.sqlite`/`-wal`/`-shm` → 删临时目录 | 保留目录并打印路径，退出码 1 |
| `--keep-db` | 跳过删除，打印目录；CI 上传 | — |

**基线指纹**：`{9 张业务表行数, schemaVersion, seedVersion, seedContentHash}`。每次回滚后与前置指纹逐项比较；不一致说明有用例泄漏了提交或绕过了回滚。

`@isolated` 用例跳过 SAVEPOINT：改为 `beforeEach` 建新文件 + 迁移 + 种子，`afterEach` 关闭并删除；因此它可以真实提交、重开连接、起第二个连接。它同样要断言「新文件基线」与预期一致，防止种子导入漂移。

**删除顺序**（仅在必须复用文件、需要 `resetBaseline()` 时）：`menu_item_deduction → menu_item → menu → inventory_item → ingredient_term → ingredient(source='custom')`。不删种子行、不删 `schema_migration`、不删 `seed_meta`。能用「重建文件」就不要用「逐表 DELETE」；DELETE 顺序容易随外键变化而过期。

**安全护栏**：清理只允许在 `LXXCOOK_TEST_DB_DIR` 与 `--report-dir` 下操作；解析后的绝对路径必须以前述目录为前缀，且不得等于仓库根、`data/`、家目录。任何越界路径直接退出码 2，不执行删除。

### 3.9 工厂使用规则与反模式

| 反模式 | 为什么禁止 | 替代 |
|---|---|---|
| 共享一个可变 fixtures 对象 | 用例互相污染，顺序一变就红 | 每个用例用工厂新建 |
| 直接 `INSERT` 业务表 | 绕过约束、事务、账本，测不到真实链路 | 走 application 命令；只有 `recipe.synthetic` 与约束反例例外 |
| 用 `DELETE` 当清理 | 外键顺序、墓碑、账本引用容易漏 | 回滚；文件级重建 |
| 改种子 JSON 造场景 | 污染基线、影响其他测试 | 工厂/场景预设 |
| 用生产/个人数据 | 隐私与不可复现 | 全部构造数据 |
| 断言随机 UUID 具体值 | 实现一变就红 | 注入生成器；断言非空+唯一 |
| 用 `sleep` 等异步 | 慢且不稳 | Promise/屏障/健康检查有界轮询 |
| 为了让用例通过而放宽断言 | 掩盖缺陷 | 提缺陷单，登记 quarantine |

### 3.10 怎么加一条新用例

1. 选层：只碰内存 → 单元；碰 SQLite/事务/路由 → 集成；只验协议形状 → 契约；需要浏览器 → E2E。
2. 加追溯标签：测试名或标签里带 `@AC-xx` 或 `@TC-xxx`；没有标签的用例在 `full` 档位被元测试判失败（退出码 4）。
3. 用工厂造数据：先看 3.7 有没有现成预设；没有就组合 `payload.*` + `factory.*`，不要手写 SQL。
4. 固定时钟/ID：用 `Clock` 与 ID 生成器；日期写 `T0±N`。
5. 本地跑：`pnpm verify --profile=pr --grep "<用例名>"`；确认单跑与全量结果一致。
6. 需要新黄金文件：本地 `--update-golden` 生成，PR 里附「为什么规则变了」与 AC 证据；CI 禁止更新。
7. 不改 CI、不改编排器：测试文件被自动发现即生效。

## 4. 外部依赖 mock 策略

### 4.1 先看清有哪些外部依赖

v0.1 是单进程 + SQLite + 同源 SPA，**没有任何第三方网络依赖**：没有账号、支付、邮件、推送、第三方菜谱 API、对象存储、CDN。因此本节的策略不是「怎么 mock 一堆服务」，而是「只 fake 不可控的输入，其余用真的」。

| 依赖 | v0.1 是否存在 | 策略 | 替身/真实位置 | 禁止 |
|---|---|---|---|---|
| SQLite | 是 | **真实文件**，不 mock | `LXXCOOK_TEST_DB_DIR` 下临时库 | mock 仓储、`:memory:` 替代事务/WAL 测试 |
| 系统时钟 | 是 | **fake**，注入 `Clock` | `test/support/clock.ts` | 直接 `new Date()` / 改系统时间 |
| 时区 | 是 | 固定 `Asia/Shanghai` + 注入时钟 | 测试进程环境 + Clock | 依赖宿主机 `TZ` 做业务断言 |
| ID/UUID | 是 | **fake** 确定性序列 | `test/support/ids.ts` | 断言随机 UUID 具体值 |
| 文件系统 | 是 | **真实**临时目录 | `os.tmpdir()` 下 runId 目录 | 指向仓库 `data/`、家目录 |
| HTTP 出站 | 否 | **默认阻断** + 守卫 | 网络守卫（`TBD-INF-08`） | 测试里访问公网 |
| HTTP 入站 | 是 | Fastify `inject()`，不监听端口 | 契约/集成 | 为测试启固定端口 |
| 浏览器 | E2E 是 | **真实 Chromium** | Playwright 自带 | mock `/api/**` 返回业务结果 |
| 静态资源/CDN | 否 | 本地构建产物，同源 | `apps/web/dist` | 引外网字体/脚本 |
| 第三方菜谱/营养 API | 否 | 未来若加，走端口 + fake | 见 4.7 | 测试直连 |
| 通知/邮件 | 否 | 未来若加，走端口 + 内存队列 | 见 4.7 | 测试真发 |
| 认证/会话 | 否 | v0.1 无鉴权；E2E 不造登录态 | — | 为测试加假登录旁路 |
| 进程管理器/systemd | 否 | 不在测试内启动 | RUNBOOK 负责 | 测试依赖 systemd |
| 随机数 | 默认无 | 禁用；确需则固定种子 | `--seed` | 无种子随机 |

### 4.2 时钟

- 统一端口：`Clock.now(): Date` 与 `Clock.today(): string`（`YYYY-MM-DD`，按 `Asia/Shanghai`）。
- 默认固定 `2026-03-15T09:00:00+08:00`；边界用例显式设 `2026-03-15T23:59:59+08:00` 与 `2026-03-16T00:00:00+08:00`，验证跨日。
- 进程级 E2E 不注入假时钟（不在产品里加测试开关）：用「今天 +N」相对日期，断言页面显示与操作前后一致，不断言绝对日期字符串。
- E2E 若在午夜前后运行，允许一次「跨日重跑」：检测到运行期间日期变化则整条用例重跑一次，并记为环境重试，不计入业务重试（`TBD-INF-06`）。

### 4.3 ID

- 默认生成器按用例重置，输出 `00000000-0000-4000-8000-0000000000NN`；种子 ID 不受影响。
- 断言只针对「非空、唯一、稳定可引用」；不针对 UUID 版本位、不针对生成算法。
- 并发用例若需要两个不同 ID，显式预分配，不靠生成器内部状态碰运气。

### 4.4 网络与 HTTP

- 默认 `LXXCOOK_TEST_NETWORK=off`：任何非回环出站连接直接让用例失败；CI 下为 `on` 是配置错误（退出码 2）。
- API 测试一律 `inject()`：不占端口、不经 TCP、没有端口冲突与 TIME_WAIT。
- 必须用真实 socket 的场景（E2E、进程重启）绑定 `127.0.0.1` 的**临时端口**：先 `listen(0)` 取空闲端口再关闭并传给子进程；遇到 `EADDRINUSE` 重新取端口一次，仍失败按环境错误退出码 3。
- 不使用固定端口 3000/5173；CI 上并行 job 会撞。

### 4.5 浏览器与 E2E

- 用真实 Chromium、真实 API、真实 SQLite；`/api/**` 不允许 route mock。唯一允许的拦截是「模拟静态资源加载失败/离线」这类网络异常用例，必须 `@isolated` 且单独文件。
- E2E 的数据库与 API 进程按 **spec 文件**隔离：一个 spec 一个临时库 + 一个 API 子进程；spec 内用例用唯一名称/相对日期区分数据，不共享可变状态。
- 空态、进程重启用例标记 `@isolated`：每个用例重建库与进程；重启用例在同一用例内「关闭 → 重开 → 轮询 `/health`」。
- Playwright 的 `webServer` 只负责启动构建产物；就绪判定用 `/health` 有界轮询（最多 5 秒，100ms 间隔），禁止 `sleep`。

### 4.6 故障注入

- 位置：账本写入后、第一条库存更新后、菜单状态更新前、提交前。四个点覆盖 `TEST-STRATEGY.md` 3.2 的事务回滚要求。
- 机制：在 Unit of Work / 仓储端口外包一层「第 N 次写后抛错」的装饰器；`failOnceAt('deduction.afterInventoryWrite')` 这种命名，语义清晰、可计数。
- 断言：响应 5xx、库存不变、菜单状态仍 `planned`、无有效账本；错误体结构符合 7.8。
- 禁止：SQLite 触发器制造失败、产品代码加 `if (process.env.TEST_FAULT)`、monkey-patch 私有方法。这些都会让「测到的失败路径」与真实部署不一致。

### 4.7 未来新增外部依赖的准入规则

后续若加远程同步、第三方菜谱源、营养 API、推送等，必须同时满足：

1. 定义端口（interface），业务只依赖端口，不直接依赖 SDK。
2. 默认测试适配器是内存/夹具实现；真实适配器单测只测映射与错误翻译。
3. 适配器有契约测试（请求形状、超时、重试、错误码翻译），用录制/回放夹具，夹具脱敏、不含密钥与个人信息。
4. 默认套件不访问外网；`@live` 套件显式开启，只做人工/夜间验证，不作为发布门禁。
5. 超时、重试、熔断策略在适配器层定义并有测试；不允许测试里用 `sleep` 等外部服务。
6. 不在 CI 里起 mock server 容器；优先进程内 fake，其次 `127.0.0.1:0` 的轻量 server。

### 4.8 三条红线

1. **不 mock 被测模块自己的仓储/SQLite**：测不到约束、事务、SQL 方言，等于没测。
2. **不 mock 业务结果**：例如让 `complete` 直接返回成功而不写库；这样测出来的是替身，不是产品。
3. **不为测试加产品分支**：`if (TEST)`、隐藏重置端点、假登录旁路都不允许；测试只能通过公开接口与端口注入。

## 5. 测试数据隔离：独立 SQLite 文件 vs 事务回滚

### 5.1 问题

集成层要同时满足三件事：用例之间不残留、跑得快、能测「真的提交/重开/并发」。这三件事互相拉扯：

- 每个用例一个全新 SQLite 文件，隔离最强，但每次都要迁移 + 导种子；用例上百后，setup 时间会超过测试本身。
- 所有用例共用一个文件、靠事务回滚，最快，但一旦代码自己开连接、自己提交，回滚就包不住；也测不了进程重启与 WAL 行为。
- 所有用例共用一个文件、靠 `DELETE` 清表，最慢且最脆：外键顺序、墓碑、账本引用、自增/序列都会留下痕迹。

### 5.2 三种方案对比

| 维度 | A：每用例独立文件 | B：每文件独立库 + 用例回滚 | C：共享库 + 清表 |
|---|---|---|---|
| 隔离强度 | 最强，物理隔离 | 强，逻辑隔离；依赖「单连接 + 不提交」 | 弱，靠清理顺序 |
| 单用例成本 | 迁移+种子，百毫秒级 | 一次 SAVEPOINT，毫秒级 | 删除+重建，十毫秒级但易漏 |
| 能测真实提交 | 能 | 不能（外层事务包住） | 能 |
| 能测进程重启/WAL/锁 | 能 | 不能 | 能，但状态易串 |
| 能测并发两连接 | 能 | 不能（同一连接） | 能，但互相污染 |
| 失败模式 | 慢；磁盘与文件句柄压力 | 代码绕过事务/另开连接时静默泄漏 | 顺序依赖、幽灵数据、越跑越慢 |
| 适用 | 重开、并发、迁移、WAL、故障注入 | 绝大多数 CRUD/规则/事务回滚用例 | 不推荐 |
| 结论 | 作为例外 | **默认** | **禁用** |

### 5.3 决策

**默认采用 B，例外采用 A，禁止 C。**

具体口径：

1. 每个**测试文件**一个独立 SQLite 文件（`LXXCOOK_TEST_DB_DIR/<worker>/<file>.sqlite`），文件级执行迁移 + 种子，文件之间不共享。
2. 文件内每个**用例**由测试支撑层开 `SAVEPOINT test_case`，用例结束 `ROLLBACK TO` + `RELEASE`；应用通过注入的同一个连接工作，不自行提交外层事务。
3. 以下用例标记 `@isolated`，改为**每个用例一个独立文件**（仍不共享）：
   - 需要真实提交后关闭/重开连接的持久化用例；
   - 需要两个连接验证写锁、`busy_timeout`、`DB_BUSY` 的并发用例；
   - 迁移重放、迁移失败、空库启动；
   - WAL/checkpoint/备份类用例；
   - 在「提交前」注入失败、必须观察真实提交边界的故障用例。
4. E2E 采用「每 spec 一个库 + 一个进程」；空态与重启用例升级为「每用例一个库 + 一个进程」。
5. 任何用例不得依赖上一个用例的残留数据；单文件运行与全量运行结果必须一致。

**为什么不是「每用例独立文件」作为默认**：集成用例数量按 `TEST-STRATEGY.md` 的必测清单估算在数百条量级；迁移 + 种子是固定成本，乘上用例数会把 3 分钟的集成预算推到十几分钟，而且大部分用例根本不需要真实提交。把「独立文件」留给真正需要它的少数用例（重开/并发/迁移/WAL/提交边界），是成本与隔离强度的平衡点。

**为什么不是「共享库 + 清表」**：清表要维护外键顺序、墓碑、账本引用，任何一张新表都会让清理逻辑过期；一旦漏删，失败会以「莫名其妙的唯一约束冲突」出现，定位成本远高于省下的几十毫秒。

### 5.4 分层矩阵

| 层 | 数据库 | 用例间恢复 | 例外 |
|---|---|---|---|
| 单元 | 无 | — | 纯函数，不碰库 |
| 契约 | 每文件一个库 + `minimal` 种子 | SAVEPOINT 回滚 | 需要真实提交的契约用例极少，标记 `@isolated` |
| 集成 | 每文件一个库 + `minimal`/`full` 种子 | SAVEPOINT 回滚 + 基线指纹断言 | 重开/并发/迁移/WAL/提交边界 → `@isolated` |
| E2E | 每 spec 一个库 + 一个 API 进程 | 用例自建唯一数据；不共享可变状态 | 空态/重启 → `@isolated` 每用例重建 |

### 5.5 落地前提（不满足就退回方案 A）

方案 B 不是「在测试里写个 BEGIN」就能成立，必须满足以下前提；这也是架构 A-03/A-04 的实现基础：

1. **依赖注入**：应用工厂接受 `{ db, clock, ids, faults }`，模块内不得有模块级单例连接、不得在函数里 `new Database(path)`。
2. **可嵌套事务**：Unit of Work 检测到已有事务时使用 `SAVEPOINT`，而不是再 `BEGIN`；否则 `deduction.complete` 在外层事务里会直接报「cannot start a transaction within a transaction」。
3. **测试拥有外层事务**：`withTestCaseTransaction()` 开外层，应用只 `RELEASE` 自己的 savepoint，绝不提交外层。
4. **连接参数一致**：`PRAGMA foreign_keys=ON`、`journal_mode=WAL`、`busy_timeout=5000`，与生产一致；测试不靠关闭外键「让插入通过」。
5. **单连接串行**：同一文件的用例串行执行；禁止 `test.concurrent` 操作同一个连接。

如果 spike 发现驱动/ORM 无法做到 2 与 3（`TBD-INF-03`），**整个集成层退回方案 A**：每用例一个文件，接受更慢的耗时，不牺牲隔离。这个决定要写进变更记录，不能悄悄放宽。

### 5.6 并发与分片

- 文件之间可并行：Vitest 按文件分 worker，每个 worker 用自己的 `LXXCOOK_TEST_DB_DIR/<worker>/`，不共享文件。
- 文件内默认串行；`@isolated` 并发用例显式开两个连接，用 Promise/事务屏障同步，不用 `sleep`。
- 并发断言只允许两种结果：一个成功、另一个按契约得到 409/503；不允许「两个都成功」或「两个都失败」。
- 并发/锁用例在该用例内把 `busy_timeout` 调到 100ms 左右，避免等满 5 秒；这是用例级 PRAGMA，不改变文件级默认值。
- CI 分片按**文件稳定哈希**，不按运行时长动态分；同一文件不拆到两个分片，否则回滚与基线假设失效。
- 分片只减少机时，不改变结果；合并 job 只聚合报告，不重跑测试。

### 5.7 失败时保留什么

| 场景 | 保留物 | 位置 |
|---|---|---|
| 普通用例失败 | 9 张业务表的 JSON 快照（回滚前、同连接导出） | `test-results/db/<testId>.json` |
| `@isolated` 失败 | 关闭连接后的 `.sqlite` + `-wal` + `-shm` 副本 | `test-results/db/<testId>/` |
| E2E 失败 | Playwright trace、截图、视频 | `test-results/playwright/` |
| 迁移/种子失败 | 迁移日志 + 失败前数据库副本 | `test-results/db/migration/` |
| 通过但 `--keep-db` | 完整临时库目录 | 控制台打印路径 |

普通用例默认用「JSON 快照」而不是复制文件：复制正在写入的 SQLite 文件会拿到不一致状态，WAL 还会漏；在同一连接、同一事务里 `SELECT` 导出反而准确。`@isolated` 用例已经提交，才可以复制文件。

### 5.8 什么算隔离违规

以下任一情况按退出码 4 处理，并要求修复测试基建，而不是改断言：

- 回滚后基线指纹与前置不一致（行数、schemaVersion、seedVersion、seedHash 任一不同）。
- 发现 `test_` 前缀的合成菜谱或本用例之外的自定义食材残留。
- 用例运行时出现第二个数据库连接（`@isolated` 除外）。
- 用例依赖执行顺序：单文件运行通过、全量运行失败，或打乱顺序后失败。
- 清理路径越界，或删除了种子行/迁移表。

## 6. CI 里怎么跑与产物归档

### 6.1 原则

1. CI **只调用 `pnpm verify`**，不在 YAML 里重写「先 unit 再 integration」的顺序；否则本地与 CI 两套编排迟早分叉。
2. 所有测试阶段都用同一镜像/同一 Node 版本；不在 CI 里临时 `pnpm add` 任何东西。
3. 失败关闭：阶段失败、产物缺失、报告不可解析，都算失败，不因为「测试都过了」而放过。
4. 失败证据优先于重跑：先归档，再决定是否重试。
5. 不在 CI 里跑 `--update-golden`、不跑 watch、不跑交互式快照更新。

### 6.2 阶段与命令

| 阶段 | 命令 | 产物 | 失败退出码 |
|---|---|---|---|
| 0 预检 | `node -v`、`pnpm -v`、`test -f pnpm-lock.yaml` | `logs/preflight.log` | 3 |
| 1 安装 | `corepack enable && pnpm install --frozen-lockfile` | `logs/install.log` | 3 |
| 2 回归 | `pnpm verify --profile=<档位> --report-dir=test-results` | 见 6.6；构建日志在 `logs/build.log` | 1/4/5 |
| 3 归档 | 上传 `test-results/`（`if: always()`） | artifact | 4（缺失） |
| 4 汇总 | 读 `summary.json` 发 PR 评论/更新检查 | PR 评论 | 4 |

说明：不在 CI 里先单独 `pnpm build` 再 `verify`，否则会重复构建；`verify` 内部按 contracts → api → web 构建，构建日志单独落盘。若未来拆分 job 复用构建产物，需要新增 `--skip-build`；它不在 v0.1 参数表内，落地时单独评审（`TBD-INF-01`）。

分片时，阶段 2 改为：

```bash
pnpm verify --profile=pr --shard=1/3 --report-dir=test-results/shard-1
pnpm verify --profile=pr --shard=2/3 --report-dir=test-results/shard-2
pnpm verify --profile=pr --shard=3/3 --report-dir=test-results/shard-3
```

合并 job 只做三件事：确认每个分片 `summary.json` 存在且 `exitCode=0`、合并计数、发布汇总。缺一个分片就失败，不允许「部分分片通过也算绿」。

### 6.3 触发矩阵

| 事件 | 档位 | 必跑 | 重试 | 阻断 |
|---|---|---|---|---|
| push 到功能分支 | `smoke` | 预检、构建、单元核心、契约 drift、`/health` | 0 | 是 |
| 打开/更新 PR | `pr` | 三层 + 覆盖率 + 依赖边界 | 0（E2E 不开） | 是 |
| PR 打 `full-test` 标签 | `full` | `pr` + 种子/迁移/重启 | 0 | 是 |
| 合并到 `main` | `full` | 同上 | 0 | 是 |
| 每日夜间 | `full` + 顺序打乱 + E2E | 全量 | E2E 1（显式 `--retry-e2e=1`） | 是（失败开缺陷单） |
| 发布 tag | `release` | 全量 + E2E + 空库 + AC 矩阵 | 0 | 是 |
| 仅 `docs/**` 变更 | `smoke` | 单元核心 + 契约 drift | 0 | 是 |

「仅文档变更跳过集成」只在 `--changed` 确认没有 `apps/**`、`packages/**`、`contracts/**`、`scripts/**`、根配置变更时允许；跳过要在 PR 评论里显式写「docs-only，未跑集成」，不能静默。

### 6.4 环境与缓存

```bash
CI=1
TZ=Asia/Shanghai
NODE_ENV=test
LXXCOOK_TEST_DB_DIR="$RUNNER_TEMP/lxx-cook-db"
LXXCOOK_TEST_NETWORK=off
NO_COLOR=1
```

| 缓存 | key | 说明 |
|---|---|---|
| pnpm store | `pnpm-<os>-<hash(pnpm-lock.yaml)>` | 只缓存 store，不缓存 `node_modules` |
| Playwright 浏览器 | `pw-<os>-<hash(pnpm-lock.yaml)>` | 版本由锁文件决定；命中后跳过下载 |
| 构建产物 | 不缓存 | `dist` 必须由当前 commit 重建，避免陈旧产物 |
| 测试结果/数据库 | 不缓存 | 每次全新，避免跨 run 污染 |

- 冷缓存时安装 + 浏览器下载可能多 2～4 分钟，不计入 2.3 的测试预算，但要在 job 超时里留出。
- 不在 CI 里设置 `LXXCOOK_DB_PATH=./data/...`；E2E 的库放在 `LXXCOOK_TEST_DB_DIR`。
- Node 版本用 `.nvmrc`/`package.json#engines` 固定为 22；不在 job 里 `nvm install latest`。

### 6.5 并行、分片与超时

| 项 | 建议 | 理由 |
|---|---|---|
| 单元并行 | 按文件，worker = 2～4 | 纯 CPU，文件间无共享 |
| 集成并行 | 按文件，worker = 2 | 每个文件独立库；再多会抢磁盘与文件句柄 |
| 契约并行 | 按文件，worker = 2 | `inject()` 无端口冲突 |
| E2E | worker = 1，CI 分片 | 单 spec 单进程单库；分片才安全 |
| 分片数 | PR 2～4，release 2 | 按实测调整，先小后大（`TBD-INF-09`） |
| job 超时 | `pr` 20 分钟、`release` 40 分钟 | 留安装与归档余量 |
| 阶段超时 | 单元 5 分钟、集成 10 分钟、契约 3 分钟、E2E 15 分钟 | 由 `--timeout` 执行 |
| 单用例超时 | 单元 5 秒、集成 15 秒、E2E 60 秒 | 超时即失败，不自动重试 |

### 6.6 产物清单与保留期

| 产物 | 路径 | 何时上传 | 保留 |
|---|---|---|---|
| 运行汇总 | `test-results/summary.json` | 总是 | 30 天 |
| JUnit | `test-results/junit/*.xml` | 总是 | 30 天 |
| 覆盖率 | `test-results/coverage/`（`lcov.info`、`coverage-summary.json`、HTML） | 总是 | 30 天 |
| 阶段日志 | `test-results/logs/*.log` | 总是 | 14 天 |
| 失败数据库快照 | `test-results/db/**` | 失败/`--keep-db` | 14 天 |
| Playwright 报告 | `test-results/playwright/html/` | 失败或重试 | 14 天 |
| Trace/截图/视频 | `test-results/playwright/artifacts/` | 失败或重试 | 14 天 |
| 契约 diff | `test-results/contract/openapi.diff` | drift 失败 | 30 天 |
| 依赖边界图 | `test-results/deps/` | 总是 | 14 天 |
| Flake 记录 | `test-results/flakes.json` | 总是 | 90 天（看趋势） |
| 耗时 Top N | `test-results/timing.json` | 总是 | 30 天 |

约束：

- 单次上传总量建议 ≤ 200 MB；trace 只保留失败/重试的，通过的删除。
- 不归档 `node_modules`、`dist`、真实用户数据、`.env`；测试数据是构造的，但仍不打印完整请求体。
- 产物路径写进 `summary.json.artifacts`，PR 评论直接给链接，不让人翻日志找。

### 6.7 失败时怎么定位

控制台只给「最可能有用的 20 条」，完整证据在产物：

1. **哪层、哪条**：`FAIL [integration] TC-MENU-013 @AC-20 ...`。
2. **期望/实际**：断言 diff 的第一行；不打印整个对象。
3. **请求 ID**：API 失败带 `X-Request-Id`，可在日志里 grep 同一条请求。
4. **数据快照**：`test-results/db/<testId>.json`，9 张业务表的关键行。
5. **报告锚点**：JUnit 文件 + HTML 报告里的 test id。
6. **重试信息**：`attempt=2/2`、首次失败原因、是否 flake。

PR 评论固定包含：总数/通过/失败/跳过、新增失败（与目标分支对比）、覆盖率全局与关键模块、flake 数、最慢 5 条、产物链接。没有这些信息时，评审不应只看「绿灯」。

### 6.8 门禁清单

| 门禁 | 判据 | smoke | pr | full | release |
|---|---|:---:|:---:|:---:|:---:|
| G1 测试全绿 | 无失败、无未登记跳过 | ● | ● | ● | ● |
| G2 契约 drift | `git diff --exit-code` 0 diff；生成客户端可编译 | ● | ● | ● | ● |
| G3 覆盖率 | 达 `TEST-STRATEGY.md` 8.2 阈值，且 diff ≥ 90% | — | ● | ● | ● |
| G4 依赖边界 | `lint:deps` 0 违规、无环 | — | ● | ● | ● |
| G5 追溯 | 每条 AC 至少一个 `@AC-*` 用例；无用例无标签 | — | — | ● | ● |
| G6 隔离 | 无基线指纹不符、无残留 `test_` 数据 | — | ● | ● | ● |
| G7 种子/迁移 | 空库迁移、重复启动、种子校验 | — | — | ● | ● |
| G8 E2E + AC | 26 条 AC 有 E2E/黑盒证据；重启通过 | — | — | — | ● |
| G9 quarantine | 未过期、已登记；release 零容忍 | — | 警告 | 警告 | ● |

- G3/G4 失败退出码 4；G5/G6 失败也按 4，便于和「测试断言失败」区分。
- 门禁阈值只允许上调；下调需架构 + 测试书面同意并记录（沿用 `TEST-STRATEGY.md` 8.3）。

### 6.9 平台映射（不绑定厂商）

| 能力 | GitHub Actions | GitLab CI | 通用要求 |
|---|---|---|---|
| 分片 | `matrix.shard: [1,2,3]` | `parallel: 3` + `CI_NODE_INDEX` | 每个分片独立 `--report-dir` |
| JUnit | 平台 test reporter 读 `test-results/junit/*.xml` | `artifacts:reports:junit` 支持数组 | 不引入第三方 action 作为唯一证据 |
| 产物 | `actions/upload-artifact`，`if: always()` | `artifacts:paths`，`when: always` | 缺失产物视为失败 |
| 缓存 | `actions/cache` | `cache:` | 只缓存 pnpm store 与浏览器 |
| 合并 | 单独 job 读各分片 `summary.json` | 同 | 不重跑测试 |

平台细节在代码落地后补（`TBD-INF-02`）；本文只约束「阶段、命令、产物、门禁」，保证换平台不改变测试语义。

## 7. 失败重试边界

### 7.1 原则

1. **重试是例外，不是稳定性手段**。AC-12 明确要求推荐可复现；靠重试变绿等于承认不可复现，是产品缺陷。
2. 只有「非确定性来自环境、且重试能真正换一个干净环境」时才允许重试；断言失败、契约漂移、覆盖率不达标一律不重试。
3. 重试必须换新数据库、重新执行 setup；不允许在失败状态上「再点一次」。
4. 每次重试都要记录：第几次、首次失败原因、是否最终通过；通过也算 flake，不进「干净通过」统计。
5. 重试次数是硬上限，不因为「快发布了」临时加。

### 7.2 允许与禁止

| 场景 | 单元 | 集成 | 契约 | E2E | 说明 |
|---|:---:|:---:|:---:|:---:|---|
| 断言失败 | 禁止 | 禁止 | 禁止 | 禁止 | 根因是代码或期望，重试只会重复失败 |
| 契约 drift / 生成物 diff | — | — | 禁止 | — | 确定性生成，重试无意义 |
| 覆盖率不达标 | — | — | — | — | 门禁，不重试 |
| 迁移/种子失败 | — | 禁止 | — | — | 数据/代码不匹配，重跑不会变 |
| 隔离违规/基线指纹不符 | — | 禁止 | — | — | 测试基建缺陷，先修基建 |
| 超时 | 禁止 | 禁止 | 禁止 | 禁止 | 先定位慢在哪里，不掩盖 |
| OOM / 进程被杀 | 禁止 | 禁止 | 禁止 | 禁止 | 环境容量问题，调资源或拆用例 |
| `DB_BUSY`（非本用例目标） | — | 禁止 | — | — | 单写者下出现即异常，按缺陷处理 |
| 端口占用 | — | — | — | 允许 1 次 | 重新取临时端口，属环境重试 |
| 浏览器启动失败 | — | — | — | 允许 1 次 | 环境重试，整个 spec 重跑 |
| 静态资源加载失败（非业务断言） | — | — | — | 允许 1 次 | 仅 `@flaky-network` 标签 |
| 依赖安装/浏览器下载网络失败 | — | — | — | — | 阶段级重试 1 次，不产生测试结果 |
| 已登记 flake | — | — | — | 允许 1 次 | 必须有缺陷单与到期日 |
| 推荐确定性/幂等/事务用例 | 禁止 | 禁止 | 禁止 | 禁止 | 这些用例的重试会掩盖 S1 缺陷 |

> 表中 E2E 的「允许 1 次」只在允许重试的档位生效：夜间 `full` 且显式 `--retry-e2e=1`。`release` 与合并主干的 `full` 一律按禁止处理；`pr` 不跑 E2E。

### 7.3 档位与重试预算

| 档位 | 单元/集成/契约 | E2E | 说明 |
|---|---:|---:|---|
| `smoke` | 0 | — | 快反馈，失败就查 |
| `pr` | 0 | — | 不跑 E2E |
| `full` | 0 | 0；夜间显式 1 | 合并主干默认 0；夜间 job 显式 `--retry-e2e=1` |
| `release` | 0 | 0 | 发布判定一次通过 |

**Flake 预算**：单次运行中「重试后通过」的用例占比 ≤ 2%。超过时：

- `full`/`release`：退出码 4，按稳定性门禁失败处理，先治理 flake 再发布；
- `pr`：当前不产生测试级重试；若未来在 PR 预览 job 开 E2E，只记录并警告，不阻断。

**Flake 判定**：同一用例在 14 天内出现 ≥ 3 次「首次失败、重试通过」，或单次运行重试率 > 2%，即登记为 flake。登记必须带缺陷单、责任人、到期日（≤ 14 天）。

### 7.4 Quarantine（隔离区）

| 项 | 约定 |
|---|---|
| 登记文件 | `apps/api/test/quarantine.json`（代码落地时创建；当前为空） |
| 字段 | `testId`、`tags`、`defectId`、`owner`、`reason`、`addedAt`、`expiresAt` |
| 上限 | 同时隔离 ≤ 5 条，且 ≤ 全部用例的 5% |
| 期限 | 默认 14 天，最长 30 天；到期未修复 → 退出码 4 |
| 运行行为 | `pr` 跳过并标注；`full` 跳过并警告；`release` 任何 quarantine 都失败 |
| 禁止 | 用 `skip` 代替登记；无缺陷单的隔离；无限期隔离；把 S1/S2 用例放进隔离区 |

隔离不是「允许不稳定」，而是「把不稳定显式化、限期修复」。到期未修复必须升级为阻断项，不能续期了事。

### 7.5 重试的记录方式

- `summary.json.tests.retried` 统计重试次数；`flakes[]` 记录每条 `{testId, attempts, firstFailure, passedOnRetry}`。
- JUnit 不伪造状态：最终通过就是 `passed`，但在 `system-out` 写 `retry: attempt 2/2, first failure: ...`，避免报告与事实不符。
- 控制台摘要单列 `flaky: N`，不混进 `passed` 的平静数字里。
- CI 评论附 flake 列表与最近 7 天趋势；连续两天上升要有人看。

## 8. 落地清单（代码阶段要建的文件）

> 本节只列「要建什么、为什么」，不写实现。路径以 `ARCHITECTURE.md` 第 5 节为基础扩展。

| 路径 | 作用 | 关键约束 |
|---|---|---|
| `scripts/verify.mjs` | 唯一编排器：参数、阶段、退出码、报告聚合 | 只用 Node 内置模块；`--help` 与本文参数表一致 |
| `scripts/verify.sh` | 无 pnpm 环境垫片 | 只 `exec node`，不复制逻辑 |
| `apps/api/test/support/db.ts` | 临时库、迁移、SAVEPOINT、基线指纹、快照 | 单连接注入；路径护栏 |
| `apps/api/test/support/clock.ts` | 固定时钟与边界时钟 | 默认 `2026-03-15T09:00+08:00` |
| `apps/api/test/support/ids.ts` | 确定性 ID 生成 | 每用例重置 |
| `apps/api/test/support/faults.ts` | 故障注入装饰器 | 只在 UoW/端口层；不碰产品分支 |
| `apps/api/test/fixtures/payloads/` | 合法/非法请求体 | 不写库 |
| `apps/api/test/fixtures/factories/` | 食材/库存/菜单/菜谱工厂 | 走 application 命令；默认值合法 |
| `apps/api/test/fixtures/scenarios/` | 3.7 的场景预设 | 组合工厂，无 SQL |
| `apps/api/test/fixtures/golden/` | 推荐顺序、错误体 | 更新需评审 |
| `apps/api/test/quarantine.json` | 隔离登记 | 当前为空；字段见 7.4 |
| `apps/web/e2e/` | Playwright，按 AC 命名 | 每 spec 独立库/进程；`@isolated` 例外 |
| `test-results/` | 统一产物目录 | 加入 `.gitignore`；不提交 |

`test-results/` 需要补进 `.gitignore`（当前只忽略 `*.log`，不够）。这属于代码阶段的仓库配置变更，不在本次文档任务范围内。

## 9. 待定项与默认建议

| 编号 | 待定 | 影响 | 默认建议 | 关闭条件 |
|---|---|---|---|---|
| `TBD-INF-01` | `scripts/verify.mjs` 的实现与参数解析 | 入口是否真的「一条命令」 | 按第 2 节实现；参数表即验收 | 代码落地后跑通 `--help` 与四个档位 |
| `TBD-INF-02` | CI 平台与流水线文件位置 | 分片、产物、JUnit 接入方式 | 先按 6.9 的平台无关阶段实现；平台定了再补配置 | 第一个 PR 跑通 |
| `TBD-INF-03` | 驱动/ORM 能否单连接 + 嵌套 SAVEPOINT | 决定默认隔离方案 B 是否成立 | 先 spike：外层事务里跑 `complete`/`undo` 并回滚 | spike 通过；否则集成层退回方案 A |
| `TBD-INF-04` | `minimal` 白名单的具体 ID | 集成/契约基线是否稳定 | 3.6 的 8 食材 + 3 菜谱；以种子实际 ID 为准 | 种子定稿 |
| `TBD-INF-05` | 平台是否只接受单个 JUnit 文件 | 是否要合并报告 | 优先多文件 glob；不引合并依赖 | CI 平台验证 |
| `TBD-INF-06` | E2E 午夜跨日守卫 | 夜间跑 E2E 的稳定性 | 检测日期变化后整条重跑 1 次，记环境重试 | 夜间跑 2 周无跨日失败 |
| `TBD-INF-07` | Flake 预算 2% 是否合适 | 稳定性门禁松紧 | 先 2%，用 4 周数据校准 | 有基线后复盘 |
| `TBD-INF-08` | 出站网络守卫的实现方式 | 离线可跑是否可验证 | Node 预加载 + 只允许回环；不引第三方 | spike 通过 |
| `TBD-INF-09` | 分片数 | CI 耗时与成本 | PR 2 片、release 2 片，按实测调整 | 连续 5 次运行有耗时数据 |
| `TBD-INF-10` | 产物保留期与容量负责人 | 归档成本与可追溯 | 按 6.6；30/14/90 天 | 运维确认 |
| `TBD-INF-11` | Windows 原生支持 | 路径、WAL、删除语义 | v0.1 只保证 macOS/Linux；Windows 走 WSL | 有需求再评估 |
| `TBD-INF-12` | SQLite 原生模块 ABI（对应 R8） | CI/开发机 Node 升级即挂 | CI 覆盖目标平台；升级前先跑 `smoke` | 目标平台验证 |

## 10. 本文验收清单

- [ ] 一条命令 `pnpm verify` 能覆盖单元、集成、契约、覆盖率、依赖边界；`release` 追加 E2E、空库、重启。
- [ ] 参数表、档位表、退出码表可直接作为 `scripts/verify.mjs --help` 的验收依据。
- [ ] 食材、库存、菜单、菜谱都有工厂与场景预设；清理只依赖回滚/临时目录，不依赖用例顺序。
- [ ] 外部依赖表说清「真的/假的/为什么」；没有 mock SQLite、没有 mock 业务结果、没有产品测试开关。
- [ ] 隔离方案给出默认（文件级 + SAVEPOINT）与例外（`@isolated`），并写明不满足前提时的回退方案。
- [ ] CI 阶段、分片、缓存、超时、产物、保留期、门禁齐全；失败定位能指到用例、请求 ID、数据快照。
- [ ] 重试边界明确：单元/集成/契约 0 次，E2E 仅夜间 `full` 显式 1 次、release 0 次；flake 有预算与隔离流程。
- [ ] 新增用例的步骤不需要改 CI 或编排器。
- [ ] 当前已知不稳定用例：无（尚无实现代码）；隔离登记文件为空，首次实现后按 7.4 维护。

## 11. 已落地：库存切片冒烟（v0.2）

> 适用任务：`LXXCOOK-8` 库存读写最小闭环。范围只有 `apps/api` 已实现的 3 个 operation 与前端 `/inventory` 页；其余 16 个 operation 是刻意未实现，不在本套件里。

### 12.1 一条命令

```bash
pnpm install            # 首次：分别在 apps/api、apps/web 装依赖；脚本检测到缺依赖时也会自动装
pnpm smoke              # 等价于 node scripts/smoke.mjs；pnpm test 是别名
```

| 场景 | 命令 | 结果 |
|---|---|---|
| 全量冒烟（接口 + 页面） | `pnpm smoke` | 16 条用例，失败退出码 1 |
| 只跑接口 | `pnpm smoke --skip-ui` | 15 条接口用例 + 1 条 UI 记为 `skipped`（报告写明原因） |
| 单条/分组定位 | `pnpm smoke --grep PATCH`、`--grep SMOKE-API-003` | 过滤后 0 条退出码 5 |
| 固定端口排查 | `pnpm smoke --api-port 4100 --web-port 4173` | 端口被占用按环境错误退出 3 |
| 保留现场 | `pnpm smoke --keep-data` | 保留临时数据文件与 Chrome profile，并打印路径 |

脚本做的事（`scripts/smoke.mjs`）：

1. 预检 Node ≥ 22、pnpm 可用；`apps/api`、`apps/web` 缺 `node_modules` 时按锁文件安装。
2. 构建 `apps/api`；需要 UI 时用 `VITE_API_BASE=http://127.0.0.1:<临时端口>` 构建 `apps/web`。
3. 把夹具写到 `os.tmpdir()/lxx-cook-smoke-*/inventory.json`，用该文件启动 API；**不读写 `apps/api/data/inventory.json`**。
4. 起 `vite preview`（临时端口），用本机 Chrome/Chromium `--headless --dump-dom` 渲染 `/inventory`。
5. 顺序执行用例，写 `test-results/summary.json` 与 `test-results/junit/smoke.xml`，最后清理子进程与临时目录。

### 12.2 用例清单（16 条）

| 编号 | 层 | 验什么 | 追溯 |
|---|---|---|---|
| SMOKE-API-001 | api | `/health` 200、`{ok:true}`、带 `X-Request-Id` | 任务描述 |
| SMOKE-API-002 | api | `/inventory` 信封与 11 字段严格等于 `InventoryItemView`，计数正确 | 契约 5.5 |
| SMOKE-API-003 | api | 排序 `expired→soon→fresh→none`、同组 `addedOn` 倒序、`quantity=0` 隐藏 | AC-06 |
| SMOKE-API-004 | api | `q` 按名称过滤、去首尾空格、空结果计数 | AC-07 |
| SMOKE-API-005 | api | `category` + `location` 组合过滤 | AC-07 |
| SMOKE-API-006 | api | `expiryStatus` 三种派生状态过滤 | AC-06 |
| SMOKE-API-007 | api | `limit` 截断 items，`filteredCount` 按结果算 | 契约 5.5 |
| SMOKE-API-008 | api | 非法枚举/`limit=0` → 400 `VALIDATION_FAILED`，错误体与 `X-Request-Id` 一致 | 契约错误模型 |
| SMOKE-UI-001 | ui | `/inventory` 按接口顺序渲染同一份数据、数量文本、备注与空/错态 | AC-06 |
| SMOKE-API-009 | api | PATCH 改数量：响应、落盘文件、列表三处一致 | AC-04 |
| SMOKE-API-010 | api | 同内容重放 200 且不刷新 `updatedAt` | 契约 5.7 |
| SMOKE-API-011 | api | 不同内容 + 过期 `expectedUpdatedAt` → 409 `STALE_WRITE`，数量不变 | 契约 5.7 |
| SMOKE-API-012 | api | `ingredientId` → 400 `IMMUTABLE_FIELD` | 契约 5.7 |
| SMOKE-API-013 | api | 6 类非法请求体逐项 400 + `details.fields` | 契约 5.7 |
| SMOKE-API-014 | api | 不存在 id → 404 `INVENTORY_ITEM_NOT_FOUND` | 契约 5.7 |
| SMOKE-API-015 | api | `quantity=0` 返回 depleted、从列表隐藏、搜索无结果，改回正数恢复 | AC-05 |

### 12.3 确定性、隔离与已知边界

- **不依赖宿主机日期**：夹具按 `Asia/Shanghai` 的「今天」生成 `-1 / +1 / +10 / null` 到期日，跨天跑仍然稳定。
- **不依赖执行顺序**：PATCH 用例各自先读当前值再改；耗尽用例在 `finally` 里恢复原数量。
- **不改产品数据**：只操作临时副本；跑完 `git status` 不应出现 `apps/api/data/inventory.json`。
- **不 mock 被测对象**：真实 Fastify 进程 + 真实 HTTP + 真实浏览器；只构造数据，不替换仓储与响应。
- **UI 用真实 Chrome**：`--dump-dom` 只证明「渲染后的 DOM 与接口一致」，不覆盖交互点击、控制台报错和可访问性；这些留给后续 Playwright E2E。
- **浏览器缺失即环境错误（退出码 3）**，不会静默变绿；确需只跑接口时显式 `--skip-ui`，报告记 `skipped`。
- **不覆盖**：未实现的 16 个 operation、`POST/DELETE /inventory`、鉴权、数据库、并发写压力、契约 drift 门禁。
- **并发限制**：同一工作区并行跑两个 `pnpm smoke` 会同时写 `apps/web/dist` 与 `test-results/`，请用 `--report-dir` 隔离报告，构建产物冲突按环境错误处理。

### 12.4 产物与怎么加用例

| 产物 | 内容 |
|---|---|
| `test-results/summary.json` | 运行标识、阶段计数、失败明细（expected/actual/requestId）、门禁、环境（Node/pnpm/端口/浏览器） |
| `test-results/junit/smoke.xml` | JUnit，CI 可直接解析；失败带 `<failure>`，跳过带 `<skipped>` |
| `test-results/logs/api.log`、`logs/web.log` | 子进程输出；API 用 `LOG_LEVEL=warn`，启动失败时看这里 |

加一条用例：在 `scripts/smoke/cases.mjs` 的 `createCases()` 返回数组里加对象 `{ id, layer, name, tags, fn }`，断言用 `node:assert/strict`；不要改 `scripts/smoke.mjs`。夹具需要新数据时改 `scripts/smoke/fixtures.mjs` 的 `buildInventoryFixture()`，保持「相对今天」的日期写法。

### 12.5 还没接上的部分

- CI 只有 `apps/web` 构建；`pnpm smoke` 尚未进 `.github/workflows/ci.yml`。接的时候需要 runner 自带 Chrome（`ubuntu-latest` 有），并上传 `test-results/`。
- `pnpm verify` / `scripts/verify.mjs`、SQLite 夹具、分片、覆盖率门禁仍按第 2～8 节待落地；在它们实现前，不要把 `verify` 写进任何门禁。

## 12. 变更记录

| 日期 | 版本 | 改了什么 | 为什么 |
|---|---|---|---|
| 2026-11-28 | v0.1 | 初稿：唯一入口 `pnpm verify`、四档位、退出码、工厂、mock 策略、隔离取舍、CI 产物、重试边界 | 代码落地前先把测试基建的契约固定下来，避免各层各写一套跑法 |
| 2026-11-29 | v0.2 | 落地库存切片冒烟：根 `package.json`、`scripts/smoke.mjs`、`scripts/smoke/{harness,cases,fixtures}.mjs`；新增第 11 节；更新 0.2 状态 | 流水线验证任务需要一条真的能跑的接口+页面冒烟命令，先把最小闭环固定下来 |

## 快速开始

| 步骤 | 命令 | 说明 |
|---|---|---|
| 跑库存切片冒烟（现在可用） | `pnpm smoke` | 接口 + 前端 `/inventory` 共 16 条；依赖已装时约 2～3 秒，产物落 `test-results/`。 |
| 只跑接口 | `pnpm smoke --skip-ui` | 显式跳过浏览器用例，报告记 `skipped`。 |
| 只跑单个用例 | `pnpm smoke --grep "SMOKE-API-003"` | 按 id/名称/标签过滤；匹配 0 条退出码 5，不静默通过。 |
| 跑全量回归（尚未实现） | `pnpm verify --profile=full` | 第 2 节的落地契约；`scripts/verify.mjs` 就位前执行会失败。 |

> `pnpm smoke` 是当前唯一可执行的回归入口；`pnpm verify` 仍是设计契约，不要用它做门禁。
