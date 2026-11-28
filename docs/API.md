# 李笑笑厨房 · API 契约说明（v0.1）

| 项 | 内容 |
|---|---|
| 机器可读契约 | [`contracts/openapi.yaml`](../contracts/openapi.yaml)（OpenAPI 3.1） |
| 依据 | `docs/PRD.md`、`docs/ARCHITECTURE.md` 第 6、7 节 |
| 版本 | v0.1 |
| Base URL | `http://127.0.0.1:3000` |
| 业务前缀 | `/api/v1`（`/health` 除外） |
| 鉴权 | v0.1 无鉴权，默认只监听回环地址 |
| 日期/时区 | 日期 `YYYY-MM-DD`；「今天」由服务端按 `Asia/Shanghai` 计算 |

本文是给人读的逐端点说明；字段的机器可读定义、JSON Schema 约束、响应结构与 `x-idempotency` / `x-transaction-boundary` / `x-error-catalog` 扩展，以 `contracts/openapi.yaml` 为准。两份文件冲突时，先修契约再同步本文。

## 1. 通用约定

| 项 | 约定 |
|---|---|
| 编码 | `application/json; charset=utf-8` |
| 成功响应 | 单资源返回对象；列表 `{ items, total }`；创建 201；删除 204 |
| 错误响应 | `{ error: { code, message, details?, requestId } }`，HTTP 状态与 `code` 同时表达失败 |
| 请求追踪 | 所有响应带 `X-Request-Id`，与错误体 `requestId` 一致 |
| ID | 不透明字符串，客户端不得解析；种子用稳定 slug，用户创建用 UUID |
| 数量 | 0～9999，0.5 步长，最多 1 位小数；入库创建必须 > 0 |
| 份数 | 仅 `0.5 / 1 / 1.5 / 2`；`1` = 菜谱基准 2 人份的用量 |
| PATCH | 缺省字段不改；显式 `null` 只清空可空字段；未知字段 400 |
| 列表 | 默认全部；`limit` 可选，1～200；v0.1 无游标分页 |
| 动作 | 状态迁移用 `/complete`、`/undo` 显式动作，不用 PATCH status |
| 版本 | 新增可选字段/枚举值/端点为兼容变更；删字段、改语义升 `/api/v2` |

**公共对象**（完整字段见契约 `components.schemas`）：

- `IngredientView`：`id`、`name`、`aliases`、`category`、`defaultUnit`、`source`。
- `InventoryItemView`：`id`、`ingredient{id,name,category}`、`quantity`、`unit`、`location`、`addedOn`、`expiresOn`、`note`、`expiryStatus`、`daysUntilExpiry`、`updatedAt`。
- `RecipeSummary`：`id`、`name`、`category`、`durationMinutes`、`baseServings`（固定 2）、`mainIngredientCount`。
- `RecipeDetail`：`RecipeSummary` + `ingredients[{ingredientId,displayName,quantity,unit,role}]` + `steps[{seq,text}]` + `source=builtin`。
- `MenuItemView`：`id`、`menuId`、`date`、`meal`、`kind`、`recipe`、`customName`、`servings`、`status`、`doneAt`、`stockImpact`、`deductionSummary`。
- `DeductionLine`：`ingredientId`、`displayName`、`role(main|aux)`、`requiredQuantity`、`unit`、`inventoryItemId`、`beforeQuantity`、`afterQuantity`、`status`、`note`。

## 2. 枚举

| 契约值 | 中文 | 用于 |
|---|---|---|
| `breakfast` / `lunch` / `dinner` / `snack` | 早餐 / 午餐 / 晚餐 / 加餐 | `meal` |
| `fridge` / `freezer` / `pantry` | 冷藏 / 冷冻 / 常温 | `location` |
| `vegetable` / `meat_egg` / `seafood` / `soy` / `staple` / `seasoning` / `other` | 蔬菜 / 肉蛋 / 水产 / 豆制品 / 主食 / 调料 / 其他 | 食材分类 |
| `meat` / `vegetable` / `soup` / `staple` / `other` | 荤菜 / 素菜 / 汤羹 / 主食 / 其他 | 菜谱分类 |
| `main` / `aux` / `seasoning` | 主料 / 辅料 / 调料 | 菜谱用料角色 |
| `recipe` / `custom` | 菜谱 / 自定义 | 菜单项类型 |
| `planned` / `done` | 计划中 / 已做 | 菜单项状态 |
| `expired` / `soon` / `fresh` / `none` | 已过期 / 临期 / 正常 / 无到期日 | 库存临期状态 |
| `ok` / `insufficient` / `missing` / `unit_mismatch` | 可扣 / 不足 / 缺 / 需手动确认 | 扣减行状态 |
| `pending` / `deducted` / `none` | 待扣 / 已扣 / 不扣 | 菜单项库存影响 |
| `empty` / `planned` / `done` | 未排 / 计划中 / 已做 | 菜单完成度 |

