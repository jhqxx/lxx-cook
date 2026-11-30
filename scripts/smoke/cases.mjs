/**
 * 库存切片冒烟用例（v0.1）：
 * - apps/api：GET /health、GET /inventory、PATCH /inventory/{id}
 * - apps/web：/inventory 页面能读到与接口同一份数据
 *
 * 只断言契约与任务描述里写明的行为；契约未实现的 16 个 operation 不在本切片内。
 */

import assert from 'node:assert/strict';

import { daysBetween } from './fixtures.mjs';

const EXPIRY_STATUSES = ['expired', 'soon', 'fresh', 'none'];
const LOCATIONS = ['fridge', 'freezer', 'pantry'];
const CATEGORIES = ['vegetable', 'meat_egg', 'seafood', 'soy', 'staple', 'seasoning', 'other'];

const VIEW_KEYS = [
  'addedOn',
  'daysUntilExpiry',
  'expiresOn',
  'expiryStatus',
  'id',
  'ingredient',
  'location',
  'note',
  'quantity',
  'unit',
  'updatedAt',
].sort();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const QUANTITY_STEP = 0.5;
const quantityFormatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });

function formatQuantity(quantity, unit) {
  const amount = quantityFormatter.format(quantity);
  return unit ? `${amount} ${unit}` : amount;
}

function expiryStatusOf(days) {
  if (days === null) return 'none';
  if (days < 0) return 'expired';
  if (days <= 3) return 'soon';
  return 'fresh';
}

function assertInventoryView(item, today, label, { allowZero = false } = {}) {
  assert.ok(item && typeof item === 'object' && !Array.isArray(item), `${label}: 应为对象`);
  assert.deepEqual(Object.keys(item).sort(), VIEW_KEYS, `${label}: 字段集合应严格等于 InventoryItemView`);

  assert.equal(typeof item.id, 'string', `${label}.id`);
  assert.ok(item.id.length > 0, `${label}.id 不能为空`);

  assert.ok(item.ingredient && typeof item.ingredient === 'object', `${label}.ingredient`);
  assert.deepEqual(
    Object.keys(item.ingredient).sort(),
    ['category', 'id', 'name'],
    `${label}.ingredient 字段集合`,
  );
  assert.equal(typeof item.ingredient.id, 'string', `${label}.ingredient.id`);
  assert.equal(typeof item.ingredient.name, 'string', `${label}.ingredient.name`);
  assert.ok(CATEGORIES.includes(item.ingredient.category), `${label}.ingredient.category 枚举`);

  assert.equal(typeof item.quantity, 'number', `${label}.quantity 类型`);
  const minimum = allowZero ? 0 : 1;
  assert.ok(
    item.quantity >= minimum && item.quantity <= 9999,
    `${label}.quantity 应在 ${minimum}..9999`,
  );
  assert.ok(Number.isInteger(item.quantity / QUANTITY_STEP), `${label}.quantity 应为 0.5 的倍数`);

  assert.equal(typeof item.unit, 'string', `${label}.unit 类型`);
  const unitLength = [...item.unit].length;
  assert.ok(unitLength >= 1 && unitLength <= 5, `${label}.unit 长度应为 1..5`);
  assert.ok(LOCATIONS.includes(item.location), `${label}.location 枚举`);
  assert.match(item.addedOn, DATE_RE, `${label}.addedOn 日期格式`);
  assert.ok(item.expiresOn === null || DATE_RE.test(item.expiresOn), `${label}.expiresOn 应为 date 或 null`);
  assert.equal(typeof item.note, 'string', `${label}.note 类型`);
  assert.ok([...item.note].length <= 50, `${label}.note 最长 50 字`);
  assert.ok(EXPIRY_STATUSES.includes(item.expiryStatus), `${label}.expiryStatus 枚举`);
  assert.ok(
    item.daysUntilExpiry === null || Number.isInteger(item.daysUntilExpiry),
    `${label}.daysUntilExpiry 应为整数或 null`,
  );
  assert.match(item.updatedAt, DATETIME_RE, `${label}.updatedAt 应为 RFC3339`);

  const days = item.expiresOn === null ? null : daysBetween(today, item.expiresOn);
  assert.equal(item.daysUntilExpiry, days, `${label}.daysUntilExpiry 应等于到期日−今天`);
  assert.equal(item.expiryStatus, expiryStatusOf(days), `${label}.expiryStatus 应由到期日派生`);
}

