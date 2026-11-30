import assert from 'node:assert/strict';
import test from 'node:test';

import {
  patchInventoryItem,
  type PatchInventoryCommand,
} from '../src/application/inventory/patch-inventory.js';
import {
  ImmutableFieldError,
  InventoryItemNotFoundError,
  StaleWriteError,
  ValidationFailedError,
} from '../src/domain/shared/domain-error.js';
import {
  createMemoryRepository,
  makeItem,
  T0,
} from './support/fakes.js';

const BASE = makeItem({
  id: 'inv_tomato',
  ingredient: { id: 'ing_tomato', name: '番茄', category: 'vegetable' },
  quantity: 6,
  unit: '个',
  location: 'fridge',
  addedOn: '2026-11-20',
  expiresOn: '2026-12-10',
  note: '番茄炒蛋用',
  updatedAt: '2026-11-26T09:30:00+08:00',
});

function setup(): ReturnType<typeof createMemoryRepository> {
  return createMemoryRepository([BASE]);
}

test('改数量：落盘并刷新 updatedAt，返回派生视图', async () => {
  const repository = setup();
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    { ingredientIdSubmitted: false, quantity: 5.5 },
    T0,
  );

  assert.equal(result.depleted, false);
  assert.equal(result.item.quantity, 5.5);
  assert.equal(result.item.updatedAt, '2026-11-29T10:00:00+08:00');
  assert.equal(result.item.expiryStatus, 'fresh');
  assert.equal(result.item.daysUntilExpiry, 11);
  assert.equal(repository.items.get('inv_tomato')?.quantity, 5.5);
  assert.equal(repository.saveCalls, 1);
});

test('部分更新：未提交字段保持原值，可同时改单位/位置/日期/备注', async () => {
  const repository = setup();
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    {
      ingredientIdSubmitted: false,
      unit: '盒',
      location: 'freezer',
      addedOn: '2026-11-25',
      expiresOn: '2026-12-01',
      note: '换到冷冻',
    },
    T0,
  );

  assert.deepEqual(
    {
      quantity: result.item.quantity,
      unit: result.item.unit,
      location: result.item.location,
      addedOn: result.item.addedOn,
      expiresOn: result.item.expiresOn,
      note: result.item.note,
    },
    {
      quantity: 6,
      unit: '盒',
      location: 'freezer',
      addedOn: '2026-11-25',
      expiresOn: '2026-12-01',
      note: '换到冷冻',
    },
  );
});

test('expiresOn 显式 null 清空到期日，派生 none/null', async () => {
  const repository = setup();
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    { ingredientIdSubmitted: false, expiresOn: null },
    T0,
  );

  assert.equal(result.item.expiresOn, null);
  assert.equal(result.item.expiryStatus, 'none');
  assert.equal(result.item.daysUntilExpiry, null);
  assert.equal(repository.items.get('inv_tomato')?.expiresOn, null);
});

test('日期边界：addedOn 可以是今天、expiresOn 可以等于 addedOn', async () => {
  const repository = setup();
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    {
      ingredientIdSubmitted: false,
      addedOn: '2026-11-29',
      expiresOn: '2026-11-29',
    },
    T0,
  );

  assert.equal(result.item.addedOn, '2026-11-29');
  assert.equal(result.item.expiresOn, '2026-11-29');
  assert.equal(result.item.daysUntilExpiry, 0);
  assert.equal(result.item.expiryStatus, 'soon');
});

test('数量边界：0 与 9999 都能落盘，0 返回 depleted 包装并保留墓碑', async () => {
  const depletedRepo = setup();
  const depleted = await patchInventoryItem(
    depletedRepo,
    'inv_tomato',
    { ingredientIdSubmitted: false, quantity: 0 },
    T0,
  );
  assert.equal(depleted.depleted, true);
  assert.equal(depleted.item.quantity, 0);
  assert.equal(depletedRepo.items.get('inv_tomato')?.quantity, 0);

  const maxRepo = setup();
  const max = await patchInventoryItem(
    maxRepo,
    'inv_tomato',
    { ingredientIdSubmitted: false, quantity: 9999 },
    T0,
  );
  assert.equal(max.item.quantity, 9999);
});

test('恢复：墓碑改回正数后 depleted=false', async () => {
  const repository = createMemoryRepository([
    { ...BASE, quantity: 0 },
  ]);
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    { ingredientIdSubmitted: false, quantity: 1 },
    T0,
  );
  assert.equal(result.depleted, false);
  assert.equal(result.item.quantity, 1);
});