## 3. 错误码

统一错误体：`{ "error": { "code": "...", "message": "...", "details": {...}, "requestId": "..." } }`。客户端按 `code` 分支，不解析 `message`；未知 `code` 按 HTTP 状态与文案兜底。

| HTTP | code | 触发 | `details` |
|---|---|---|---|
| 400 | `VALIDATION_FAILED` | 字段缺失、类型/枚举/范围/步长非法、未知字段 | `{ fields: [{path, rule}] }` |
| 400 | `IMMUTABLE_FIELD` | 修改库存的 `ingredientId` | `{ field }` |
| 400 | `CUSTOM_ITEM_NOT_DEDUCTIBLE` | 对 `custom` 条目预览扣减或 `mode=deduct` | `{ menuItemId }` |
| 404 | `INGREDIENT_NOT_FOUND` | 食材不存在 | `{ id }` |
| 404 | `INVENTORY_ITEM_NOT_FOUND` | 库存条目不存在 | `{ id }` |
| 404 | `RECIPE_NOT_FOUND` | 菜谱不存在 | `{ id }` |
| 404 | `MENU_ITEM_NOT_FOUND` | 菜单项不存在 | `{ id }` |
| 409 | `INGREDIENT_TERM_CONFLICT` | 名称/别名与其他食材冲突 | `{ term, ingredientId }` |
| 409 | `INVENTORY_ITEM_EXISTS` | 该食材已有在库条目 | `{ inventoryItemId }` |
| 409 | `MENU_ITEM_DUPLICATE` | 同餐次同菜/同名自定义菜已存在 | `{ menuItemId }` |
| 409 | `MENU_ITEM_DONE` | 对已做条目改/删/预览 | `{ menuItemId, status }` |
| 409 | `STALE_WRITE` | `expectedUpdatedAt` 过期且内容不同 | `{ currentUpdatedAt }` |
| 422 | `DEDUCTION_OVERRIDE_INVALID` | override 指向非 `unit_mismatch` 行、单位不符或数量非法 | `{ ingredientId, reason }` |
| 429 | `RATE_LIMITED` | 预留：远程部署时由网关返回 | `{ retryAfterSeconds }` |
| 500 | `INTERNAL_ERROR` | 未预期异常 | `{ requestId }` |
| 503 | `DB_BUSY` | SQLite 写锁超时 | `{ retryAfterSeconds }` |

## 4. 幂等与事务总表

| 用例 | 幂等语义 |
|---|---|
| `complete` 已做条目 | 200，`replayed=true`，库存不再变化；每个菜单项最多一条有效账本 |
| `undo` 已撤销/未做条目 | 200，`replayed=true`，`restored=[]`、`skipped=[]`，不改数据 |
| `PATCH /inventory/{id}` 相同内容 | 200；即使 `expectedUpdatedAt` 过期也忽略 |
| `PATCH /inventory/{id}` 不同内容 + 过期版本 | 409 `STALE_WRITE` |
| `POST /inventory` 在库重复 | 409，返回既有 `inventoryItemId` |
| `POST /inventory` 已耗尽重复 | 201，复用历史行，不产生第二条 |
| `POST /menus/.../items` 重复 | 409，返回既有 `menuItemId` |
| `DELETE` 库存/菜单项 | 204（不存在也 204；菜单项已做时 409） |
| `GET` / 预览 / 推荐 | 只读，无副作用；推荐同一快照必须同集合同顺序 |

事务边界：`complete` 与 `undo` 各由 `deduction` 创建一个 SQLite 立即写事务，覆盖账本、库存多行、菜单状态，任一步失败整体回滚；`menu` / `inventory` 被编排时复用该事务，不自行开事务。加菜、单条库存修改各自一个短写事务。推荐、列表、预览使用只读一致性快照。写锁超时返回 503 `DB_BUSY`，客户端可重试一次。

---

