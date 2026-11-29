import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseInventoryQuery,
  parsePatchInventoryBody,
} from '../src/interface/http/inventory-dto.js';
import { ValidationFailedError } from '../src/domain/shared/domain-error.js';

function fieldsOf(run: () => unknown): Array<{ path: string; rule: string }> {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof ValidationFailedError);
    assert.equal(error.code, 'VALIDATION_FAILED');
    return error.fields;
  }
  assert.fail('应当抛出 ValidationFailedError');
}

test('parseInventoryQuery：空 query 返回空过滤条件', () => {
  assert.deepEqual(parseInventoryQuery(undefined), {});
  assert.deepEqual(parseInventoryQuery({}), {});
  assert.deepEqual(parseInventoryQuery(null), {});
  assert.deepEqual(parseInventoryQuery('not-an-object'), {});
});

test('parseInventoryQuery：q 去首尾空格，空白视为未提交，超长报 maxLength', () => {
  assert.deepEqual(parseInventoryQuery({ q: '  番茄  ' }), { q: '番茄' });
  assert.deepEqual(parseInventoryQuery({ q: '   ' }), {});
  assert.deepEqual(parseInventoryQuery({ q: '' }), {});
  // 以码点计长度：20 个合法，21 个报错。
  assert.deepEqual(parseInventoryQuery({ q: '番'.repeat(20) }), {
    q: '番'.repeat(20),
  });
  assert.deepEqual(fieldsOf(() => parseInventoryQuery({ q: '番'.repeat(21) })), [
    { path: 'q', rule: 'maxLength' },
  ]);
  // 去空格后正好 20 个也合法。
  assert.deepEqual(parseInventoryQuery({ q: `  ${'番'.repeat(20)}  ` }), {
    q: '番'.repeat(20),
  });
});

test('parseInventoryQuery：枚举与 limit 的合法值', () => {
  assert.deepEqual(
    parseInventoryQuery({
      category: 'vegetable',
      location: 'pantry',
      expiryStatus: 'soon',
      limit: '2',
    }),
    { category: 'vegetable', location: 'pantry', expiryStatus: 'soon', limit: 2 },
  );
  assert.deepEqual(parseInventoryQuery({ limit: '1' }), { limit: 1 });
  assert.deepEqual(parseInventoryQuery({ limit: '200' }), { limit: 200 });
  assert.deepEqual(parseInventoryQuery({ limit: '007' }), { limit: 7 });
});

test('parseInventoryQuery：非法枚举 / limit / 重复参数逐项报错', () => {
  assert.deepEqual(
    fieldsOf(() => parseInventoryQuery({ category: 'fruit' })),
    [{ path: 'category', rule: 'enum' }],
  );
  assert.deepEqual(
    fieldsOf(() => parseInventoryQuery({ location: 'oven' })),
    [{ path: 'location', rule: 'enum' }],
  );
  assert.deepEqual(
    fieldsOf(() => parseInventoryQuery({ expiryStatus: 'later' })),
    [{ path: 'expiryStatus', rule: 'enum' }],
  );

  for (const limit of ['0', '201', '-1', '1.5', 'abc', '']) {
    assert.deepEqual(
      fieldsOf(() => parseInventoryQuery({ limit })),
      [{ path: 'limit', rule: /^\d+$/.test(limit) ? 'range' : 'integer' }],
      `limit=${JSON.stringify(limit)}`,
    );
  }

  assert.deepEqual(
    fieldsOf(() => parseInventoryQuery({ q: ['a', 'b'] })),
    [{ path: 'q', rule: 'single' }],
  );
  assert.deepEqual(
    fieldsOf(() => parseInventoryQuery({ limit: ['1', '2'] })),
    [{ path: 'limit', rule: 'single' }],
  );
  assert.deepEqual(
    fieldsOf(() => parseInventoryQuery({ q: 1 })),
    [{ path: 'q', rule: 'type' }],
  );
});

test('parseInventoryQuery：多个非法参数一次性返回', () => {
  assert.deepEqual(
    fieldsOf(() =>
      parseInventoryQuery({
        q: '番'.repeat(21),
        category: 'fruit',
        location: 'oven',
        expiryStatus: 'later',
        limit: '0',
      }),
    ),
    [
      { path: 'q', rule: 'maxLength' },
      { path: 'category', rule: 'enum' },
      { path: 'location', rule: 'enum' },
      { path: 'expiryStatus', rule: 'enum' },
      { path: 'limit', rule: 'range' },
    ],
  );
});

test('parsePatchInventoryBody：合法体转成命令，未提交字段保持 undefined', () => {
  assert.deepEqual(parsePatchInventoryBody({ quantity: 5.5 }), {
    ingredientIdSubmitted: false,
    quantity: 5.5,
  });

  assert.deepEqual(
    parsePatchInventoryBody({
      unit: '盒',
      location: 'freezer',
      addedOn: '2026-11-25',
      expiresOn: null,
      note: '',
      expectedUpdatedAt: '2026-11-26T09:30:00+08:00',
    }),
    {
      ingredientIdSubmitted: false,
      unit: '盒',
      location: 'freezer',
      addedOn: '2026-11-25',
      expiresOn: null,
      note: '',
      expectedUpdatedAt: '2026-11-26T09:30:00+08:00',
    },
  );

  const withIngredientId = parsePatchInventoryBody({ ingredientId: 'ing_x' });
  assert.equal(withIngredientId.ingredientIdSubmitted, true);
});

test('parsePatchInventoryBody：非对象 / 空对象 / 未知字段', () => {
  for (const body of [null, [], 'x', 1, true]) {
    assert.deepEqual(fieldsOf(() => parsePatchInventoryBody(body)), [
      { path: 'body', rule: 'object' },
    ]);
  }

  assert.deepEqual(fieldsOf(() => parsePatchInventoryBody({})), [
    { path: 'body', rule: 'minProperties' },
  ]);

  assert.deepEqual(
    fieldsOf(() => parsePatchInventoryBody({ foo: 1, bar: 2 })),
    [
      { path: 'foo', rule: 'unknown' },
      { path: 'bar', rule: 'unknown' },
    ],
  );
});

test('parsePatchInventoryBody：字段类型错误逐项报错', () => {
  const cases: Array<{ body: Record<string, unknown>; path: string }> = [
    { body: { quantity: '5' }, path: 'quantity' },
    { body: { unit: 1 }, path: 'unit' },
    { body: { location: true }, path: 'location' },
    { body: { addedOn: 20261125 }, path: 'addedOn' },
    { body: { expiresOn: 20261201 }, path: 'expiresOn' },
    { body: { note: null }, path: 'note' },
    { body: { expectedUpdatedAt: 1 }, path: 'expectedUpdatedAt' },
  ];

  for (const { body, path } of cases) {
    assert.deepEqual(
      fieldsOf(() => parsePatchInventoryBody(body)),
      [{ path, rule: 'type' }],
      path,
    );
  }
});

test('parsePatchInventoryBody：类型错误一次性聚合', () => {
  assert.deepEqual(
    fieldsOf(() =>
      parsePatchInventoryBody({
        quantity: '5',
        unit: 1,
        location: true,
      }),
    ),
    [
      { path: 'quantity', rule: 'type' },
      { path: 'unit', rule: 'type' },
      { path: 'location', rule: 'type' },
    ],
  );
});
