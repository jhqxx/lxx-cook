# 开发流水线

每一步由人指派，agent 不做自动接力。

## 一、角色

| 角色 | 建任务 | 负责 | 可写 |
|---|---|---|---|
| 诸小亮 产品 | 是 | 需求拆解、验收标准 | docs/PRD.md |
| 诸小构 架构 | 是 | 技术方案、决策 | docs/ARCHITECTURE.md |
| 诸小域 DDD 后端 | 否 | 接口实现、契约 | docs/API.md、contracts/openapi.yaml、apps/api/** |
| 诸小页 前端 | 否 | 页面与联调 | docs/UI-SPEC.md、apps/web/** |
| 诸小白 测试-白盒 | 是 | 单测、回归策略 | docs/TEST-STRATEGY.md |
| 诸小黑 测试-黑盒 | 是 | 端到端用例 | docs/TEST-CASES.md |
| 诸小工 测试开发 | 是 | 回归入口、夹具、CI | docs/TEST-INFRA.md、scripts/** |
| 诸小运 运维 | 否 | 部署、备份、回滚 | docs/RUNBOOK.md |
| 诸小合 集成与合并 | 否 | 合并三个分支 | docs/MERGES.md |

建任务的角色在任务正文最后写一行 `建议处理人：<角色>（理由）`，但不设处理人。

## 二、一次任务怎么走

1. 产品/架构/测试建任务，状态「进行中」，正文四段：做什么、不做什么、验收标准、涉及文件。
2. 人在网页把处理人指派给第一个角色。任务在可执行状态才会真跑。
3. agent 执行：`hifox repo checkout`（基线 develop）→ 从 develop 切 `hifox-agent/<拼音>/<任务号>` → 改 → 提交 → `hifox repo push` 推回同名分支 → 在任务下汇报（做了什么、分支与提交、跑了哪些验证、剩下什么、建议下一步是谁）。
4. 人看汇报，决定指派下一个角色，或者打回返工。
5. 一个切片的开发改动齐了，指派诸小合合进 develop。
6. 指派诸小合把 develop 整体合到 test。
7. 指派测试在 test 上跑验收：接口用例与报告在 Apifox（套件 `45365`，project `9099631`，环境 `50783918`），跑完把报告链接贴回任务；测试代码与手工用例跟着 develop 走，随 develop 进 test。
8. 验收通过且人明确要求，指派诸小合把 test 合到 main。

## 三、分支

```
main      发布线，只接受 test 来的合并
test      测试线，只接受 develop 的整体合并；黑盒与端到端在这里跑
develop   集成线，所有开发分支从它切、合回它
```

- 只有诸小合往 develop/test/main 推，其它角色只推自己的 `hifox-agent/*` 分支。
- test 上发现问题不在 test 上改：写缺陷任务，回 develop 修，修完再合 test 重测。
- 反向合并需要人工确认。

### 保护规则

`develop` 和 `test` 已开启分支保护：

- 不能直接 push，任何改动都要开 PR。
- PR 必须通过 CI（`web build`、`api build + test`、`smoke`）才能合并。冒烟跑 16 条用例，含真实浏览器渲染 `inventory` 页。
- 分支必须与最新提交同步（strict）。
- 不允许 force push，不允许删除分支。
- 审批数为 0：谁开 PR 谁合并，但 CI 必须绿。

`main` 同样保护，额外多一道来源守卫：

- 必须通过 `web build`、`api build + test`、`release source guard` 三个检查。
- `release source guard` 会核对这个 PR 是否包含 `origin/test` 的全部提交；不包含直接失败，保证 main 只接收 test 上验收过的内容。
- 发版：人确认后指派诸小合开 test → main 的 PR，CI 全绿再合并，合并后打 tag。

## 四、交接为什么靠人

agent 之间没有可靠的自动接力：早先试过评论短语触发，问题一是字符串匹配会把正文里的提及也当成发送，二是同一跳被触发两次时两个 run 互相打架。现在六个触发器已停用，链路推进只由人决定。

## 五、怎么确认某一跳真的跑了

```
hifox run list --task <任务 id> --json
hifox run view <run id> --json
git fetch origin && git branch -r --list 'origin/hifox-agent/*'
```

## 六、已知限制

- 任务状态不会随运行自动变，需要人改。
- agent 单次运行上限：诸小亮/测试角色 1200 秒，诸小构/域/页 1800 秒，诸小运 1500 秒；机器级会话最长 2400 秒、空闲 300 秒回收。
- 一跳跃 15 分钟以内，超过说明任务拆得太大。
- 合并冲突由诸小合处理，解不了会 abort 并在台账里写明。

## 七、实验记录

| 日期 | 任务 | 结论 |
|---|---|---|
| 2026-11-29 | LXXCOOK-8 库存读写最小闭环 | 五跳（后端→联调→用例→测试→合并）全绿，耗时 52 分钟，全部合入 develop |
| 2026-11-30 | test 补齐 | 把 develop 整体合入 test，`pnpm smoke` 在 test 上 16/16 通过；冒烟已进 CI，三条分支都要求这个检查 |