## 5. 端点明细

### 5.1 `GET /health`

- **用途**：存活与依赖检查；不返回业务数据，不带 `/api/v1` 前缀。
- **入参**：无。
- **返回**：200 `{ status: ok|degraded, db: ok|error, schemaVersion, seedVersion }`；数据库不可用时 503，`status=degraded`、`db=error`。
- **错误码**：无业务错误码；503 为降级状态，不是 `Error` 体。
- **幂等与事务边界**：安全只读，不写库。

### 5.2 `GET /api/v1/ingredients`

- **用途**：食材选择器/搜索，按名称或别名做展示用模糊匹配；推荐匹配不复用该口径。
- **入参**：query `q`（≤20 字，包含匹配）、`category`（食材分类）、`limit`（1～200；缺省全部）。
- **返回**：200 `{ items: IngredientView[], total }`。
- **错误码**：400 `VALIDATION_FAILED`；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：安全只读，一致性读快照。

### 5.3 `POST /api/v1/ingredients`

- **用途**：新建自定义食材；内置食材只读，v0.1 不提供改/删。
- **入参**：body `{ name(1～20), aliases?(≤5 个，每个 1～20), category, defaultUnit(1～5) }`；未知字段 400。
- **返回**：201 `IngredientView`。
- **错误码**：400 `VALIDATION_FAILED`；409 `INGREDIENT_TERM_CONFLICT`（`details.ingredientId` 指向冲突食材）；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：名称/别名归一后是自然键，重复创建返回 409 而非第二条；单个写事务同时写 `ingredient` 与全部 `ingredient_term`。

### 5.4 `GET /api/v1/ingredients/{id}`

- **用途**：食材详情。
- **入参**：path `id`。
- **返回**：200 `IngredientView`。
- **错误码**：404 `INGREDIENT_NOT_FOUND`；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：安全只读。

### 5.5 `GET /api/v1/inventory`

- **用途**：在库列表，只返回 `quantity > 0` 的条目；默认排序 `expired → soon → fresh → none`，同组按 `addedOn` 倒序。
- **入参**：query `q`、`category`、`location`、`expiryStatus`、`limit`。
- **返回**：200 `{ items: InventoryItemView[], totalInStock, filteredCount }`；`totalInStock` 是未过滤在库条数，`filteredCount` 是当前结果数。
- **错误码**：400 `VALIDATION_FAILED`；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：安全只读，一致性读快照。

### 5.6 `POST /api/v1/inventory`

- **用途**：新增库存条目；一种食材最多一条在库记录。
- **入参**：body `{ ingredientId, quantity(>0，0.5 步长), unit(1～5), location, addedOn?, expiresOn?, note? }`；`addedOn` 默认今天且不得晚于今天；`expiresOn` 不得早于 `addedOn`。
- **返回**：201 `InventoryItemView`；命中已耗尽历史行时复用并返回 201。
- **错误码**：400 `VALIDATION_FAILED`；404 `INGREDIENT_NOT_FOUND`；409 `INVENTORY_ITEM_EXISTS`（`details.inventoryItemId` 指向既有条目）；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：以 `ingredientId` 为自然键；在库重复 409，已耗尽重复 201 复用。单个写事务插入/复用并更新耗尽标记。

### 5.7 `PATCH /api/v1/inventory/{id}`

- **用途**：修改数量、单位、位置、加入日期、到期日、备注；数量改为 0 表示耗尽。
- **入参**：path `id`；body 可选字段 `quantity(0～9999, 0.5 步长)`、`unit`、`location`、`addedOn`、`expiresOn`（显式 null 清空）、`note`、`expectedUpdatedAt`；`ingredientId` 不可改，出现即 400 `IMMUTABLE_FIELD`。
- **返回**：200 `InventoryItemView`；`quantity=0` 时返回 `{ depleted: true, item }`，条目从在库列表隐藏（存储层保留墓碑以支持撤销）。
- **错误码**：400 `VALIDATION_FAILED` / `IMMUTABLE_FIELD`；404 `INVENTORY_ITEM_NOT_FOUND`；409 `STALE_WRITE`（`details.currentUpdatedAt`）；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：相同内容重复提交 200，忽略过期版本；不同内容 + 过期版本 409。单个写事务更新一行并同步耗尽标记。

### 5.8 `DELETE /api/v1/inventory/{id}`

