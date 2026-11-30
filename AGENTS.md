# lxx-cook 仓库约定

这个仓库是「李笑笑厨房」项目的文档、契约与代码仓。v0.1 只有文档和接口契约；v0.2 起前端代码在 `apps/web/`，后端代码在 `apps/api/`（落地后补目录说明）。

## 目录

```
docs/      产品、架构、接口、UI、测试、运维文档（入口见 docs/README.md）
contracts/ 机器可读契约（openapi.yaml）
apps/web/  前端应用（Vite + React + TypeScript）
docs/MOCK.md  联调用的云端 Mock 地址与切换方式
```

## 角色与边界

每个角色只写自己那部分，越界的东西写成任务或建议，不要直接改别人的文件：

| 角色 | 可写 | 不可写 |
|---|---|---|
| 产品（诸小亮） | docs/PRD.md | 架构、接口、代码 |
| 架构（诸小构） | docs/ARCHITECTURE.md | 源码、其它文档 |
| DDD 后端（诸小域） | docs/API.md、contracts/openapi.yaml、apps/api/** | 前端代码、PRD、架构 |
| 前端（诸小页） | docs/UI-SPEC.md、apps/web/** | 后端契约、apps/api/** |
| 测试-白盒（诸小白） | docs/TEST-STRATEGY.md | 实现、黑盒用例 |
| 测试-黑盒（诸小黑） | docs/TEST-CASES.md | 实现、白盒策略 |
| 测试开发（诸小工） | docs/TEST-INFRA.md | 业务实现 |
| 运维（诸小运） | docs/RUNBOOK.md | 应用配置、源码 |

## 提交要求

- 写完立刻 `git add` + `git commit`，不要先做格式自查再提交。
- 提交后最多再查一轮；不要为表格竖线、代码块闭合、空格反复重跑检查命令。
- 一个任务只做一件事，写不完在提交说明里写清剩余工作。
- `develop`/`test` 受保护：不要直接 push，改动推自己的 `hifox-agent/*` 分支后开 PR，CI 绿了再合。
- 不要在文档里写「待补充」占位符，要么写清楚，要么明确标成待定项并给默认建议。

## 验收标准写法

写成可数条件：操作 → 预期结果 → 判定方式。不要用「流畅」「友好」「合理」这类词。

## 流程

每一步由人指派，agent 不做自动接力。完整说明见 [docs/PIPELINE.md](docs/PIPELINE.md)。

- 执行完自己这一跳就停：提交、推分支、在任务下汇报做了什么与建议下一步，然后等下一次指派。
- 不要写交接标记，也不要替别人开始下一步。
- 建任务的角色（产品、架构、测试）在正文最后写一行 `建议处理人：<角色>（理由）`，但不设处理人。


## 分支模型

```
main      发布线，只接受来自 test 的合并，由人决定何时发
test      测试线，只接受来自 develop 的整体合并；黑盒与端到端测试在这条线上跑
develop   集成线，所有开发改动都从这条分支出发，合回这条分支
```

规则：

- 开发任务从 develop 切分支（`hifox-agent/<拼音名>/<任务号>`），改完合回 develop，不直接提交到 test 或 main。
- 一个切片的改动全部进了 develop、CI 绿了，才由合并角色（诸小合）把 develop 整体合到 test。一次合并代表一个候选版本。
- 黑盒与端到端测试在 test 上跑；白盒单测和测试代码跟着 develop 走，随 develop 进 test 一起执行。
- test 上发现问题，不在 test 上直接改：写成缺陷任务，回 develop 修，修完再合到 test 重测。
- test 验收通过、人明确要求，才合到 main。反向合并（test→develop、main→test）需要人工确认。
- 合并动作只由诸小合做，其它角色不许 push 到 develop/test/main。


## 测试怎么跑

唯一可执行入口（applies to 现在所有代码）：

```
pnpm install --frozen-lockfile   # 首次，apps/web 与 apps/api 各跑一次
pnpm smoke                        # 16 条用例：15 接口 + 1 真实浏览器渲染
pnpm smoke --skip-ui               # 只跑接口，约 6 秒
pnpm smoke --grep PATCH            # 只跑匹配用例
```

产物在 `test-results/summary.json` 与 `test-results/junit/smoke.xml`，已 gitignore，不提交。

`docs/TEST-INFRA.md` 里写的 `pnpm verify` 等全量回归契约尚未实现；当前 `pnpm verify` 只是 `pnpm smoke` 的别名。

### 用例与报告在 Apifox

接口用例、场景用例、测试套件与测试报告都在 Apifox（项目 `lxx-cook`，project id `9099631`），仓库只放跑法和结论摘要。

```
# 跑套件（11 条单接口用例 + 1 个库存读写闭环场景）并把报告上传到 Apifox
apifox test-suite run 45365 --project 9099631 --environment 50783918 \
  --reporters cli,json,junit --out-dir test-results/apifox --out-file result.json --upload-report

# 看历史报告
apifox test-report list --project 9099631
apifox test-report get <REPORT_ID> --project 9099631
```

- 环境 `本机 API（127.0.0.1:4000）` id `50783918`；后端没起时先 `pnpm --dir apps/api dev`。
- 套件只覆盖已实现接口（GET /health、GET /inventory、PATCH /inventory/{id}）；契约里其余 16 个 operation 实现后要补用例，补完把 id 加进套件。
- 报告以 Apifox 云端为准（运行结果页可分享链接）；仓库 `docs/reports/TEST-<日期>.md` 只写结论、数字和链接。

## 测试任务怎么做

测试角色被指派后：

1. `hifox repo checkout --ref test`（验收跑在 test 上），从 test 切分支 `hifox-agent/<拼音>/<任务号>`
2. 起后端：`pnpm --dir apps/api dev`（端口 4000，只绑 127.0.0.1）
3. 跑 Apifox 套件：`apifox test-suite run 45365 --project 9099631 --environment 50783918 --reporters cli,json,junit --out-dir test-results/apifox --out-file result.json --upload-report`，把输出里的报告链接贴进汇报
4. 跑 `pnpm smoke` 做交叉验证，命令与输出原样贴进汇报
5. 按 `docs/TEST-CASES.md` 逐条核对，未自动化的用例手工跑并记录
6. 有问题不要改实现，建缺陷任务（见下），并在 report 里附 Apifox 报告链接
7. 结论写进 `docs/reports/TEST-<日期>.md`（数字 + Apifox 链接），随分支提交

## 缺陷任务模板

```
标题：缺陷：<现象一句话>
正文：
- 复现：<步骤>
- 预期：<可数条件>
- 实际：<输出或截图路径>
- 影响面：<页面/接口>
- 建议处理人：<角色>（理由）
```

缺陷任务由测试角色建，不设处理人，等人工指派。

## 前后端联调

- 后端没实现之前，前端只按 `docs/MOCK.md` 里的云端 Mock 地址开发，不猜后端实现。
- 字段名以 `contracts/openapi.yaml` 为准；Mock 返回的随机数据和契约不一致时，按契约写，把差异写成任务。
- 后端就绪后，前端只需改一个环境变量（`VITE_API_BASE`）切到真实后端，不改业务代码。
