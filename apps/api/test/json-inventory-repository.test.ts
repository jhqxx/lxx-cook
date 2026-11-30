import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { JsonInventoryRepository } from '../src/infrastructure/persistence/json-inventory-repository.js';
import { makeItem } from './support/fakes.js';

async function tempFile(): Promise<{ dir: string; file: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'lxx-cook-repo-'));
  return { dir, file: join(dir, 'inventory.json') };
}

function storedItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'inv_tomato',
    ingredient: { id: 'ing_tomato', name: '番茄', category: 'vegetable' },
    quantity: 6,
    unit: '个',
    location: 'fridge',
    addedOn: '2026-11-26',
    expiresOn: '2026-11-30',
    note: '番茄炒蛋用',
    updatedAt: '2026-11-26T09:30:00+08:00',
    ...overrides,
  };
}

async function writeInventory(
  file: string,
  payload: unknown,
): Promise<void> {
  await writeFile(file, JSON.stringify(payload, null, 2), 'utf8');
}

test('文件不存在：loadAll 返回空库存，并把 {items:[]} 落盘', async () => {
  const { dir, file } = await tempFile();
  try {
    const repository = new JsonInventoryRepository(file);
    assert.deepEqual(await repository.loadAll(), []);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { items: [] });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('读取合法文件：loadAll/findById 返回深拷贝，外部修改不影响仓储', async () => {
  const { dir, file } = await tempFile();
  try {
    await writeInventory(file, { items: [storedItem()] });
    const repository = new JsonInventoryRepository(file);

    const all = await repository.loadAll();
    assert.equal(all.length, 1);
    all[0]!.quantity = 999;

    const found = await repository.findById('inv_tomato');
    assert.ok(found);
    assert.equal(found.quantity, 6);
    found.note = '外部改';
    assert.equal((await repository.findById('inv_tomato'))?.note, '番茄炒蛋用');

    assert.equal(await repository.findById('inv_missing'), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('save：写入内存并原子落盘，新实例能读到（模拟进程重启）', async () => {
  const { dir, file } = await tempFile();
  try {
    await writeInventory(file, { items: [storedItem()] });
    const repository = new JsonInventoryRepository(file);

    const updated = makeItem({
      id: 'inv_tomato',
      ingredient: { id: 'ing_tomato', name: '番茄', category: 'vegetable' },
      quantity: 3,
      updatedAt: '2026-11-29T10:00:00+08:00',
    });
    await repository.save(updated);

    assert.equal((await repository.findById('inv_tomato'))?.quantity, 3);

    const reloaded = new JsonInventoryRepository(file);
    const persisted = await reloaded.findById('inv_tomato');
    assert.equal(persisted?.quantity, 3);
    assert.equal(persisted?.updatedAt, '2026-11-29T10:00:00+08:00');

    // 写入后不留临时文件，文件仍是合法的 {items:[...]}。
    const entries = await readdir(dir);
    assert.deepEqual(entries, ['inventory.json']);
    const parsed = JSON.parse(await readFile(file, 'utf8')) as {
      items: Array<{ id: string }>;
    };
    assert.deepEqual(parsed.items.map((item) => item.id), ['inv_tomato']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('save：违反领域不变量时拒绝写入，文件保持原样', async () => {
  const { dir, file } = await tempFile();
  try {
    await writeInventory(file, { items: [storedItem()] });
    const before = await readFile(file, 'utf8');
    const repository = new JsonInventoryRepository(file);

    const invalid = makeItem({ id: 'inv_tomato', quantity: 0.25 });
    await assert.rejects(repository.save(invalid), /quantity 必须是 0～9999 的 0\.5 倍数/);

    assert.equal(await readFile(file, 'utf8'), before);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('加载失败：非法 JSON / 结构错误 / 条目不合契约都拒绝启动', async () => {
  const cases: Array<{ name: string; raw: string; expected: RegExp }> = [
    {
      name: '非法 JSON',
      raw: '{not json',
      expected: /不是合法 JSON/,
    },
    {
      name: '顶层缺 items',
      raw: JSON.stringify({ foo: [] }),
      expected: /结构非法/,
    },
    {
      name: '顶层是字符串',
      raw: JSON.stringify('inventory'),
      expected: /结构非法/,
    },
    {
      name: '条目缺字段',
      raw: JSON.stringify({ items: [{ id: 'inv_x' }] }),
      expected: /不符合契约的条目/,
    },
    {
      name: '条目 quantity 步长非法',
      raw: JSON.stringify({ items: [storedItem({ quantity: 0.25 })] }),
      expected: /不符合契约的条目/,
    },
    {
      name: '条目 updatedAt 非法',
      raw: JSON.stringify({ items: [storedItem({ updatedAt: 'yesterday' })] }),
      expected: /不符合契约的条目/,
    },
  ];

  for (const { name, raw, expected } of cases) {
    const { dir, file } = await tempFile();
    try {
      await writeFile(file, raw, 'utf8');
      const repository = new JsonInventoryRepository(file);
      await assert.rejects(repository.loadAll(), expected, name);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test('加载失败：重复 id 与 expiresOn 早于 addedOn 都拒绝', async () => {
  const duplicates = await tempFile();
  try {
    await writeInventory(duplicates.file, {
      items: [storedItem(), storedItem()],
    });
    await assert.rejects(
      new JsonInventoryRepository(duplicates.file).loadAll(),
      /重复 id/,
    );
  } finally {
    await rm(duplicates.dir, { recursive: true, force: true });
  }

  const badDates = await tempFile();
  try {
    await writeInventory(badDates.file, {
      items: [storedItem({ addedOn: '2026-11-30', expiresOn: '2026-11-01' })],
    });
    await assert.rejects(
      new JsonInventoryRepository(badDates.file).loadAll(),
      /expiresOn 不得早于 addedOn/,
    );
  } finally {
    await rm(badDates.dir, { recursive: true, force: true });
  }
});

test('并发 save：写操作串行化，最终文件完整包含全部条目', async () => {
  const { dir, file } = await tempFile();
  try {
    const repository = new JsonInventoryRepository(file);
    const items = Array.from({ length: 10 }, (_, index) =>
      makeItem({
        id: `inv_${index}`,
        quantity: index + 1,
        addedOn: '2026-11-20',
        updatedAt: '2026-11-29T10:00:00+08:00',
      }),
    );

    await Promise.all(items.map((item) => repository.save(item)));

    const parsed = JSON.parse(await readFile(file, 'utf8')) as {
      items: Array<{ id: string }>;
    };
    assert.equal(parsed.items.length, 10);
    assert.deepEqual(
      parsed.items.map((item) => item.id).sort(),
      items.map((item) => item.id).sort(),
    );
    assert.deepEqual(await readdir(dir), ['inventory.json']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('首次 save 不依赖文件预先存在', async () => {
  const { dir, file } = await tempFile();
  try {
    const nested = join(dir, 'nested', 'inventory.json');
    const repository = new JsonInventoryRepository(nested);
    await repository.save(
      makeItem({ id: 'inv_first', quantity: 1, updatedAt: '2026-11-29T10:00:00+08:00' }),
    );
    assert.equal((await repository.findById('inv_first'))?.quantity, 1);
    assert.equal(
      JSON.parse(await readFile(nested, 'utf8')).items.length,
      1,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('读取失败（非 ENOENT）：原样抛出底层错误，不吞掉也不当成空库存', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lxx-cook-repo-dir-'));
  try {
    const repository = new JsonInventoryRepository(dir);
    await assert.rejects(repository.loadAll(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal((error as NodeJS.ErrnoException).code, 'EISDIR');
      return true;
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
