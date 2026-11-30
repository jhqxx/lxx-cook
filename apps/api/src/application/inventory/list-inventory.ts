import type {
  ExpiryStatus,
  IngredientCategory,
  InventoryItemView,
  Location,
} from '../../domain/inventory/inventory-item.js';
import { toInventoryItemView } from '../../domain/inventory/inventory-item.js';
import type { InventoryRepository } from '../../domain/inventory/inventory-repository.js';
import { todayInShanghai } from '../../domain/shared/shanghai-time.js';

export interface InventoryFilter {
  q?: string;
  category?: IngredientCategory;
  location?: Location;
  expiryStatus?: ExpiryStatus;
  limit?: number;
}

export interface InventoryListResult {
  items: InventoryItemView[];
  totalInStock: number;
  filteredCount: number;
}

const EXPIRY_RANK: Record<ExpiryStatus, number> = {
  expired: 0,
  soon: 1,
  fresh: 2,
  none: 3,
};

/**
 * 在库列表：只返回 quantity > 0，默认排序 expired → soon → fresh → none，
 * 同组按 addedOn 倒序，最后用 id 兜底保证全序（与契约 5.5 一致）。
 */
export async function listInventory(
  repository: InventoryRepository,
  filter: InventoryFilter = {},
  now: Date = new Date(),
): Promise<InventoryListResult> {
  const today = todayInShanghai(now);
  const all = await repository.loadAll();

  const inStock = all
    .filter((item) => item.quantity > 0)
    .map((item) => toInventoryItemView(item, today));

  const keyword = filter.q?.trim().toLocaleLowerCase('zh-CN');
  const matched = inStock.filter((item) => {
    if (keyword && !item.ingredient.name.toLocaleLowerCase('zh-CN').includes(keyword)) {
      return false;
    }
    if (filter.category && item.ingredient.category !== filter.category) {
      return false;
    }
    if (filter.location && item.location !== filter.location) {
      return false;
    }
    if (filter.expiryStatus && item.expiryStatus !== filter.expiryStatus) {
      return false;
    }
    return true;
  });

  matched.sort(compareInventoryViews);

  const items =
    filter.limit === undefined ? matched : matched.slice(0, filter.limit);

  return {
    items,
    totalInStock: inStock.length,
    filteredCount: items.length,
  };
}

function compareInventoryViews(
  left: InventoryItemView,
  right: InventoryItemView,
): number {
  const byExpiry = EXPIRY_RANK[left.expiryStatus] - EXPIRY_RANK[right.expiryStatus];
  if (byExpiry !== 0) return byExpiry;

  const byAddedOn = right.addedOn.localeCompare(left.addedOn);
  if (byAddedOn !== 0) return byAddedOn;

  return left.id.localeCompare(right.id);
}
