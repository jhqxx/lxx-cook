import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import type { InventoryItem } from '../../domain/inventory/inventory-item.js';
import {
  assertInventoryItemInvariants,
  isIngredientCategory,
  isLocation,
  isQuantity,
  isUnit,
} from '../../domain/inventory/inventory-item.js';
import type { InventoryRepository } from '../../domain/inventory/inventory-repository.js';
import { isDateOnly, isRfc3339DateTime } from '../../domain/shared/shanghai-time.js';

interface InventoryFile {
  items: InventoryItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStoredItem(value: unknown): value is InventoryItem {
  if (!isRecord(value) || !isRecord(value.ingredient)) return false;
  const ingredient = value.ingredient;

  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof ingredient.id === 'string' &&
    ingredient.id.length > 0 &&
    typeof ingredient.name === 'string' &&
    ingredient.name.length > 0 &&
    isIngredientCategory(ingredient.category) &&
    isQuantity(value.quantity) &&
    isUnit(value.unit) &&
    isLocation(value.location) &&
    typeof value.addedOn === 'string' &&
    isDateOnly(value.addedOn) &&
    (value.expiresOn === null ||
      (typeof value.expiresOn === 'string' && isDateOnly(value.expiresOn))) &&
    typeof value.note === 'string' &&
    typeof value.updatedAt === 'string' &&
    isRfc3339DateTime(value.updatedAt)
  );
}

/**
 * JSON 文件仓储：单进程、小数据量。启动时读入内存，写时整体原子落盘。
 * 写操作串行化，避免并发请求互相覆盖。
 */
export class JsonInventoryRepository implements InventoryRepository {
  private readonly items = new Map<string, InventoryItem>();
  private loadPromise: Promise<void> | null = null;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async loadAll(): Promise<InventoryItem[]> {
    await this.ensureLoaded();
    return [...this.items.values()].map((item) => structuredClone(item));
  }

  async findById(id: string): Promise<InventoryItem | null> {
    await this.ensureLoaded();
    const item = this.items.get(id);
    return item ? structuredClone(item) : null;
  }

  async save(item: InventoryItem): Promise<void> {
    assertInventoryItemInvariants(item);
    await this.ensureLoaded();
    this.items.set(item.id, structuredClone(item));
    await this.persist();
  }

  private ensureLoaded(): Promise<void> {
    this.loadPromise ??= this.load();
    return this.loadPromise;
  }

  private async load(): Promise<void> {
    let text: string;

    try {
      text = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        // 首次启动：空库存落盘，保证后续读取路径一致。
        await this.persist();
        return;
      }
      throw error;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`库存数据文件不是合法 JSON：${this.filePath}`);
    }

    const rawItems = isRecord(parsed)
      ? parsed.items
      : Array.isArray(parsed)
        ? parsed
        : null;

    if (!Array.isArray(rawItems)) {
      throw new Error(
        `库存数据文件结构非法，应为 { items: [...] }：${this.filePath}`,
      );
    }

    for (const raw of rawItems) {
      if (!isStoredItem(raw)) {
        throw new Error(`库存数据文件中有不符合契约的条目：${this.filePath}`);
      }
      if (this.items.has(raw.id)) {
        throw new Error(`库存数据文件存在重复 id：${raw.id}`);
      }
      assertInventoryItemInvariants(raw);
      this.items.set(raw.id, structuredClone(raw));
    }
  }

  private persist(): Promise<void> {
    const payload = `${JSON.stringify(
      { items: [...this.items.values()] } satisfies InventoryFile,
      null,
      2,
    )}\n`;

    const write = async (): Promise<void> => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const temporaryPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporaryPath, payload, 'utf8');
      await rename(temporaryPath, this.filePath);
    };

    this.writeChain = this.writeChain.catch(() => undefined).then(write);
    return this.writeChain;
  }
}
