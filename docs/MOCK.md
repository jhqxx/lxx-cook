# Mock 与联调地址

## 云端 Mock 基地址

```
https://m1.apifoxmock.com/m1/9099631-0-8976443
```

- 项目：Apifox「lxx-cook」，project id `9099631`。
- 接口契约以 `contracts/openapi.yaml` 为准（19 个端点、58 个数据模型），Mock 由 Apifox 按契约自动生成。
- 举例：`GET {基地址}/inventory`、`GET {基地址}/recommendations`、`GET {基地址}/menus/2026-11-29`。

## 使用规则

1. 前端开发只依赖这个基地址，把它写成环境变量 `VITE_API_BASE`，不要硬编码在组件里。
2. Mock 数据是随机生成的（食材名、数量、日期都不真实），只用来验证页面结构和交互，不要拿它当验收数据。
3. 字段名、类型、必填项以 `contracts/openapi.yaml` 为准。Mock 返回与契约冲突时，按契约写代码，并把差异写成任务。
4. 后端就绪后改 `VITE_API_BASE` 即可切换，不需要改业务代码。

## 维护

契约变更（`contracts/openapi.yaml`）后需要重新导入 Apifox：

```bash
apifox import --project 9099631 --format openapi --file contracts/openapi.yaml
```

导入需要项目已开启「外部 AI 编辑权限 → 主分支直接编辑权限」（已在项目设置里开启）。
