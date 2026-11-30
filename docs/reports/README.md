# 测试报告

测试任务结束时在这里提交一份 `TEST-<日期>.md`，命名如 `TEST-2026-12-01.md`。

必填内容：

```
# 测试报告 <日期>

- 环境：test @ <commit>
- 执行人：<agent 名>
- 命令：pnpm smoke（或 --skip-ui / --grep）
- 结果：16 total, X passed, Y failed, Z skipped
- 耗时：<秒>

## 失败项
（每条：用例 id、现象、复现步骤、期望、实际）

## 未覆盖
（TEST-CASES.md 里本次没跑的用例，标原因）

## 结论
可验收 / 需返工（返工项对应的缺陷任务编号）
```
