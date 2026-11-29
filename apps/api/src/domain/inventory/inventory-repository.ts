import type { InventoryItem } from './inventory-item.js';

/**
 * 仓储端口：领域/应用层只依赖这个接口。
 * v0.1 用 JSON 文件实现；以后接 SQLite 时只替换 infrastructure。
 */
export interface InventoryRepository {
  loadAll(): Promise<InventoryItem[]>;
  findById(id: string): Promise<InventoryItem | null>;
  save(item: InventoryItem): Promise<void>;
}