- **用途**：手动硬删除库存条目；账本保留但 `inventoryItemId` 置空，之后撤销跳过该行。
- **入参**：path `id`。
- **返回**：204；不存在也 204。
- **错误码**：500 `INTERNAL_ERROR`。
- **幂等与事务边界**：删除幂等；单个写事务删除库存行并置空账本引用。

### 5.9 `GET /api/v1/recipes`

- **用途**：菜谱库列表；菜谱为只读参考数据。
- **入参**：query `q`（菜名包含）、`category`（菜谱分类）、`limit`。
- **返回**：200 `{ items: RecipeSummary[], total }`。
- **错误码**：400 `VALIDATION_FAILED`；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：安全只读。

### 5.10 `GET /api/v1/recipes/{id}`

- **用途**：菜谱详情，含用料（主料/辅料/调料）与编号步骤。
- **入参**：path `id`。
- **返回**：200 `RecipeDetail`；`baseServings=2`、`source=builtin`、`steps` 3～20 步且 `seq` 从 1 开始。
- **错误码**：404 `RECIPE_NOT_FOUND`；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：安全只读。

### 5.11 `GET /api/v1/recommendations`

- **用途**：用当前在库食材找菜；每次重新计算，不缓存，顺序由服务端一次确定。
- **入参**：query `onlyCookable`（默认 false；true 时不返回 missing 组）、`limit`。
- **返回**：200 `RecommendationResponse`：`inventoryItemCount`、`generatedAt`、`groups[{key,title,items}]`、`fallback`、`emptyReason`。每个 item 含 `recipe`、`status`、`missingMainIngredients`、`matchedMainCount`、`mainCount`、`missingCount`。
- **错误码**：400 `VALIDATION_FAILED`；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：安全只读；同一库存与菜谱库重复请求必须同集合、同顺序。排序：可做在前 → `missingCount` 升序 → `matchedMainCount` 降序 → 菜名排序键升序 → `id` 兜底。

### 5.12 `GET /api/v1/menus/{date}`

- **用途**：某天四餐菜单。
- **入参**：path `date`（`YYYY-MM-DD`）。
- **返回**：200 `MenuDayView`：`date`、`meals` 固定 4 项（早餐/午餐/晚餐/加餐），每项 `{ meal, menuId, completeness, items }`；无菜单的餐次 `menuId=null`、`items=[]`、`completeness=empty`。
- **错误码**：400 `VALIDATION_FAILED`；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：安全只读；完成度由条目派生，不单独存储。

### 5.13 `GET /api/v1/menus?from=&to=`

- **用途**：日期区间菜单，用于未来 7 天视图。
- **入参**：query `from`、`to`（均必填，`YYYY-MM-DD`）；`to` 不早于 `from`，跨度 ≤31 天。
- **返回**：200 `{ days: MenuDayView[] }`，按日期升序。
- **错误码**：400 `VALIDATION_FAILED`；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：安全只读。

### 5.14 `POST /api/v1/menus/{date}/{meal}/items`

- **用途**：加菜；菜单不存在时由服务端在同一事务内创建。
- **入参**：path `date`、`meal`；body `{ kind, recipeId?, customName?, servings }`。`kind=recipe`：`recipeId` 必填、`customName` 必须为空；`kind=custom`：`customName` 1～20 字必填、`recipeId` 必须为空；`servings ∈ {0.5,1,1.5,2}`。
- **返回**：201 `MenuItemView`，状态 `planned`。
- **错误码**：400 `VALIDATION_FAILED`；404 `RECIPE_NOT_FOUND`；409 `MENU_ITEM_DUPLICATE`（`details.menuItemId` 指向既有条目）；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：以「日期 + 餐次 + 菜谱/归一化自定义菜名」为自然键，重复加菜 409 不新增。单个写事务：必要时建 `menu` + 插入 `menu_item` + 唯一约束检查；失败全部回滚，不留空菜单。

### 5.15 `PATCH /api/v1/menu-items/{id}`

- **用途**：改份数。
- **入参**：path `id`；body `{ servings }`，仅允许 0.5/1/1.5/2。
- **返回**：200 `MenuItemView`。
- **错误码**：400 `VALIDATION_FAILED`；404 `MENU_ITEM_NOT_FOUND`；409 `MENU_ITEM_DONE`（已做必须先 undo）；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：相同份数重复提交 200、无额外副作用；单个写事务更新一行。

### 5.16 `DELETE /api/v1/menu-items/{id}`

