# apps/api · 李笑笑厨房后端（v0.1 最小库存读写）

Node 22+ / Fastify 5 / TypeScript / pnpm。只实现本任务点名的一条读写链：健康检查、库存列表、改库存数量。数据落 `data/inventory.json`，不接数据库。

## 启动

```bash
cd apps/api
pnpm install
pnpm dev        # tsx watch，默认 http://127.0.0.1:4000
pnpm build      # 产物在 dist/
pnpm start      # node dist/main.js
```

- 监听地址固定 `127.0.0.1`，端口默认 `4000`（`PORT` 可覆盖，仅用于本机排障）。
- `INVENTORY_DATA_FILE` 可指向别的数据文件；默认 `apps/api/data/inventory.json`。
- `LOG_LEVEL` 控制 Fastify 日志级别，默认 `info`。

## 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 存活检查，返回 `{ "ok": true }` |
| GET | `/inventory` | 在库列表，只返回 `quantity > 0` |
| PATCH | `/inventory/{id}` | 改数量/单位/位置/日期/备注；`quantity=0` 表示耗尽 |

### curl

```bash
curl -s http://127.0.0.1:4000/health
curl -s http://127.0.0.1:4000/inventory
curl -s -X PATCH http://127.0.0.1:4000/inventory/inv_tomato \
  -H 'Content-Type: application/json' \
  -d '{"quantity":5.5}'
```

列表响应与契约 `InventoryListResponse` 一致：`{ items, totalInStock, filteredCount }`。库存条目字段严格按 `InventoryItemView`，共 11 个：`id`、`ingredient{id,name,category}`、`quantity`、`unit`、`location`、`addedOn`、`expiresOn`、`note`、`expiryStatus`、`daysUntilExpiry`、`updatedAt`。

`PATCH` 的成功响应是 `InventoryItemView`；结果数量为 0 时返回 `{ "depleted": true, "item": ... }`（契约 `DepletedInventoryItemResponse`）。`ingredientId` 出现即 400 `IMMUTABLE_FIELD`；未知字段 400 `VALIDATION_FAILED`；`expectedUpdatedAt` 内容相同则忽略、内容不同且版本不一致则 409 `STALE_WRITE`。错误统一为 `{ error: { code, message, details?, requestId } }`，所有响应带 `X-Request-Id`。

`GET /inventory` 支持契约里的 `q`、`category`、`location`、`expiryStatus`、`limit`；排序 `expired → soon → fresh → none`，同组 `addedOn` 倒序，`id` 兜底。

## 数据文件

```json
{
  "items": [
    {
      "id": "inv_tomato",
      "ingredient": { "id": "ing_tomato", "name": "番茄", "category": "vegetable" },
      "quantity": 6,
      "unit": "个",
      "location": "fridge",
      "addedOn": "2026-11-26",
      "expiresOn": "2026-11-30",
      "note": "番茄炒蛋用",
      "updatedAt": "2026-11-26T09:30:00+08:00"
    }
  ]
}
```

`expiryStatus`、`daysUntilExpiry` 由服务端按 `Asia/Shanghai` 的「今天」派生，不落盘。写入先写临时文件再 `rename`，并在进程内串行化。

## 分层

```
src/domain/          聚合与不变量、仓储接口、领域错误、时间规则
src/application/     用例：listInventory / patchInventoryItem
src/infrastructure/  JsonInventoryRepository（JSON 文件实现）
src/interface/http/  Fastify 路由、DTO、错误到 HTTP 的映射
src/main.ts          组装依赖并监听 127.0.0.1
```

以后接 SQLite 时只新增一个 `InventoryRepository` 实现并在 `main.ts` 换装配，用例与路由不动。

## 与契约 v0.1 的已知差异（本任务刻意为之）

1. **端口 4000、路径无 `/api/v1`**：本任务和 `apps/web` 的 `client.ts` 都按 `/inventory` 调用；契约写的是 `127.0.0.1:3000` + `/api/v1`。等前后端接通后再决定是改契约还是加前缀。
2. **`/health` 返回 `{ok:true}`**：按任务要求；契约的 `HealthResponse` 是 `{status,db,schemaVersion,seedVersion}`。本切片没有数据库，无法给出 `db/schemaVersion`。
3. **`q` 只匹配食材名**：本切片没有食材目录与别名字段，契约里的「名称或别名」暂只做到名称。
4. **只实现三个端点**：`POST/DELETE /inventory`、食材、菜谱、推荐、菜单、扣减均未实现；按任务要求不写认证、不接数据库、不写测试。
5. **CORS 放开为 `*`**：仅本机联调用，方便前端把 `VITE_API_BASE` 切到 `http://127.0.0.1:4000`；远程部署前必须收紧。