test('ingredientId 出现即 IMMUTABLE_FIELD，即使与原值相同', async () => {
  const repository = setup();
  await assert.rejects(
    patchInventoryItem(
      repository,
      'inv_tomato',
      { ingredientIdSubmitted: true, quantity: 1 },
      T0,
    ),
    (error: unknown) => {
      assert.ok(error instanceof ImmutableFieldError);
      assert.equal(error.code, 'IMMUTABLE_FIELD');
      assert.deepEqual(error.details, { field: 'ingredientId' });
      return true;
    },
  );
  assert.equal(repository.saveCalls, 0);
});

test('条目不存在：抛 INVENTORY_ITEM_NOT_FOUND，不写仓储', async () => {
  const repository = setup();
  await assert.rejects(
    patchInventoryItem(
      repository,
      'inv_missing',
      { ingredientIdSubmitted: false, quantity: 1 },
      T0,
    ),
    (error: unknown) => {
      assert.ok(error instanceof InventoryItemNotFoundError);
      assert.equal(error.code, 'INVENTORY_ITEM_NOT_FOUND');
      assert.deepEqual(error.details, { id: 'inv_missing' });
      return true;
    },
  );
  assert.equal(repository.saveCalls, 0);
});

test('字段校验：每条规则返回对应 path/rule，且不落盘', async () => {
  const cases: Array<{
    name: string;
    command: PatchInventoryCommand;
    fields: Array<{ path: string; rule: string }>;
  }> = [
    {
      name: 'quantity 下界',
      command: { ingredientIdSubmitted: false, quantity: -0.5 },
      fields: [{ path: 'quantity', rule: 'range' }],
    },
    {
      name: 'quantity 上界',
      command: { ingredientIdSubmitted: false, quantity: 10000 },
      fields: [{ path: 'quantity', rule: 'range' }],
    },
    {
      name: 'quantity 步长',
      command: { ingredientIdSubmitted: false, quantity: 0.25 },
      fields: [{ path: 'quantity', rule: 'multipleOf' }],
    },
    {
      name: 'quantity 非数字',
      command: { ingredientIdSubmitted: false, quantity: Number.NaN },
      fields: [{ path: 'quantity', rule: 'multipleOf' }],
    },
    {
      name: 'unit 空串',
      command: { ingredientIdSubmitted: false, unit: '' },
      fields: [{ path: 'unit', rule: 'length' }],
    },
    {
      name: 'unit 超长',
      command: { ingredientIdSubmitted: false, unit: '123456' },
      fields: [{ path: 'unit', rule: 'length' }],
    },
    {
      name: 'location 越界',
      command: { ingredientIdSubmitted: false, location: 'oven' },
      fields: [{ path: 'location', rule: 'enum' }],
    },
    {
      name: 'note 超长',
      command: { ingredientIdSubmitted: false, note: '番'.repeat(51) },
      fields: [{ path: 'note', rule: 'maxLength' }],
    },
    {
      name: 'expectedUpdatedAt 非法格式',
      command: { ingredientIdSubmitted: false, expectedUpdatedAt: 'yesterday' },
      fields: [{ path: 'expectedUpdatedAt', rule: 'format' }],
    },
    {
      name: 'addedOn 非法日期',
      command: { ingredientIdSubmitted: false, addedOn: '2026-02-30' },
      fields: [{ path: 'addedOn', rule: 'format' }],
    },
    {
      name: 'addedOn 晚于今天',
      command: { ingredientIdSubmitted: false, addedOn: '2026-11-30' },
      fields: [{ path: 'addedOn', rule: 'notFuture' }],
    },
    {
      name: 'expiresOn 非法日期',
      command: { ingredientIdSubmitted: false, expiresOn: '2026-02-30' },
      fields: [{ path: 'expiresOn', rule: 'format' }],
    },
    {
      name: 'expiresOn 早于 addedOn',
      command: { ingredientIdSubmitted: false, expiresOn: '2026-11-01' },
      fields: [{ path: 'expiresOn', rule: 'notBeforeAddedOn' }],
    },
    {
      name: '同时提交 addedOn 与更早的 expiresOn',
      command: {
        ingredientIdSubmitted: false,
        addedOn: '2026-11-28',
        expiresOn: '2026-11-27',
      },
      fields: [{ path: 'expiresOn', rule: 'notBeforeAddedOn' }],
    },
  ];

  for (const { name, command, fields } of cases) {
    const repository = setup();
    await assert.rejects(
      patchInventoryItem(repository, 'inv_tomato', command, T0),
      (error: unknown) => {
        assert.ok(error instanceof ValidationFailedError, name);
        assert.equal(error.code, 'VALIDATION_FAILED', name);
        assert.deepEqual(error.fields, fields, name);
        assert.deepEqual(error.details, { fields }, name);
        return true;
      },
      name,
    );
    assert.equal(repository.saveCalls, 0, `${name} 不应落盘`);
    assert.deepEqual(repository.items.get('inv_tomato'), BASE, `${name} 不应改内存`);
  }
});

