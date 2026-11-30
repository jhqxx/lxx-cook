import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertInventoryItemInvariants,
  expiryStatusOf,
  isExpiryStatus,
  isIngredientCategory,
  isLocation,
  isNote,
  isQuantity,
  isUnit,
  toInventoryItemView,
  type InventoryItem,
} from '../src/domain/inventory/inventory-item.js';
import { makeItem, TODAY } from './support/fakes.js';

test('isQuantity：0～9999 且为 0.5 的整数倍', () => {
  for (const value of [0, 0.5, 1, 2.5, 6, 9999, 9998.5]) {
    assert.equal(isQuantity(value), true, `${value} 应合法`);
  }

  for (const value of [
    -0.5,
    -1,
    10000,
    9999.5,
    0.25,
    1.25,
    0.1 + 0.2,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    '1',
    null,
    undefined,
    {},
    [],
  ]) {
    assert.equal(isQuantity(value), false, `${String(value)} 应非法`);
  }
});

test('isUnit：按 Unicode 码点计长度，1～5 合法', () => {
  assert.equal(isUnit('个'), true);
  assert.equal(isUnit('ml'), true);
  assert.equal(isUnit('12345'), true);
  assert.equal(isUnit('123456'), false);
  assert.equal(isUnit(''), false);
  assert.equal(isUnit('🍅'), true);
  assert.equal(isUnit('🍅🍅🍅🍅🍅'), true);
  assert.equal(isUnit('🍅🍅🍅🍅🍅🍅'), false);
  for (const value of [1, null, undefined, {}, []]) {
    assert.equal(isUnit(value), false, `${String(value)} 应非法`);
  }
});

test('isNote：0～50 个码点，允许空串', () => {
  assert.equal(isNote(''), true);
  assert.equal(isNote('番'.repeat(50)), true);
  assert.equal(isNote('番'.repeat(51)), false);
  assert.equal(isNote('🍅'.repeat(50)), true);
  assert.equal(isNote('🍅'.repeat(51)), false);
  for (const value of [1, null, undefined, {}, []]) {
    assert.equal(isNote(value), false, `${String(value)} 应非法`);
  }
});

test('枚举守卫：只接受契约列出的值', () => {
  for (const value of ['fridge', 'freezer', 'pantry']) {
    assert.equal(isLocation(value), true);
  }
  assert.equal(isLocation('oven'), false);
  assert.equal(isLocation(1), false);

  for (const value of [
    'vegetable',
    'meat_egg',
    'seafood',
    'soy',
    'staple',
    'seasoning',
    'other',
  ]) {
    assert.equal(isIngredientCategory(value), true);
  }
  assert.equal(isIngredientCategory('fruit'), false);
  assert.equal(isIngredientCategory(null), false);

  for (const value of ['expired', 'soon', 'fresh', 'none']) {
    assert.equal(isExpiryStatus(value), true);
  }
  assert.equal(isExpiryStatus('later'), false);
  assert.equal(isExpiryStatus(undefined), false);
});

test('expiryStatusOf：-1 过期、0 与 3 临期、4 正常、null 无到期日', () => {
  assert.equal(expiryStatusOf(null), 'none');
  assert.equal(expiryStatusOf(-100), 'expired');
  assert.equal(expiryStatusOf(-1), 'expired');
  assert.equal(expiryStatusOf(0), 'soon');
  assert.equal(expiryStatusOf(1), 'soon');
  assert.equal(expiryStatusOf(3), 'soon');
  assert.equal(expiryStatusOf(4), 'fresh');
  assert.equal(expiryStatusOf(365), 'fresh');
});

test('toInventoryItemView：expiresOn 为 null 时派生 none/null，否则按今天算整天数', () => {
  const noExpiry = makeItem({ id: 'inv_none', expiresOn: null });
  const noneView = toInventoryItemView(noExpiry, TODAY);
  assert.equal(noneView.expiryStatus, 'none');
  assert.equal(noneView.daysUntilExpiry, null);
  assert.equal(noneView.expiresOn, null);

  const expired = makeItem({ id: 'inv_old', expiresOn: '2026-11-28' });
  const expiredView = toInventoryItemView(expired, TODAY);
  assert.equal(expiredView.daysUntilExpiry, -1);
  assert.equal(expiredView.expiryStatus, 'expired');

  const soon = makeItem({ id: 'inv_soon', expiresOn: '2026-12-02' });
  const soonView = toInventoryItemView(soon, TODAY);
  assert.equal(soonView.daysUntilExpiry, 3);
  assert.equal(soonView.expiryStatus, 'soon');

  const fresh = makeItem({ id: 'inv_fresh', expiresOn: '2026-12-03' });
  assert.equal(toInventoryItemView(fresh, TODAY).expiryStatus, 'fresh');
});

