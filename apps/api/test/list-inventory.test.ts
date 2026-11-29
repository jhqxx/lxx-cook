import assert from 'node:assert/strict';
import test from 'node:test';

import {
  listInventory,
  type InventoryFilter,
} from '../src/application/inventory/list-inventory.js';
import type { InventoryItem } from '../src/domain/inventory/inventory-item.js';
import {
  createMemoryRepository,
  dateOffset,
  makeItem,
  T0,
  TODAY,
} from './support/fakes.js';

/**
 * 库存夹具：覆盖 expired/soon/fresh/none 四组、临期边界 0 与 3、
 * 正常边界 4、无到期日、quantity=0 墓碑，以及同日 tie-break。
 */
function buildFixture(): InventoryItem[] {
  return [
    makeItem({
      id: 'inv_expired_early',
      ingredient: { id: 'ing_tomato', name: '番茄', category: 'vegetable' },
      quantity: 2,
      addedOn: '2026-11-21',
      expiresOn: '2026-11-27', // -2 天
    }),
    makeItem({
      id: 'inv_expired_late',
      ingredient: { id: 'ing_milk', name: '牛奶', category: 'other' },
      quantity: 1,
      addedOn: '2026-11-25',
      expiresOn: '2026-11-25', // -4 天，addedOn 更晚 -> 组内排前
    }),
    makeItem({
      id: 'inv_soon_today',
      ingredient: { id: 'ing_egg', name: '鸡蛋', category: 'meat_egg' },
      quantity: 12,
      addedOn: '2026-11-19',
      expiresOn: TODAY, // 0 天
    }),
    makeItem({
      id: 'inv_soon_edge',
      ingredient: { id: 'ing_beef', name: '番茄牛腩', category: 'meat_egg' },
      quantity: 1.5,
      location: 'freezer',
      addedOn: '2026-11-18',
      expiresOn: dateOffset(3), // 3 天
    }),
    makeItem({
      id: 'inv_fresh_edge',
      ingredient: { id: 'ing_rice', name: '大米', category: 'staple' },
      quantity: 5,
      location: 'pantry',
      addedOn: '2026-11-17',
      expiresOn: dateOffset(4), // 4 天
    }),
    makeItem({
      id: 'inv_none',
      ingredient: { id: 'ing_tomato_b', name: 'Tomato', category: 'vegetable' },
      quantity: 1,
      location: 'pantry',
      addedOn: '2026-11-16',
      expiresOn: null,
    }),
    makeItem({
      id: 'inv_tombstone',
      ingredient: { id: 'ing_old', name: '旧番茄', category: 'vegetable' },
      quantity: 0,
      addedOn: '2026-11-28',
      expiresOn: '2026-11-01',
    }),
  ];
}

async function list(
  filter: InventoryFilter = {},
  items: InventoryItem[] = buildFixture(),
) {
  return listInventory(createMemoryRepository(items), filter, T0);
}

test('默认列表：只含 quantity>0，按 expired→soon→fresh→none、组内 addedOn 倒序', async () => {
  const result = await list();

  assert.deepEqual(
    result.items.map((item) => item.id),
    [
      'inv_expired_late',
      'inv_expired_early',
      'inv_soon_today',
      'inv_soon_edge',
      'inv_fresh_edge',
      'inv_none',
    ],
  );
  assert.deepEqual(
    result.items.map((item) => item.expiryStatus),
    ['expired', 'expired', 'soon', 'soon', 'fresh', 'none'],
  );
  assert.deepEqual(
    result.items.map((item) => item.daysUntilExpiry),
    [-4, -2, 0, 3, 4, null],
  );
});

test('计数：totalInStock 是未过滤在库条数，墓碑不计入', async () => {
  const result = await list();
  assert.equal(result.totalInStock, 6);
  assert.equal(result.filteredCount, 6);
});

test('空库与全墓碑：返回空列表且计数为 0', async () => {
  const empty = await list({}, []);
  assert.deepEqual(empty, { items: [], totalInStock: 0, filteredCount: 0 });

  const tombstonesOnly = await list({}, [
    makeItem({ id: 'inv_zero', quantity: 0 }),
  ]);
  assert.deepEqual(tombstonesOnly, {
    items: [],
    totalInStock: 0,
    filteredCount: 0,
  });
});