- **用途**：移除菜单项。
- **入参**：path `id`。
- **返回**：204；不存在也 204。
- **错误码**：409 `MENU_ITEM_DONE`（已做必须先 undo）；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：删除幂等；单个写事务删除条目。

### 5.17 `POST /api/v1/menu-items/{id}/deduction-preview`

- **用途**：扣减预览，不写库、不预留库存。
- **入参**：path `id`；body 可选 `{ servings? }`，是 what-if 参数，传了按该份数预览、不传按当前份数，不持久化。
- **返回**：200 `DeductionPreview`：`lines`（仅主料/辅料）、`excludedSeasonings`（调料不扣）、`summary{deductibleCount,insufficientCount,missingCount,unitMismatchCount}`、`canComplete`（recipe 恒 true）；`custom` 条目无预览。
- **错误码**：400 `VALIDATION_FAILED` / `CUSTOM_ITEM_NOT_DEDUCTIBLE`；404 `MENU_ITEM_NOT_FOUND`；409 `MENU_ITEM_DONE`；500 `INTERNAL_ERROR`。
- **幂等与事务边界**：安全只读，不写库、不锁库存；确认时服务端重新计算，预览值不被信任。

### 5.18 `POST /api/v1/menu-items/{id}/complete`

- **用途**：确认已做；`deduct` 扣库存，`mark_only` 只改状态不扣库存。
- **入参**：path `id`；body `{ mode: deduct|mark_only, overrides?, previewedAt? }`。`overrides[{ingredientId,quantity,unit}]` 只允许指向 `unit_mismatch` 行，单位必须与目标库存一致；`previewedAt` 仅用于计算 `changedSincePreview`，不阻塞完成。
- **返回**：200 `CompleteResult`：`item`、`deduction{appliedAt,lines,overridesApplied}`、`replayed`、`changedSincePreview`。`mark_only` 时 `deduction.lines=[]`，不写账本；全部缺料时仍 `stockImpact=deducted` 但 `lineCount=0`。
- **错误码**：400 `VALIDATION_FAILED` / `CUSTOM_ITEM_NOT_DEDUCTIBLE`；404 `MENU_ITEM_NOT_FOUND`；422 `DEDUCTION_OVERRIDE_INVALID`；503 `DB_BUSY`；500 `INTERNAL_ERROR`。已做条目重复调用是 200 `replayed=true`，不是 409。
- **幂等与事务边界**：状态幂等；重复确认不重复扣，已做状态下不能切换 `mode`，需先 undo。单个 SQLite 立即写事务覆盖「读菜单项/菜谱/库存 → 写账本 → 改库存多行 → 改菜单状态」，任一步失败全部回滚（库存、状态、账本都不变）；写锁超时 503，可重试一次。

### 5.19 `POST /api/v1/menu-items/{id}/undo`

- **用途**：撤销已做，按账本相对回补库存。
- **入参**：path `id`；无 body。
- **返回**：200 `UndoResult`：`item`（回到 `planned`）、`restored[{ingredientId,amount,unit,inventoryItemId,capped?}]`、`skipped[{ingredientId,reason:TARGET_DELETED|TARGET_MISSING}]`、`replayed`。回补超过 9999 时截断并标 `capped=true`；目标库存行已删除则跳过，不重建、不报错。
- **错误码**：404 `MENU_ITEM_NOT_FOUND`；503 `DB_BUSY`；500 `INTERNAL_ERROR`。`planned` 条目重复撤销是 200 `replayed=true`，不是 409。
- **幂等与事务边界**：按账本 `amount` 相对回补，不把库存设回 `beforeQuantity`，因此不覆盖扣减后的手动修改；重复撤销不重复回补。单个 SQLite 立即写事务：读有效账本 → 逐行加回库存 → 标记账本撤销 → 菜单回 `planned`；失败全部回滚，`skipped` 是业务结果不是失败。

---

## 6. 契约维护

- `contracts/openapi.yaml` 是唯一机器契约；后续若按架构 D5 引入 Zod → OpenAPI 生成链，生成物必须与本文件语义一致，CI 检查无 drift。
- 新增端点/字段时同步本文与契约；改已有 `code` 含义、删字段、改状态迁移属于破坏性变更，升 `/api/v2`。
- 契约测试至少覆盖：全部端点 2xx、主要 4xx、错误体结构、`complete`/`undo`/删除的幂等重放。
