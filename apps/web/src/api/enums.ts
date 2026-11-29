import type {
  ExpiryStatus,
  IngredientCategory,
  IngredientRole,
  Location,
  Meal,
  MenuCompleteness,
  MenuItemKind,
  MenuItemStatus,
  RecipeCategory,
  RecommendationGroupKey,
  StockImpact,
} from './types'

export const MEALS: readonly Meal[] = [
  'breakfast',
  'lunch',
  'dinner',
  'snack',
]

export const LOCATIONS: readonly Location[] = ['fridge', 'freezer', 'pantry']

export const INGREDIENT_CATEGORIES: readonly IngredientCategory[] = [
  'vegetable',
  'meat_egg',
  'seafood',
  'soy',
  'staple',
  'seasoning',
  'other',
]

export const RECIPE_CATEGORIES: readonly RecipeCategory[] = [
  'meat',
  'vegetable',
  'soup',
  'staple',
  'other',
]

export const INGREDIENT_ROLES: readonly IngredientRole[] = [
  'main',
  'aux',
  'seasoning',
]

export const EXPIRY_STATUSES: readonly ExpiryStatus[] = [
  'expired',
  'soon',
  'fresh',
  'none',
]

export const MENU_COMPLETENESS: readonly MenuCompleteness[] = [
  'empty',
  'planned',
  'done',
]

export const MENU_ITEM_KINDS: readonly MenuItemKind[] = ['recipe', 'custom']

export const MENU_ITEM_STATUSES: readonly MenuItemStatus[] = ['planned', 'done']

export const STOCK_IMPACTS: readonly StockImpact[] = [
  'pending',
  'deducted',
  'none',
]

export const RECOMMENDATION_GROUP_KEYS: readonly RecommendationGroupKey[] = [
  'cookable',
  'missing',
]

function isOneOf<T extends string>(
  options: readonly T[],
  value: unknown,
): value is T {
  return typeof value === 'string' && (options as readonly string[]).includes(value)
}

export const isMeal = (value: unknown): value is Meal => isOneOf(MEALS, value)

export const isLocation = (value: unknown): value is Location =>
  isOneOf(LOCATIONS, value)

export const isIngredientCategory = (
  value: unknown,
): value is IngredientCategory => isOneOf(INGREDIENT_CATEGORIES, value)

export const isRecipeCategory = (value: unknown): value is RecipeCategory =>
  isOneOf(RECIPE_CATEGORIES, value)

export const isIngredientRole = (value: unknown): value is IngredientRole =>
  isOneOf(INGREDIENT_ROLES, value)

export const isExpiryStatus = (value: unknown): value is ExpiryStatus =>
  isOneOf(EXPIRY_STATUSES, value)

export const isMenuCompleteness = (
  value: unknown,
): value is MenuCompleteness => isOneOf(MENU_COMPLETENESS, value)

export const isMenuItemStatus = (value: unknown): value is MenuItemStatus =>
  isOneOf(MENU_ITEM_STATUSES, value)

export const isStockImpact = (value: unknown): value is StockImpact =>
  isOneOf(STOCK_IMPACTS, value)

export const isRecommendationGroupKey = (
  value: unknown,
): value is RecommendationGroupKey => isOneOf(RECOMMENDATION_GROUP_KEYS, value)
