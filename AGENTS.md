# lxx-cook 仓库约定

「李笑笑厨房」的文档、契约与代码仓。v0.1 只有文档和接口契约；v0.2 起前端在 `apps/web/`，后端在 `apps/api/`。

## 目录

```
docs/          产品、架构、接口、UI、测试、运维文档（入口见 docs/README.md）
contracts/     机器可读契约（openapi.yaml）
apps/web/      前端应用（Vite + React + TypeScript）
apps/api/      后端应用（Fastify + TypeScript）
scripts/smoke/ 冒烟用例
docs/MOCK.md   联调用的云端 Mock 地址与切换方式
```

## 开发流程

单人开发，不走多 agent 派活。

1. 从 `develop` 切分支：`feat/<一句话>`、`fix/<一句话>`、`docs/<一句话>`。
2. 改完自己跑一遍 `pnpm smoke`，绿了再提。
3. 推分支，开 PR 到 `develop`，等 CI（web build / api build + test / smoke）绿了合并。
4. 一个切片的改动齐了、CI 绿，由人决定什么时候把 `develop` 合到 `test` 做验收。
5. `test` 验收通过、明确要发版，再合到 `main` 并打 tag。

## 分支

```
main      发布线，只接受 test 来的合并
test      测试线，只接受 develop 的整体合并
develop   集成线，所有开发分支从它切、合回它
```

`develop`/`test`/`main` 都开了保护：不能直接 push，只能走分支 + PR。自己的分支合完就删。

## 提交要求

- 写完立刻 `git add` + `git commit`，不要先做格式自查再提交。
- 提交后最多再查一轮；不要为表格竖线、代码块闭合、空格反复重跑检查。
- 一个提交做一件事，写不完在提交说明里写清剩余工作。
- 不要在文档里写「待补充」占位符，要么写清楚，要么标成待定项并给默认建议。

## 验收标准写法

写成可数条件：操作 → 预期结果 → 判定方式。不要用「流畅」「友好」「合理」这类词。

## 测试怎么跑

```
pnpm install --frozen-lockfile   # 首次，apps/web 与 apps/api 各跑一次
pnpm smoke                        # 16 条：15 接口 + 1 真实浏览器渲染
pnpm smoke --skip-ui              # 只跑接口，约 6 秒
pnpm smoke --grep PATCH           # 只跑匹配用例
```

产物在 `test-results/`，已 gitignore，不提交。

`docs/TEST-INFRA.md` 里写的 `pnpm verify` 全量回归契约尚未实现；当前 `pnpm verify` 只是 `pnpm smoke` 的别名。

接口设计与契约讨论可以用 Apifox（项目 `lxx-cook`，project id `9099631`），但开发和测试流程不依赖它：用例跑 `pnpm smoke`，报告写 `docs/reports/`。

## 测试报告

写进 `docs/reports/TEST-<日期>.md`：跑了什么、通过/失败数、失败项与复现、结论（可验收 / 需返工）。
模板见 `docs/reports/README.md`。

## 缺陷怎么记

发现缺陷不改实现，先记下来再修：

```
标题：缺陷：<现象一句话>
正文：
- 复现：<步骤>
- 预期：<可数条件>
- 实际：<输出或截图路径>
- 影响面：<页面/接口>
```

## 前后端联调

- 后端没实现之前，前端只按 `docs/MOCK.md` 里的云端 Mock 地址开发，不猜后端实现。
- 字段名以 `contracts/openapi.yaml` 为准；Mock 返回的随机数据和契约不一致时，按契约写，把差异记下来。
- 后端就绪后，前端只需改一个环境变量（`VITE_API_BASE`）切到真实后端，不改业务代码。
