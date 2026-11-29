# 开发流水线说明

这份文档写清楚：一条需求从进来到合进 develop，中间经过谁、靠什么触发、在哪一步可能断。

## 一、链路

```
需求（你和诸小亮在任务里对话）
   │  诸小亮写 PRD、拆任务
   ▼
评论 handoff:frontend
   │  诸小页：按 UI-SPEC 做页面，先用 Apifox Mock
   ▼
评论 handoff:backend
   │  诸小域：按 contracts/openapi.yaml 在 apps/api 实现接口
   ▼
评论 handoff:integration
   │  诸小页：把 VITE_API_BASE 切到本地后端，验证字段一致
   ▼
评论 handoff:testcase
   │  诸小工：写自动化用例
   ▼
评论 handoff:test
   │  诸小白：跑测试，缺陷写成任务
   ▼
评论 handoff:merge
   │  诸小合：把 hifox-agent/* 分支合进 develop，写台账
   ▼
develop → test → main
```

每个箭头都是一个 HiFox 自动化：触发条件是「任务里出现某条评论短语」，动作是把对应 agent 叫起来在这条任务下开一个会话。

## 二、启动方式

1. 在 lxx-cook 空间建一个任务，把需求写在描述里。
2. 召唤诸小亮（产品），让它写 PRD、拆任务。
3. 要么等它自己发 `handoff:frontend`，要么你手动在任务下评论一句 `handoff:frontend` 起头。
4. 之后每一跳都由上一个 agent 在结束时评论下一跳短语自动触发。

手动补跳：任何一跳没跑起来，直接在任务下评论对应短语即可重新拉起来。

## 三、分支

- agent 从 `develop` 切 `hifox-agent/<agent 拼音>/<任务号>` 干活，干完 push 回同名分支。
- 合并由诸小合统一做，别人的产物它用 `git merge --no-ff` 合进 `develop`。
- `develop` → `test` → `main`，不反向。

## 四、已知限制

1. **单个 agent 一次运行 30 分钟封顶**。超过就被服务端掐断，代码可能还没提交。对策：任务拆小，一个任务只做一件事，写完立刻提交。
2. **触发靠评论短语**。agent 结束时要发一条含短语的评论，否则下一跳不启动。指令里已约定「短语只出现一次、只发一条」，但这条规则还没经过多次验证。
3. **Mock 是随机数据**。Apifox 默认按 Schema 随机生成，字段名对但内容是假的（会出现人名当菜名）。要看真实效果，得在 Apifox 里给接口写固定 Mock，或者等后端跑起来切真接口。
4. **CI 只检查前端能否构建**。后端和测试的流水线还没接上。

## 五、怎么判断某一跳有没有真的跑起来

```bash
# 任务对话列表（看每个 agent 是否被拉起）
hifox task view <task-id> --json

# 某次运行的状态与错误
hifox run view <run-id> --json

# 本地仓库看分支有没有产物
cd ~/projects/personal/lxx-cook && git fetch origin && git branch -r | grep hifox-agent
```
