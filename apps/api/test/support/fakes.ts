/**
 * 白盒测试公用替身：固定时钟、内存仓储、夹具工厂。
 * 只替换 IO 端口（仓储）与时钟，不 mock 被测的领域/应用代码。
 */

import type { InventoryItem } from '../../src/domain/inventory/inventory-item.js';
import type { InventoryRepository } from '../../src/domain/inventory/inventory-repository.js';

/** 固定「今天」：2026-11-29（Asia/Shanghai 上午 10 点）。 */
export const T0 = new Date('2026-11-29T10:00:00+08:00');
export const TODAY = '2026-11-29';

/** 返回始终指向同一时刻的时钟，隔离宿主机时间与时区。 */
export function fixedClock(at: Date = T0): () => Date {
  return () => new Date(at.getTime());
}

/** 以 2026-11-29 为基准做整天偏移，返回 YYYY-MM-DD。 */
export function dateOffset(days: number, base: string = TODAY): string {
  const baseMs = Date.UTC(
    Number(base.slice(0, 4)),
    Number(base.slice(5, 7)) - 1,
    Number(base.slice(8, 10)),
  );
  return new Date(baseMs + days * 86_400_000).toISOString().slice(0, 10);
}

export interface MemoryRepository extends InventoryRepository {
  readonly items: Map<string, InventoryItem>;
  /** findById 的人为延迟，用于构造并发交错。 */
  findDelayMs: number;
  saveCalls: number;
  loadAllCalls: number;
}

/** 内存仓储端口实现；读写都做深拷贝，避免测试与用例共享引用。 */
export function createMemoryRepository(
  initial: InventoryItem[] = [],
): MemoryRepository {
  const items = new Map<string, InventoryItem>(
    initial.map((item) => [item.id, structuredClone(item)]),
  );

  const repository: MemoryRepository = {
    items,
    findDelayMs: 0,
    saveCalls: 0,
    loadAllCalls: 0,

    async loadAll(): Promise<InventoryItem[]> {
      repository.loadAllCalls += 1;
      return [...items.values()].map((item) => structuredClone(item));
    },

    async findById(id: string): Promise<InventoryItem | null> {
      if (repository.findDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, repository.findDelayMs));
      }
      const item = items.get(id);
      return item ? structuredClone(item) : null;
    },

    async save(item: InventoryItem): Promise<void> {
      repository.saveCalls += 1;
      items.set(item.id, structuredClone(item));
    },
  };

  return repository;
}

/** 构造一条合法库存条目；只写需要变化的字段。 */
export function makeItem(
  overrides: Partial<InventoryItem> & { id: string },
): InventoryItem {
  const { id, ...rest } = overrides;
  const base: InventoryItem = {
    id,
    ingredient: { id: `ing_${id}`, name: `食材-${id}`, category: 'vegetable' },
    quantity: 1,
    unit: '个',
    location: 'fridge',
    addedOn: '2026-11-20',
    expiresOn: null,
    note: '',
    updatedAt: '2026-11-20T08:00:00+08:00',
  };
  return { ...base, ...rest };
}
