/**
 * 库存聚合：字段严格对齐 contracts/openapi.yaml 的 InventoryItemView。
 * expiryStatus / daysUntilExpiry 是派生值，不落盘，避免与日期字段漂移。
 */

import { daysBetween, isDateOnly } from '../shared/shanghai-time.js';

export const LOCATIONS = ['fridge', 'freezer', 'pantry'] as const;
export type Location = (typeof LOCATIONS)[number];

export const INGREDIENT_CATEGORIES = [
  'vegetable',
  'meat_egg',
  'seafood',
  'soy',
  'staple',
  'seasoning',
  'other',
] as const;
export type IngredientCategory = (typeof INGREDIENT_CATEGORIES)[number];

export type ExpiryStatus = 'expired' | 'soon' | 'fresh' | 'none';

export const EXPIRY_STATUSES = ['expired', 'soon', 'fresh', 'none'] as const;

export const QUANTITY_MIN = 0;
export const QUANTITY_MAX = 9999;
export const QUANTITY_STEP = 0.5;
export const UNIT_MIN_LENGTH = 1;
export const UNIT_MAX_LENGTH = 5;
export const NOTE_MAX_LENGTH = 50;
export const SOON_WINDOW_DAYS = 3;

export interface IngredientRef {
  id: string;
  name: string;
  category: IngredientCategory;
}

export interface InventoryItem {
  id: string;
  ingredient: IngredientRef;
  quantity: number;
  unit: string;
  location: Location;
  addedOn: string;
  expiresOn: string | null;
  note: string;
  updatedAt: string;
}

export interface InventoryItemView extends InventoryItem {
  expiryStatus: ExpiryStatus;
  daysUntilExpiry: number | null;
}

export function isQuantity(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= QUANTITY_MIN &&
    value <= QUANTITY_MAX &&
    Number.isInteger(value / QUANTITY_STEP)
  );
}

export function isUnit(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const length = [...value].length;
  return length >= UNIT_MIN_LENGTH && length <= UNIT_MAX_LENGTH;
}

export function isNote(value: unknown): value is string {
  return typeof value === 'string' && [...value].length <= NOTE_MAX_LENGTH;
}

export function isLocation(value: unknown): value is Location {
  return (
    typeof value === 'string' && (LOCATIONS as readonly string[]).includes(value)
  );
}

export function isIngredientCategory(value: unknown): value is IngredientCategory {
  return (
    typeof value === 'string' &&
    (INGREDIENT_CATEGORIES as readonly string[]).includes(value)
  );
}

export function isExpiryStatus(value: unknown): value is ExpiryStatus {
  return (
    typeof value === 'string' &&
    (EXPIRY_STATUSES as readonly string[]).includes(value)
  );
}

export function expiryStatusOf(daysUntilExpiry: number | null): ExpiryStatus {
  if (daysUntilExpiry === null) return 'none';
  if (daysUntilExpiry < 0) return 'expired';
  if (daysUntilExpiry <= SOON_WINDOW_DAYS) return 'soon';
  return 'fresh';
}

export function toInventoryItemView(
  item: InventoryItem,
  today: string,
): InventoryItemView {
  const daysUntilExpiry = item.expiresOn
    ? daysBetween(today, item.expiresOn)
    : null;

  return {
    id: item.id,
    ingredient: { ...item.ingredient },
    quantity: item.quantity,
    unit: item.unit,
    location: item.location,
    addedOn: item.addedOn,
    expiresOn: item.expiresOn,
    note: item.note,
    expiryStatus: expiryStatusOf(daysUntilExpiry),
    daysUntilExpiry,
    updatedAt: item.updatedAt,
  };
}

/**
 * 聚合不变量：任何入库或修改都要满足。
 * 违反说明代码或数据已损坏，属于 500，不是用户输入错误。
 */
export function assertInventoryItemInvariants(item: InventoryItem): void {
  const problems: string[] = [];

  if (!item.id) problems.push('id 不能为空');
  if (!item.ingredient.id) problems.push('ingredient.id 不能为空');
  if (!item.ingredient.name) problems.push('ingredient.name 不能为空');
  if (!isIngredientCategory(item.ingredient.category)) {
    problems.push('ingredient.category 不在枚举内');
  }
  if (!isQuantity(item.quantity)) {
    problems.push('quantity 必须是 0～9999 的 0.5 倍数');
  }
  if (!isUnit(item.unit)) problems.push('unit 长度必须是 1～5');
  if (!isLocation(item.location)) problems.push('location 不在枚举内');
  if (!item.addedOn) problems.push('addedOn 不能为空');
  if (item.addedOn && !isDateOnly(item.addedOn)) {
    problems.push('addedOn 不是合法日期');
  }
  if (item.expiresOn !== null && !isDateOnly(item.expiresOn)) {
    problems.push('expiresOn 不是合法日期');
  }
  if (item.expiresOn !== null && item.expiresOn < item.addedOn) {
    problems.push('expiresOn 不得早于 addedOn');
  }
  if (!isNote(item.note)) problems.push('note 超过 50 字');
  if (!item.updatedAt) problems.push('updatedAt 不能为空');

  if (problems.length > 0) {
    throw new Error(`库存条目 ${item.id} 违反领域不变量：${problems.join('；')}`);
  }
}