test('q：名称子串匹配，去首尾空格且不区分英文大小写', async () => {
  const chinese = await list({ q: '番茄' });
  assert.deepEqual(
    chinese.items.map((item) => item.id),
    ['inv_expired_early', 'inv_soon_edge'],
  );
  assert.equal(chinese.filteredCount, 2);
  assert.equal(chinese.totalInStock, 6);

  const padded = await list({ q: '  番茄  ' });
  assert.deepEqual(
    padded.items.map((item) => item.id),
    ['inv_expired_early', 'inv_soon_edge'],
  );

  const lower = await list({ q: 'tomato' });
  assert.deepEqual(lower.items.map((item) => item.id), ['inv_none']);

  const upper = await list({ q: 'TOMATO' });
  assert.deepEqual(upper.items.map((item) => item.id), ['inv_none']);

  // 空白 q 视为未提交过滤条件，而不是匹配空串。
  const blank = await list({ q: '   ' });
  assert.equal(blank.filteredCount, 6);
});

test('q：无命中时返回 0 条，但 totalInStock 不变', async () => {
  const result = await list({ q: '不存在的食材' });
  assert.deepEqual(result.items, []);
  assert.equal(result.filteredCount, 0);
  assert.equal(result.totalInStock, 6);
});

test('category/location/expiryStatus：单条件过滤保持默认排序', async () => {
  const meatEgg = await list({ category: 'meat_egg' });
  assert.deepEqual(
    meatEgg.items.map((item) => item.id),
    ['inv_soon_today', 'inv_soon_edge'],
  );

  const pantry = await list({ location: 'pantry' });
  assert.deepEqual(
    pantry.items.map((item) => item.id),
    ['inv_fresh_edge', 'inv_none'],
  );

  const expired = await list({ expiryStatus: 'expired' });
  assert.deepEqual(
    expired.items.map((item) => item.id),
    ['inv_expired_late', 'inv_expired_early'],
  );

  const none = await list({ expiryStatus: 'none' });
  assert.deepEqual(none.items.map((item) => item.id), ['inv_none']);
});

test('过滤条件可叠加', async () => {
  const result = await list({ category: 'vegetable', location: 'fridge' });
  // inv_none 是 pantry，墓碑被排除。
  assert.deepEqual(result.items.map((item) => item.id), ['inv_expired_early']);
  assert.equal(result.totalInStock, 6);
  assert.equal(result.filteredCount, 1);
});

test('limit：截断返回条数，filteredCount 记录返回结果数，totalInStock 不变', async () => {
  const limited = await list({ limit: 2 });
  assert.deepEqual(
    limited.items.map((item) => item.id),
    ['inv_expired_late', 'inv_expired_early'],
  );
  assert.equal(limited.filteredCount, 2);
  assert.equal(limited.totalInStock, 6);

  const max = await list({ limit: 200 });
  assert.equal(max.items.length, 6);
  assert.equal(max.filteredCount, 6);
});

test('排序是全序：输入顺序打乱后结果完全一致（同日同组有 id 兜底）', async () => {
  // 两条同 expiryStatus、同 addedOn 的条目，只靠 id 兜底。
  const tie = [
    makeItem({ id: 'inv_b', addedOn: '2026-11-20', expiresOn: '2026-11-25' }),
    makeItem({ id: 'inv_a', addedOn: '2026-11-20', expiresOn: '2026-11-25' }),
    makeItem({ id: 'inv_c', addedOn: '2026-11-20', expiresOn: '2026-11-25' }),
  ];

  const forward = await list({}, tie);
  const reversed = await list({}, [...tie].reverse());
  assert.deepEqual(
    forward.items.map((item) => item.id),
    reversed.items.map((item) => item.id),
  );
  assert.equal(forward.items.length, 3);
});

test('列表读取不会改写仓储里的条目', async () => {
  const repository = createMemoryRepository(buildFixture());
  const before = await repository.loadAll();
  const result = await listInventory(repository, { q: '番茄' }, T0);
  result.items[0]!.note = '测试外部修改';
  const after = await repository.loadAll();
  assert.deepEqual(after, before);
});
