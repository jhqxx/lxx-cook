import assert from 'node:assert/strict';
import test from 'node:test';

import { buildServer } from '../src/interface/http/server.js';
import { DomainError } from '../src/domain/shared/domain-error.js';
import type { InventoryItem } from '../src/domain/inventory/inventory-item.js';
import type { InventoryRepository } from '../src/domain/inventory/inventory-repository.js';
import {
  createMemoryRepository,
  makeItem,
  T0,
} from './support/fakes.js';

process.env.LOG_LEVEL = 'silent';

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

function createServer(repository: InventoryRepository = createMemoryRepository([BASE])) {
  return buildServer({ inventoryRepository: repository, now: () => new Date(T0.getTime()) });
}

function parseJson(body: string): Record<string, unknown> {
  return JSON.parse(body) as Record<string, unknown>;
}

function errorOf(body: string): {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  requestId: string;
} {
  const parsed = parseJson(body) as {
    error: { code: string; message: string; details?: Record<string, unknown>; requestId: string };
  };
  return parsed.error;
}

test('GET /health：200 且返回 {ok:true}，带 X-Request-Id 与 CORS', async () => {
  const app = createServer();
  try {
    const response = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { ok: true });
    assert.equal(typeof response.headers['x-request-id'], 'string');
    assert.equal(response.headers['access-control-allow-origin'], '*');
  } finally {
    await app.close();
  }
});

test('GET /inventory：200，字段集合与契约一致，派生字段正确', async () => {
  const app = createServer();
  try {
    const response = await app.inject({ method: 'GET', url: '/inventory' });
    assert.equal(response.statusCode, 200);

    const body = parseJson(response.body) as {
      items: Array<Record<string, unknown>>;
      totalInStock: number;
      filteredCount: number;
    };
    assert.deepEqual(Object.keys(body).sort(), ['filteredCount', 'items', 'totalInStock']);
    assert.equal(body.totalInStock, 1);
    assert.equal(body.filteredCount, 1);
    assert.equal(body.items.length, 1);

    const item = body.items[0]!;
    assert.deepEqual(Object.keys(item).sort(), VIEW_KEYS);
    assert.deepEqual(Object.keys(item.ingredient as object).sort(), [
      'category',
      'id',
      'name',
    ]);
    assert.equal(item.expiryStatus, 'fresh');
    assert.equal(item.daysUntilExpiry, 11);
    assert.equal(typeof item.updatedAt, 'string');
  } finally {
    await app.close();
  }
});

test('GET /inventory：query 过滤与 limit 透传，非法参数 400 并带 fields', async () => {
  const repository = createMemoryRepository([
    BASE,
    makeItem({
      id: 'inv_rice',
      ingredient: { id: 'ing_rice', name: '大米', category: 'staple' },
      quantity: 5,
      location: 'pantry',
      addedOn: '2026-11-17',
      expiresOn: null,
    }),
  ]);
  const app = createServer(repository);
  try {
    const filtered = await app.inject({
      method: 'GET',
      url: '/inventory?q=%E5%A4%A7%E7%B1%B3',
    });
    assert.equal(filtered.statusCode, 200);
    const filteredBody = parseJson(filtered.body) as { items: Array<{ id: string }> };
    assert.deepEqual(filteredBody.items.map((item) => item.id), ['inv_rice']);

    const limited = await app.inject({ method: 'GET', url: '/inventory?limit=1' });
    const limitedBody = parseJson(limited.body) as {
      items: unknown[];
      totalInStock: number;
      filteredCount: number;
    };
    assert.equal(limitedBody.items.length, 1);
    assert.equal(limitedBody.totalInStock, 2);
    assert.equal(limitedBody.filteredCount, 1);

    for (const [url, path, rule] of [
      ['/inventory?category=fruit', 'category', 'enum'],
      ['/inventory?location=oven', 'location', 'enum'],
      ['/inventory?expiryStatus=later', 'expiryStatus', 'enum'],
      ['/inventory?limit=0', 'limit', 'range'],
      ['/inventory?limit=abc', 'limit', 'integer'],
      ['/inventory?q=a&q=b', 'q', 'single'],
    ] as const) {
      const response = await app.inject({ method: 'GET', url });
      assert.equal(response.statusCode, 400, url);
      const error = errorOf(response.body);
      assert.equal(error.code, 'VALIDATION_FAILED', url);
      assert.deepEqual(error.details, { fields: [{ path, rule }] }, url);
      assert.equal(
        response.headers['x-request-id'],
        error.requestId,
        `${url} requestId 应与响应头一致`,
      );
    }
  } finally {
    await app.close();
  }
});

