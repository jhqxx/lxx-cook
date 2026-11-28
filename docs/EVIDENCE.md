# 验收证据台账

每个 agent 在 HiFox 里的执行记录与仓库产出的对应关系。核对方式：先 `git show <commit>` 看内容，再 `hifox run view <run>` 看当时它读了什么、跑了什么命令。

| 角色 | Agent | 任务 | run | 提交 | 产物 | 体积 |
|---|---|---|---|---|---|---|
| 产品 | 诸小亮 | 写 v0.1 PRD | ef2f253a | d9f6213 | docs/PRD.md | 28,317 B |
| 架构 | 诸小构 | 写架构设计与 ADR | adca4f10 | 637e5f4 | docs/ARCHITECTURE.md | 75,287 B |
| DDD 后端 | 诸小域 | 把架构第 6、7 节落成接口契约 | e1ac87d1 | 8b87dc0 | contracts/openapi.yaml + docs/API.md | 56 KB + 18,739 B |
| 前端 | 诸小页 | 写 UI 规格 | 4ced9404 | 3012195 | docs/UI-SPEC.md | 60,578 B |
| 测试-白盒 | 诸小白 | 写测试策略 | 200d67a9 | db197ab | docs/TEST-STRATEGY.md | 46,664 B |
| 测试-黑盒 | 诸小黑 | 写黑盒用例 | 0f330894 | a925cb9 | docs/TEST-CASES.md | 59,719 B |
| 测试开发 | 诸小工 | 写测试基建设计 | ed486517（取消后人工收口） | cea9275 | docs/TEST-INFRA.md | 62,114 B |
| 运维 | 诸小运 | 写运维手册 | 5678fb0a | a8ce73b | docs/RUNBOOK.md | 31,544 B |

## 怎么复核

```bash
# 1. 看某次改动是谁、改了什么
git log --oneline --all
git show d9f6213 --stat

# 2. 看 agent 当时怎么干的（工具调用与命令）
hifox run view ef2f253a

# 3. 看它留下的分支
git branch -a | grep hifox-agent
```

## 已知偏差

- 诸小构与诸小工两次 run 因为反复自查不提交被人工取消，文档由我检查后手工提交；内容未改写，只做了提交动作。
- 诸小亮、诸小黑、诸小运、诸小白、诸小域、诸小页六次是 agent 自己提交的，commit message 与作者信息保留原样。
- 八个 agent 的共同指令里有硬约束：只写各自负责的文档、不碰源码；架构与测试类只写 docs/*.md，DDD 后端可写 contracts/openapi.yaml。

## 指令规则验证（2026-11-29）

把「先提交、后自查」写进八个 agent 的指令后，用两个小任务回测原先最容易空转的两个角色：

| 角色 | run | 结果 | 从启动到提交 |
|---|---|---|---|
| 诸小构 | 335c1d6d | 自动提交 62bcc26 | 约 2 分半 |
| 诸小工 | 26df9a93 | 自动提交 68a871e | 约 1 分 15 秒 |

改规则之前，这两个角色分别空转到 25 分钟和 12 分钟仍未提交，需要人工取消并手工收口。现在同样的角色、同样类型的任务，都在 3 分钟内自己交付了。