function assertErrorResponse(response, { status, code }, label) {
  assert.equal(response.status, status, `${label}: HTTP 状态`);
  assert.ok(
    response.json && typeof response.json === 'object' && response.json.error,
    `${label}: 错误体应为 {error:{code,message,requestId}}，实际 ${response.text}`,
  );
  const error = response.json.error;
  assert.equal(error.code, code, `${label}: error.code`);
  assert.equal(typeof error.message, 'string', `${label}: error.message 类型`);
  assert.ok(error.message.length > 0, `${label}: error.message 不能为空`);
  assert.equal(typeof error.requestId, 'string', `${label}: error.requestId 类型`);
  assert.equal(error.requestId, response.requestId, `${label}: 错误体 requestId 应与 X-Request-Id 一致`);
}

function parseInventoryRows(html) {
  const rows = [];
  const rowPattern = /<li class="inventory-row">([\s\S]*?)<\/li>/g;

  for (const match of html.matchAll(rowPattern)) {
    const block = match[1];
    const name = block.match(/<strong class="inventory-row__name">([\s\S]*?)<\/strong>/);
    const quantity = block.match(/<div class="inventory-row__quantity">[\s\S]*?<strong>([\s\S]*?)<\/strong>/);
    const note = block.match(/<span class="inventory-row__note">([\s\S]*?)<\/span>/);
    rows.push({
      name: decodeHtml(name ? name[1] : ''),
      quantity: decodeHtml(quantity ? quantity[1] : ''),
      note: decodeHtml(note ? note[1] : ''),
    });
  }

  return rows;
}

function decodeHtml(text) {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&#39;', "'");
}

