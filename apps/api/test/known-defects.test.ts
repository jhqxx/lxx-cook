/**
 * 已确认缺陷的回归钉：断言「契约要求的行为」，当前实现不满足。
 *
 * 用 node:test 的 todo 标记，让套件保持绿色、缺陷可见；缺陷修复后删除 todo，
 * 这些用例即成为普通回归。每条的期望/实际与影响面记录在
 * docs/TEST-STRATEGY.md 第 11 节。
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { patchInventoryItem } from '../src/application/inventory/patch-inventory.js';
import { isRfc3339DateTime } from '../src/domain/shared/shanghai-time.js';
import { buildServer } from '../src/interface/http/server.js';
import type { InventoryItem } from '../src/domain/inventory/inventory-item.js';
import type { InventoryRepository } from '../src/domain/inventory/inventory-repository.js';
import {
  createMemoryRepository,
  makeItem,
  T0,
} from './support/fakes.js';

process.env.LOG_LEVEL = 'silent';

// DEF-01（S2）：并发 read-modify-write 不是原子比较并交换，后提交覆盖先提交。
void test(
  'DEF-01 并发 PATCH：基于同版本的第二个写入应 409，而不是静默覆盖',
  { todo: 'DEF-01 应用层 findById→save 非原子；并发写两个都 200，丢失更新' },
  async () => {
    const base = makeItem({
      id: 'inv_tomato',
      quantity: 6,
      note: '原备注',
      updatedAt: '2026-11-26T09:30:00+08:00',
    });
    const items = new Map([[base.id, structuredClone(base)]]);

    // 两道闸门：两次请求都必须先读到同一旧版本，再允许进入写入阶段。
    let reads = 0;
    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const repository: InventoryRepository = {
      async loadAll() {
        return [...items.values()].map((item) => structuredClone(item));
      },
      async findById(id: string) {
        const snapshot = items.get(id);
        const value = snapshot ? structuredClone(snapshot) : null;
        reads += 1;
        if (reads === 2) openGate();
        await gate;
        return value;
      },
      async save(item: InventoryItem) {
        items.set(item.id, structuredClone(item));
      },
    };

    const [first, second] = await Promise.all([
      patchInventoryItem(
        repository,
        'inv_tomato',
        { ingredientIdSubmitted: false, note: '请求 A', expectedUpdatedAt: '2026-11-26T09:30:00+08:00' },
        T0,
      ),
      patchInventoryItem(
        repository,
        'inv_tomato',
        { ingredientIdSubmitted: false, note: '请求 B', expectedUpdatedAt: '2026-11-26T09:30:00+08:00' },
        T0,
      ),
    ]);

    assert.deepEqual(
      [first.item.note, second.item.note].sort(),
      ['请求 A', '请求 B'],
    );
    // 契约：基于同一过期版本、内容不同的两个请求只能有一个成功。
    assert.fail('两个并发写入都成功，说明没有做原子版本比较（丢失更新）');
  },
);

// DEF-02（S3）：updatedAt 只有秒级精度，同秒内多次修改版本不变，乐观锁失效。
void test(
  'DEF-02 同秒两次修改后，旧 expectedUpdatedAt 应 409',
  { todo: 'DEF-02 formatShanghaiDateTime 截断毫秒，同秒内版本串不变' },
  async () => {
    const repository = createMemoryRepository([
      makeItem({
        id: 'inv_tomato',
        quantity: 6,
        updatedAt: '2026-11-26T09:30:00+08:00',
      }),
    ]);

    const first = await patchInventoryItem(
      repository,
      'inv_tomato',
      { ingredientIdSubmitted: false, quantity: 3 },
      T0,
    );
    const versionReadByClient = first.item.updatedAt;

    // 同一秒内另一个请求改了数量，版本串仍是同一个。
    await patchInventoryItem(
      repository,
      'inv_tomato',
      {
        ingredientIdSubmitted: false,
        quantity: 2,
        expectedUpdatedAt: versionReadByClient,
      },
      T0,
    );

    const result = await patchInventoryItem(
      repository,
      'inv_tomato',
      {
        ingredientIdSubmitted: false,
        quantity: 1,
        expectedUpdatedAt: versionReadByClient,
      },
      T0,
    );

    assert.equal(
      result.item.updatedAt,
      versionReadByClient,
      '同秒写入必须产生不同的版本串，否则客户端无法判断自己是否过期',
    );
    assert.fail('旧版本仍被接受，说明 updatedAt 的秒级精度不足以承担乐观锁版本');
  },
);

// DEF-03（S3）：未匹配路由返回 Fastify 默认体，不符合契约统一错误信封。
void test(
  'DEF-03 未实现路由的 404 应返回 {error:{code,message,requestId}}',
  { todo: 'DEF-03 Fastify 默认 404 未接入统一错误映射' },
  async () => {
    const app = buildServer({
      inventoryRepository: createMemoryRepository(),
      now: () => new Date(T0.getTime()),
    });
    try {
      const response = await app.inject({ method: 'GET', url: '/ingredients' });
      assert.equal(response.statusCode, 404);

      const body = JSON.parse(response.body) as {
        error?: { code?: string; requestId?: string };
      };
      assert.equal(typeof body.error, 'object', '契约要求所有失败都包在 error 信封里');
      assert.equal(typeof body.error?.code, 'string');
      assert.equal(response.headers['x-request-id'], body.error?.requestId);
    } finally {
      await app.close();
    }
  },
);

// DEF-04（S4）：RFC3339 校验只做正则+Date.parse，接受不存在的日历日期与 24:00。
void test(
  'DEF-04 expectedUpdatedAt 的非法日历日期应被拒绝',
  { todo: 'DEF-04 isRfc3339DateTime 接受 2026-02-30 / 24:00，Date.parse 自动进位上溢' },
  () => {
    for (const value of [
      '2026-02-30T00:00:00+08:00',
      '2026-04-31T12:00:00+08:00',
      '2026-11-29T24:00:00+08:00',
    ]) {
      assert.equal(isRfc3339DateTime(value), false, `${value} 不是合法时间戳`);
    }
  },
);