test('PATCH /inventory/{id}：成功返回 InventoryItemView（不裹 depleted）并落盘', async () => {
  const repository = createMemoryRepository([BASE]);
  const app = createServer(repository);
  try {
    const response = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      payload: { quantity: 5.5 },
    });

    assert.equal(response.statusCode, 200);
    const body = parseJson(response.body);
    assert.equal(body.id, 'inv_tomato');
    assert.equal(body.quantity, 5.5);
    assert.equal(body.updatedAt, '2026-11-29T10:00:00+08:00');
    assert.equal('depleted' in body, false);
    assert.equal(repository.items.get('inv_tomato')?.quantity, 5.5);
  } finally {
    await app.close();
  }
});

test('PATCH /inventory/{id}：quantity=0 返回 {depleted:true,item}，并从列表隐藏', async () => {
  const repository = createMemoryRepository([BASE]);
  const app = createServer(repository);
  try {
    const response = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      payload: { quantity: 0 },
    });
    assert.equal(response.statusCode, 200);
    const body = parseJson(response.body) as {
      depleted: boolean;
      item: { id: string; quantity: number };
    };
    assert.deepEqual(Object.keys(body).sort(), ['depleted', 'item']);
    assert.equal(body.depleted, true);
    assert.equal(body.item.id, 'inv_tomato');
    assert.equal(body.item.quantity, 0);

    const list = await app.inject({ method: 'GET', url: '/inventory' });
    const listBody = parseJson(list.body) as {
      items: unknown[];
      totalInStock: number;
    };
    assert.deepEqual(listBody.items, []);
    assert.equal(listBody.totalInStock, 0);
  } finally {
    await app.close();
  }
});

test('PATCH /inventory/{id}：404 / 400 错误码与 details 按契约映射', async () => {
  const app = createServer();
  try {
    const missing = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_missing',
      payload: { quantity: 1 },
    });
    assert.equal(missing.statusCode, 404);
    const missingError = errorOf(missing.body);
    assert.equal(missingError.code, 'INVENTORY_ITEM_NOT_FOUND');
    assert.deepEqual(missingError.details, { id: 'inv_missing' });
    assert.equal(missing.headers['x-request-id'], missingError.requestId);

    const immutable = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      payload: { ingredientId: 'ing_tomato' },
    });
    assert.equal(immutable.statusCode, 400);
    const immutableError = errorOf(immutable.body);
    assert.equal(immutableError.code, 'IMMUTABLE_FIELD');
    assert.deepEqual(immutableError.details, { field: 'ingredientId' });

    const invalid = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      payload: { quantity: 0.25, unit: '123456' },
    });
    assert.equal(invalid.statusCode, 400);
    const invalidError = errorOf(invalid.body);
    assert.equal(invalidError.code, 'VALIDATION_FAILED');
    assert.deepEqual(invalidError.details, {
      fields: [
        { path: 'quantity', rule: 'multipleOf' },
        { path: 'unit', rule: 'length' },
      ],
    });
  } finally {
    await app.close();
  }
});

test('PATCH /inventory/{id}：409 STALE_WRITE 携带 currentUpdatedAt', async () => {
  const app = createServer();
  try {
    const response = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      payload: {
        quantity: 1,
        expectedUpdatedAt: '2020-01-01T00:00:00+08:00',
      },
    });
    assert.equal(response.statusCode, 409);
    const error = errorOf(response.body);
    assert.equal(error.code, 'STALE_WRITE');
    assert.deepEqual(error.details, {
      currentUpdatedAt: '2026-11-26T09:30:00+08:00',
    });
    assert.equal(response.headers['x-request-id'], error.requestId);
  } finally {
    await app.close();
  }
});