export function createCases({ api, fixture, renderInventoryPage, inventoryUrl, readDataFile }) {
  const { today } = fixture;
  const freshItems = fixture.items.filter((item) => item.quantity > 0);

  return [
    {
      id: 'SMOKE-API-001',
      layer: 'api',
      name: 'GET /health 返回 {ok:true} 与请求追踪头',
      tags: ['@smoke', '@health'],
      fn: async () => {
        const response = await api.call('GET', '/health');

        assert.equal(response.status, 200);
        assert.deepEqual(response.json, { ok: true }, '健康检查响应体');
        assert.match(
          response.headers.get('content-type') ?? '',
          /^application\/json/,
          'Content-Type 应为 application/json',
        );
        assert.ok(response.requestId, '响应必须带 X-Request-Id');
      },
    },

    {
      id: 'SMOKE-API-002',
      layer: 'api',
      name: 'GET /inventory 返回契约结构、11 字段与在库计数',
      tags: ['@smoke', '@AC-06'],
      fn: async () => {
        const response = await api.call('GET', '/inventory');

        assert.equal(response.status, 200, `响应体：${response.text}`);
        const body = response.json;
        assert.deepEqual(Object.keys(body).sort(), ['filteredCount', 'items', 'totalInStock']);
        assert.ok(Array.isArray(body.items), 'items 应为数组');
        assert.equal(body.items.length, fixture.expected.filteredCount, 'items 条数');
        assert.equal(body.totalInStock, fixture.expected.totalInStock, 'totalInStock 未过滤在库条数');
        assert.equal(body.filteredCount, fixture.expected.filteredCount, 'filteredCount 当前结果数');

        for (const [index, item] of body.items.entries()) {
          assertInventoryView(item, today, `items[${index}] ${item.id ?? ''}`);
        }
      },
    },

    {
      id: 'SMOKE-API-003',
      layer: 'api',
      name: 'GET /inventory 排序 expired→soon→fresh→none，隐藏 quantity=0',
      tags: ['@smoke', '@AC-06'],
      fn: async () => {
        const response = await api.call('GET', '/inventory');
        assert.equal(response.status, 200);

        const ids = response.json.items.map((item) => item.id);
        assert.deepEqual(ids, fixture.inStockIds, '在库顺序');
        assert.ok(!ids.includes(fixture.hiddenId), 'quantity=0 的条目不应出现在列表');

        const byId = new Map(response.json.items.map((item) => [item.id, item]));
        assert.equal(byId.get('inv_milk').expiryStatus, 'expired', '牛奶已过期');
        assert.equal(byId.get('inv_tomato').expiryStatus, 'soon', '番茄临期');
        assert.equal(byId.get('inv_egg').expiryStatus, 'fresh', '鸡蛋正常');
        assert.equal(byId.get('inv_rice').expiryStatus, 'none', '大米无到期日');
        assert.equal(byId.get('inv_rice').daysUntilExpiry, null, '无到期日 daysUntilExpiry 为 null');
        assert.equal(byId.get('inv_tomato').daysUntilExpiry, 1, '番茄 daysUntilExpiry');
      },
    },

    {
      id: 'SMOKE-API-004',
      layer: 'api',
      name: 'GET /inventory?q= 按名称过滤，空结果计数正确',
      tags: ['@AC-07'],
      fn: async () => {
        const byName = await api.call('GET', '/inventory?q=%E8%9B%8B');
        assert.equal(byName.status, 200);
        assert.deepEqual(byName.json.items.map((item) => item.id), ['inv_egg'], 'q=蛋 只匹配鸡蛋');
        assert.equal(byName.json.totalInStock, 5, 'totalInStock 不受过滤影响');
        assert.equal(byName.json.filteredCount, 1, 'filteredCount 为当前结果数');

        const padded = await api.call('GET', '/inventory?q=%20%E7%95%AA%E8%8C%84%20');
        assert.deepEqual(padded.json.items.map((item) => item.id), ['inv_tomato'], 'q 应去首尾空格');

        const empty = await api.call('GET', '/inventory?q=zzz');
        assert.equal(empty.status, 200);
        assert.deepEqual(empty.json.items, [], '无匹配时 items 为空数组');
        assert.equal(empty.json.totalInStock, 5, '无匹配时 totalInStock 仍为在库总数');
        assert.equal(empty.json.filteredCount, 0, '无匹配时 filteredCount 为 0');
      },
    },

    {
      id: 'SMOKE-API-005',
      layer: 'api',
      name: 'GET /inventory 分类 + 位置组合过滤',
      tags: ['@AC-07'],
      fn: async () => {
        const meatEgg = await api.call('GET', '/inventory?category=meat_egg&location=fridge');
        assert.equal(meatEgg.status, 200);
        assert.deepEqual(meatEgg.json.items.map((item) => item.id), ['inv_egg']);

        const stapleFreezer = await api.call('GET', '/inventory?category=staple&location=freezer');
        assert.deepEqual(stapleFreezer.json.items.map((item) => item.id), ['inv_dumpling']);

        const none = await api.call('GET', '/inventory?category=seafood');
        assert.deepEqual(none.json.items, []);
        assert.equal(none.json.filteredCount, 0);
      },
    },

    {
      id: 'SMOKE-API-006',
      layer: 'api',
      name: 'GET /inventory?expiryStatus= 过滤三种派生状态',
      tags: ['@AC-06'],
      fn: async () => {
        const expired = await api.call('GET', '/inventory?expiryStatus=expired');
        assert.deepEqual(expired.json.items.map((item) => item.id), ['inv_milk']);

        const soon = await api.call('GET', '/inventory?expiryStatus=soon');
        assert.deepEqual(soon.json.items.map((item) => item.id), ['inv_tomato']);

        const none = await api.call('GET', '/inventory?expiryStatus=none');
        assert.deepEqual(none.json.items.map((item) => item.id), ['inv_rice']);
      },
    },

    {
      id: 'SMOKE-API-007',
      layer: 'api',
      name: 'GET /inventory?limit= 截断 items，过滤计数按结果算',
      tags: ['@smoke'],
      fn: async () => {
        const response = await api.call('GET', '/inventory?limit=2');

        assert.equal(response.status, 200);
        assert.deepEqual(
          response.json.items.map((item) => item.id),
          fixture.inStockIds.slice(0, 2),
          'limit=2 应取排序后的前两条',
        );
        assert.equal(response.json.filteredCount, 2, 'filteredCount 应等于截断后的结果数');
        assert.equal(response.json.totalInStock, 5, 'totalInStock 不受 limit 影响');
      },
    },

    {
      id: 'SMOKE-API-008',
      layer: 'api',
      name: 'GET /inventory 非法枚举/limit 返回 400 VALIDATION_FAILED',
      tags: ['@contract', '@errors'],
      fn: async () => {
        const badEnum = await api.call('GET', '/inventory?category=not-a-category');
        assertErrorResponse(badEnum, { status: 400, code: 'VALIDATION_FAILED' }, '非法 category');
        assert.ok(
          badEnum.json.error.details.fields.some(
            (field) => field.path === 'category' && field.rule === 'enum',
          ),
          `details.fields 应包含 category/enum，实际 ${JSON.stringify(badEnum.json.error.details)}`,
        );

        const badLimit = await api.call('GET', '/inventory?limit=0');
        assertErrorResponse(badLimit, { status: 400, code: 'VALIDATION_FAILED' }, 'limit=0');
        assert.ok(
          badLimit.json.error.details.fields.some((field) => field.path === 'limit' && field.rule === 'range'),
          'details.fields 应包含 limit/range',
        );
      },
    },

    {
      id: 'SMOKE-UI-001',
      layer: 'ui',
      name: '/inventory 页面按接口顺序渲染同一份库存（真实浏览器）',
      tags: ['@smoke', '@AC-06'],
      fn: async () => {
        // 以页面加载前的接口结果为准，证明页面读到的就是这份数据，而不是 Mock 或缓存。
        const listResponse = await api.call('GET', '/inventory');
        assert.equal(listResponse.status, 200);
        const expectedItems = listResponse.json.items;

        const html = await renderInventoryPage(inventoryUrl);

        assert.ok(html.includes('冰箱库存'), '页面应渲染库存页标题');
        assert.ok(!html.includes('冰箱清单没取到'), '页面不应进入错误态');
        assert.ok(!html.includes('请求的接口不存在'), '页面不应显示接口未实现');
        assert.ok(html.includes(`${expectedItems.length} 条记录`), '页面条数应与接口一致');

        const rows = parseInventoryRows(html);
        assert.equal(rows.length, expectedItems.length, '渲染行数应等于接口条数');

        expectedItems.forEach((item, index) => {
          assert.equal(
            rows[index].name,
            item.ingredient.name,
            `第 ${index + 1} 行名称应与接口顺序一致`,
          );
          assert.equal(
            rows[index].quantity,
            formatQuantity(item.quantity, item.unit),
            `第 ${index + 1} 行数量应展示服务端数值（前端不复算）`,
          );
        });

        const notes = expectedItems.map((item) => item.note).filter(Boolean);
        for (const note of notes) {
          assert.ok(html.includes(note), `页面应展示接口备注「${note}」`);
        }
        assert.ok(
          html.includes('冒烟夹具：鸡蛋'),
          '页面应展示只在临时夹具里出现的备注，证明读的是同一份接口数据',
        );
        assert.ok(
          html.includes('数量、临期状态与排序均由服务端给出'),
          '页面应保留「服务端给值」的说明',
        );
      },
    },

    {
      id: 'SMOKE-API-009',
      layer: 'api',
      name: 'PATCH /inventory/{id} 改数量：响应、落盘、列表三处一致',
      tags: ['@smoke', '@AC-04'],
      fn: async () => {
        const before = await api.call('GET', '/inventory');
        const originalEgg = before.json.items.find((item) => item.id === 'inv_egg');
        assert.ok(originalEgg, '夹具应包含 inv_egg');

        const response = await api.call('PATCH', '/inventory/inv_egg', {
          body: { quantity: 10.5 },
        });

        assert.equal(response.status, 200, `响应体：${response.text}`);
        assertInventoryView(response.json, today, 'PATCH 响应');
        assert.equal(response.json.id, 'inv_egg');
        assert.equal(response.json.quantity, 10.5, '响应数量应为 10.5');
        assert.notEqual(response.json.updatedAt, originalEgg.updatedAt, 'updatedAt 应刷新');

        const after = await api.call('GET', '/inventory');
        const egg = after.json.items.find((item) => item.id === 'inv_egg');
        assert.equal(egg.quantity, 10.5, '列表应读到新数量');

        const onDisk = await readDataFile();
        const persisted = onDisk.items.find((item) => item.id === 'inv_egg');
        assert.equal(persisted.quantity, 10.5, '数量应落盘到数据文件');
        assert.equal(persisted.updatedAt, response.json.updatedAt, '落盘 updatedAt 应与响应一致');
      },
    },

    {
      id: 'SMOKE-API-010',
      layer: 'api',
      name: 'PATCH 同内容重放返回 200 且不刷新 updatedAt',
      tags: ['@idempotency'],
      fn: async () => {
        const before = await api.call('GET', '/inventory');
        const egg = before.json.items.find((item) => item.id === 'inv_egg');

        const response = await api.call('PATCH', '/inventory/inv_egg', {
          body: {
            quantity: egg.quantity,
            note: egg.note,
            expectedUpdatedAt: '2000-01-01T00:00:00+08:00',
          },
        });

        assert.equal(response.status, 200, `同内容重放应 200，实际 ${response.text}`);
        assert.equal(response.json.quantity, egg.quantity);
        assert.equal(response.json.updatedAt, egg.updatedAt, '同内容重放不应刷新 updatedAt');
      },
    },

    {
      id: 'SMOKE-API-011',
      layer: 'api',
      name: 'PATCH 不同内容 + 过期 expectedUpdatedAt 返回 409 STALE_WRITE',
      tags: ['@concurrency'],
      fn: async () => {
        const before = await api.call('GET', '/inventory');
        const egg = before.json.items.find((item) => item.id === 'inv_egg');
        const nextQuantity = egg.quantity > 1 ? egg.quantity - 0.5 : egg.quantity + 0.5;

        const response = await api.call('PATCH', '/inventory/inv_egg', {
          body: {
            quantity: nextQuantity,
            expectedUpdatedAt: '2000-01-01T00:00:00+08:00',
          },
        });

        assertErrorResponse(response, { status: 409, code: 'STALE_WRITE' }, '过期版本写入');
        assert.equal(
          response.json.error.details.currentUpdatedAt,
          egg.updatedAt,
          'details.currentUpdatedAt 应给出当前版本',
        );

        const after = await api.call('GET', '/inventory');
        assert.equal(
          after.json.items.find((item) => item.id === 'inv_egg').quantity,
          egg.quantity,
          '409 后数量不得变化',
        );
      },
    },

    {
      id: 'SMOKE-API-012',
      layer: 'api',
      name: 'PATCH 提交 ingredientId 返回 400 IMMUTABLE_FIELD',
      tags: ['@contract', '@errors'],
      fn: async () => {
        const response = await api.call('PATCH', '/inventory/inv_egg', {
          body: { ingredientId: 'ing_egg' },
        });

        assertErrorResponse(response, { status: 400, code: 'IMMUTABLE_FIELD' }, 'ingredientId');
        assert.equal(response.json.error.details.field, 'ingredientId');
      },
    },

    {
      id: 'SMOKE-API-013',
      layer: 'api',
      name: 'PATCH 非法请求体逐项返回 400 VALIDATION_FAILED',
      tags: ['@contract', '@errors'],
      fn: async () => {
        const cases = [
          {
            label: 'quantity=0.25',
            body: { quantity: 0.25 },
            field: { path: 'quantity', rule: 'multipleOf' },
          },
          {
            label: '未知字段',
            body: { quantity: 1, foo: 'bar' },
            field: { path: 'foo', rule: 'unknown' },
          },
          {
            label: '空对象',
            body: {},
            field: { path: 'body', rule: 'minProperties' },
          },
          {
            label: 'note 51 字',
            body: { note: '备'.repeat(51) },
            field: { path: 'note', rule: 'maxLength' },
          },
          {
            label: 'addedOn 是明天',
            body: { addedOn: addOneDay(today) },
            field: { path: 'addedOn', rule: 'notFuture' },
          },
          {
            label: 'expiresOn 早于 addedOn',
            body: { addedOn: today, expiresOn: '2000-01-01' },
            field: { path: 'expiresOn', rule: 'notBeforeAddedOn' },
          },
        ];

        for (const testCase of cases) {
          const response = await api.call('PATCH', '/inventory/inv_egg', { body: testCase.body });
          assertErrorResponse(response, { status: 400, code: 'VALIDATION_FAILED' }, testCase.label);
          assert.ok(
            response.json.error.details.fields.some(
              (field) => field.path === testCase.field.path && field.rule === testCase.field.rule,
            ),
            `${testCase.label}: details.fields 应包含 ${JSON.stringify(testCase.field)}，实际 ${JSON.stringify(
              response.json.error.details,
            )}`,
          );
        }
      },
    },

    {
      id: 'SMOKE-API-014',
      layer: 'api',
      name: 'PATCH 不存在的 id 返回 404 INVENTORY_ITEM_NOT_FOUND',
      tags: ['@errors'],
      fn: async () => {
        const response = await api.call('PATCH', '/inventory/inv_no_such_item', {
          body: { quantity: 1 },
        });

        assertErrorResponse(
          response,
          { status: 404, code: 'INVENTORY_ITEM_NOT_FOUND' },
          '不存在的库存 id',
        );
        assert.equal(response.json.error.details.id, 'inv_no_such_item');
      },
    },

    {
      id: 'SMOKE-API-015',
      layer: 'api',
      name: 'PATCH quantity=0 返回 depleted、从列表隐藏，改回正数可恢复',
      tags: ['@smoke', '@AC-05'],
      fn: async () => {
        const before = await api.call('GET', '/inventory');
        const tomato = before.json.items.find((item) => item.id === 'inv_tomato');
        assert.ok(tomato, '夹具应包含 inv_tomato');

        let failure = null;
        try {
          const depleted = await api.call('PATCH', '/inventory/inv_tomato', {
            body: { quantity: 0 },
          });

          assert.equal(depleted.status, 200, `响应体：${depleted.text}`);
          assert.deepEqual(Object.keys(depleted.json).sort(), ['depleted', 'item'], '耗尽响应结构');
          assert.equal(depleted.json.depleted, true);
          assert.equal(depleted.json.item.id, 'inv_tomato');
          assert.equal(depleted.json.item.quantity, 0, '耗尽条目数量应为 0');
          assertInventoryView(depleted.json.item, today, '耗尽条目', { allowZero: true });

          const list = await api.call('GET', '/inventory');
          assert.ok(
            !list.json.items.some((item) => item.id === 'inv_tomato'),
            '耗尽后不应出现在在库列表',
          );
          assert.equal(list.json.totalInStock, 4, '耗尽后 totalInStock 应为 4');

          const search = await api.call('GET', '/inventory?q=%E7%95%AA%E8%8C%84');
          assert.equal(search.json.filteredCount, 0, '搜索该食材应无在库结果');
        } catch (error) {
          failure = error;
        } finally {
          const restore = await api.call('PATCH', '/inventory/inv_tomato', {
            body: { quantity: tomato.quantity },
          });
          if (restore.status !== 200 && failure === null) {
            failure = new Error(`恢复番茄库存失败：${restore.status} ${restore.text}`);
          }
        }

        if (failure) throw failure;

        const restored = await api.call('GET', '/inventory');
        assert.equal(
          restored.json.items.find((item) => item.id === 'inv_tomato').quantity,
          tomato.quantity,
          '改回正数后应恢复在库',
        );
        assert.equal(restored.json.totalInStock, 5, '恢复后 totalInStock 回到 5');
      },
    },
  ];
}

function addOneDay(date) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day) + 86_400_000).toISOString().slice(0, 10);
}
