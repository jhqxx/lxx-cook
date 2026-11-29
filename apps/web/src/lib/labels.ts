import type {
  ExpiryStatus,
  IngredientCategory,
  IngredientRole,
  Location,
  Meal,
  MenuCompleteness,
  MenuItemStatus,
  RecipeCategory,
  StockImpact,
} from '../api/types'

export const MEAL_LABELS: Record<Meal, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '加餐',
}

export const LOCATION_LABELS: Record<Location, string> = {
  fridge: '冷藏',
  freezer: '冷冻',
  pantry: '常温',
}

export const INGREDIENT_CATEGORY_LABELS: Record<IngredientCategory, string> = {
  vegetable: '蔬菜',
  meat_egg: '肉蛋',
  seafood: '水产',
  soy: '豆制品',
  staple: '主食',
  seasoning: '调料',
  other: '其他',
}

export const RECIPE_CATEGORY_LABELS: Record<RecipeCategory, string> = {
  meat: '荤菜',
  vegetable: '素菜',
  soup: '汤羹',
  staple: '主食',
  other: '其他',
}

export const ROLE_LABELS: Record<IngredientRole, string> = {
  main: '主料',
  aux: '辅料',
  seasoning: '调料',
}

export const EXPIRY_LABELS: Record<ExpiryStatus, string> = {
  expired: '已过期',
  soon: '临期',
  fresh: '正常',
  none: '不跟踪',
}

export const COMPLETENESS_LABELS: Record<MenuCompleteness, string> = {
  empty: '未排',
  planned: '计划中',
  done: '已做',
}

export const MENU_ITEM_STATUS_LABELS: Record<MenuItemStatus, string> = {
  planned: '计划中',
  done: '已做',
}

export const STOCK_IMPACT_LABELS: Record<StockImpact, string> = {
  pending: '待扣库存',
  deducted: '已扣库存',
  none: '不扣库存',
}

export function labelOf(
  labels: Record<string, string>,
  value: string,
  fallback = '其他',
): string {
  return labels[value] ?? fallback
}