test('字段校验：一次请求聚合多个字段错误', async () => {
  const repository = setup();
  await assert.rejects(
    patchInventoryItem(
      repository,
      'inv_tomato',
      {
        ingredientIdSubmitted: false,
        quantity: -1,
        unit: '',
        location: 'oven',
        note: '番'.repeat(51),
      },
      T0,
    ),
    (error: unknown) => {
      assert.ok(error instanceof ValidationFailedError);
      assert.deepEqual(error.fields, [
        { path: 'quantity', rule: 'range' },
        { path: 'unit', rule: 'length' },
        { path: 'location', rule: 'enum' },
        { path: 'note', rule: 'maxLength' },
      ]);
      return true;
    },
  );
});

test('幂等重放：内容相同且 expectedUpdatedAt 过期，仍 200 且不刷新 updatedAt/不写盘', async () => {
  const repository = setup();
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    {
      ingredientIdSubmitted: false,
      quantity: 6,
      unit: '个',
      location: 'fridge',
      addedOn: '2026-11-20',
      expiresOn: '2026-12-10',
      note: '番茄炒蛋用',
      expectedUpdatedAt: '2020-01-01T00:00:00+08:00',
    },
    T0,
  );

  assert.equal(result.depleted, false);
  assert.equal(result.item.updatedAt, '2026-11-26T09:30:00+08:00');
  assert.equal(repository.saveCalls, 0);
});

test('幂等重放：只带当前 expectedUpdatedAt、无字段变化也返回 200', async () => {
  const repository = setup();
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    {
      ingredientIdSubmitted: false,
      expectedUpdatedAt: '2026-11-26T09:30:00+08:00',
    },
    T0,
  );
  assert.equal(result.item.updatedAt, '2026-11-26T09:30:00+08:00');
  assert.equal(repository.saveCalls, 0);
});

test('乐观锁：内容不同且版本过期返回 STALE_WRITE，携带当前版本', async () => {
  const repository = setup();
  await assert.rejects(
    patchInventoryItem(
      repository,
      'inv_tomato',
      {
        ingredientIdSubmitted: false,
        quantity: 1,
        expectedUpdatedAt: '2020-01-01T00:00:00+08:00',
      },
      T0,
    ),
    (error: unknown) => {
      assert.ok(error instanceof StaleWriteError);
      assert.equal(error.code, 'STALE_WRITE');
      assert.deepEqual(error.details, {
        currentUpdatedAt: '2026-11-26T09:30:00+08:00',
      });
      return true;
    },
  );
  assert.equal(repository.saveCalls, 0);
  assert.equal(repository.items.get('inv_tomato')?.quantity, 6);
});

test('乐观锁：版本用不同偏移表达同一时刻时视为一致', async () => {
  const repository = setup();
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    {
      ingredientIdSubmitted: false,
      quantity: 3,
      // 2026-11-26T09:30:00+08:00 == 2026-11-26T01:30:00Z
      expectedUpdatedAt: '2026-11-26T01:30:00Z',
    },
    T0,
  );
  assert.equal(result.item.quantity, 3);
  assert.equal(repository.saveCalls, 1);
});

test('不带 expectedUpdatedAt 时不做版本校验，直接写入', async () => {
  const repository = setup();
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    { ingredientIdSubmitted: false, note: '无版本校验' },
    T0,
  );
  assert.equal(result.item.note, '无版本校验');
  assert.equal(repository.saveCalls, 1);
});

test('墓碑上的幂等重放：quantity=0 且内容相同仍返回 depleted=true', async () => {
  const repository = createMemoryRepository([
    { ...BASE, quantity: 0, note: '' },
  ]);
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    { ingredientIdSubmitted: false, quantity: 0 },
    T0,
  );
  assert.equal(result.depleted, true);
  assert.equal(result.item.quantity, 0);
  assert.equal(repository.saveCalls, 0);
});

test('updatedAt 使用注入时钟，不读宿主机时间', async () => {
  const repository = setup();
  const later = new Date('2027-01-02T03:04:05+08:00');
  const result = await patchInventoryItem(
    repository,
    'inv_tomato',
    { ingredientIdSubmitted: false, quantity: 2 },
    later,
  );
  assert.equal(result.item.updatedAt, '2027-01-02T03:04:05+08:00');
});