test('PATCH 请求体：非法 JSON / 空体 / 非对象 / 非 JSON Content-Type', async () => {
  const app = createServer();
  try {
    const malformed = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    });
    assert.equal(malformed.statusCode, 400);
    assert.deepEqual(errorOf(malformed.body).details, {
      fields: [{ path: 'body', rule: 'json' }],
    });

    const empty = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      headers: { 'content-type': 'application/json' },
      payload: '',
    });
    assert.equal(empty.statusCode, 400);
    assert.deepEqual(errorOf(empty.body).details, {
      fields: [{ path: 'body', rule: 'json' }],
    });

    for (const payload of ['[]', 'null', '"x"']) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/inventory/inv_tomato',
        headers: { 'content-type': 'application/json' },
        payload,
      });
      assert.equal(response.statusCode, 400, payload);
      assert.deepEqual(
        errorOf(response.body).details,
        { fields: [{ path: 'body', rule: 'object' }] },
        payload,
      );
    }

    const xml = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      headers: { 'content-type': 'application/xml' },
      payload: '<quantity>1</quantity>',
    });
    assert.equal(xml.statusCode, 415);
    assert.deepEqual(errorOf(xml.body).details, {
      fields: [{ path: 'content-type', rule: 'unsupported' }],
    });
  } finally {
    await app.close();
  }
});

test('OPTIONS 预检：204 且带 CORS 允许头', async () => {
  const app = createServer();
  try {
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/inventory/inv_tomato',
    });
    assert.equal(response.statusCode, 204);
    assert.equal(response.headers['access-control-allow-origin'], '*');
    assert.match(
      String(response.headers['access-control-allow-methods']),
      /PATCH/,
    );
  } finally {
    await app.close();
  }
});

test('未映射的领域错误与普通异常都映射为 500 INTERNAL_ERROR，不泄漏细节', async () => {
  class UnmappedDomainError extends DomainError {
    constructor() {
      super('SOMETHING_ELSE', '内部细节不应外泄');
    }
  }

  const throwsDomain: InventoryRepository = {
    async loadAll() {
      throw new UnmappedDomainError();
    },
    async findById() {
      return null;
    },
    async save() {
      return undefined;
    },
  };

  const app = createServer(throwsDomain);
  try {
    const response = await app.inject({ method: 'GET', url: '/inventory' });
    assert.equal(response.statusCode, 500);
    const error = errorOf(response.body);
    assert.equal(error.code, 'INTERNAL_ERROR');
    assert.equal(error.message, '服务内部错误，请稍后重试');
    assert.equal(response.body.includes('内部细节不应外泄'), false);
    assert.equal(response.headers['x-request-id'], error.requestId);
  } finally {
    await app.close();
  }

  const throwsPlain: InventoryRepository = {
    async loadAll() {
      return [BASE];
    },
    async findById(id: string): Promise<InventoryItem | null> {
      return id === BASE.id ? structuredClone(BASE) : null;
    },
    async save() {
      throw new Error('disk full');
    },
  };

  const app2 = createServer(throwsPlain);
  try {
    const response = await app2.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      payload: { quantity: 1 },
    });
    assert.equal(response.statusCode, 500);
    const error = errorOf(response.body);
    assert.equal(error.code, 'INTERNAL_ERROR');
    assert.equal(response.body.includes('disk full'), false);
  } finally {
    await app2.close();
  }
});

test('错误响应同样带 CORS 头', async () => {
  const app = createServer();
  try {
    const response = await app.inject({
      method: 'PATCH',
      url: '/inventory/inv_tomato',
      payload: { quantity: 10000 },
    });
    assert.equal(response.statusCode, 400);
    assert.equal(response.headers['access-control-allow-origin'], '*');
        } finally {
    await app.close();
  }
});

test('buildServer 不注入时钟时回落到系统时间，响应仍是契约形状', async () => {
  const app = buildServer({
    inventoryRepository: createMemoryRepository([BASE]),
  });
  try {
    const health = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(health.statusCode, 200);

    const list = await app.inject({ method: 'GET', url: '/inventory' });
    assert.equal(list.statusCode, 200);
    const body = parseJson(list.body) as {
      items: Array<{ expiryStatus: string; daysUntilExpiry: number | null }>;
    };
    assert.equal(body.items.length, 1);
    assert.ok(
      ['expired', 'soon', 'fresh', 'none'].includes(body.items[0]!.expiryStatus),
    );
    assert.ok(
      body.items[0]!.daysUntilExpiry === null ||
        Number.isInteger(body.items[0]!.daysUntilExpiry),
    );
  } finally {
    await app.close();
  }
});