test('toInventoryItemView：保留 11 个契约字段，不泄漏派生前的内部结构', () => {
  const item = makeItem({
    id: 'inv_tomato',
    quantity: 6,
    unit: '个',
    location: 'fridge',
    addedOn: '2026-11-26',
    expiresOn: '2026-11-30',
    note: '番茄炒蛋用',
    updatedAt: '2026-11-26T09:30:00+08:00',
  });

  const view = toInventoryItemView(item, TODAY);
  assert.deepEqual(Object.keys(view).sort(), [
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
  ]);
  // ingredient 是拷贝，外部改视图不会污染聚合。
  assert.notEqual(view.ingredient, item.ingredient);
  assert.deepEqual(view.ingredient, item.ingredient);
});

test('assertInventoryItemInvariants：合法条目（含边界）通过', () => {
  const valid = makeItem({
    id: 'inv_ok',
    quantity: 0,
    unit: 'ml',
    location: 'pantry',
    addedOn: '2026-11-29',
    expiresOn: '2026-11-29',
    note: '',
    updatedAt: '2026-11-29T10:00:00+08:00',
  });
  assert.doesNotThrow(() => assertInventoryItemInvariants(valid));

  const maxQuantity = makeItem({ id: 'inv_max', quantity: 9999, expiresOn: null });
  assert.doesNotThrow(() => assertInventoryItemInvariants(maxQuantity));
});

test('assertInventoryItemInvariants：逐条不变量被破坏时抛出可定位的信息', () => {
  const cases: Array<{ name: string; item: InventoryItem; expected: RegExp }> = [
    {
      name: 'id 为空',
      item: makeItem({ id: '' }),
      expected: /id 不能为空/,
    },
    {
      name: 'ingredient.id 为空',
      item: makeItem({
        id: 'inv_x',
        ingredient: { id: '', name: '番茄', category: 'vegetable' },
      }),
      expected: /ingredient\.id 不能为空/,
    },
    {
      name: 'ingredient.name 为空',
      item: makeItem({
        id: 'inv_x',
        ingredient: { id: 'ing_x', name: '', category: 'vegetable' },
      }),
      expected: /ingredient\.name 不能为空/,
    },
    {
      name: 'category 越界',
      item: makeItem({
        id: 'inv_x',
        ingredient: { id: 'ing_x', name: '番茄', category: 'fruit' as never },
      }),
      expected: /category 不在枚举内/,
    },
    {
      name: 'quantity 步长非法',
      item: makeItem({ id: 'inv_x', quantity: 0.25 }),
      expected: /quantity 必须是 0～9999 的 0\.5 倍数/,
    },
    {
      name: 'unit 超长',
      item: makeItem({ id: 'inv_x', unit: '123456' }),
      expected: /unit 长度必须是 1～5/,
    },
    {
      name: 'location 越界',
      item: makeItem({ id: 'inv_x', location: 'oven' as never }),
      expected: /location 不在枚举内/,
    },
    {
      name: 'addedOn 为空',
      item: makeItem({ id: 'inv_x', addedOn: '' }),
      expected: /addedOn 不能为空/,
    },
    {
      name: 'addedOn 非法日期',
      item: makeItem({ id: 'inv_x', addedOn: '2026-02-30' }),
      expected: /addedOn 不是合法日期/,
    },
    {
      name: 'expiresOn 非法日期',
      item: makeItem({ id: 'inv_x', expiresOn: '2026-02-30' }),
      expected: /expiresOn 不是合法日期/,
    },
    {
      name: 'expiresOn 早于 addedOn',
      item: makeItem({ id: 'inv_x', addedOn: '2026-11-20', expiresOn: '2026-11-01' }),
      expected: /expiresOn 不得早于 addedOn/,
    },
    {
      name: 'note 超长',
      item: makeItem({ id: 'inv_x', note: '番'.repeat(51) }),
      expected: /note 超过 50 字/,
    },
    {
      name: 'updatedAt 为空',
      item: makeItem({ id: 'inv_x', updatedAt: '' }),
      expected: /updatedAt 不能为空/,
    },
  ];

  for (const { name, item, expected } of cases) {
    assert.throws(() => assertInventoryItemInvariants(item), expected, name);
  }
});

test('assertInventoryItemInvariants：多处破坏时一次性聚合全部问题', () => {
  const broken = makeItem({
    id: '',
    quantity: 0.25,
    unit: '',
    location: 'oven' as never,
    note: '番'.repeat(51),
  });

  assert.throws(
    () => assertInventoryItemInvariants(broken),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      for (const fragment of [
        'id 不能为空',
        'quantity 必须是 0～9999 的 0.5 倍数',
        'unit 长度必须是 1～5',
        'location 不在枚举内',
        'note 超过 50 字',
      ]) {
        assert.match(error.message, new RegExp(fragment.replace('.', '\\.')));
      }
      return true;
    },
  );
});
