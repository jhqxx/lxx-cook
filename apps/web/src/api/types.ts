/**
 * 类型来源：contracts/openapi.yaml（v0.1）。
 * 这里只声明前端实际消费的模型；字段名、枚举值与契约保持一致。
 */

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack'
export type Location = 'fridge' | 'freezer' | 'pantry'
export type IngredientCategory =
  | 'vegetable'
  | 'meat_egg'
  | 'seafood'
  | 'soy'
  | 'staple'
  | 'seasoning'
  | 'other'
export type RecipeCategory = 'meat' | 'vegetable' | 'soup' | 'staple' | 'other'
export type IngredientRole = 'main' | 'aux' | 'seasoning'
export type ExpiryStatus = 'expired' | 'soon' | 'fresh' | 'none'
export type MenuCompleteness = 'empty' | 'planned' | 'done'
export type MenuItemKind = 'recipe' | 'custom'
export type MenuItemStatus = 'planned' | 'done'
export type StockImpact = 'pending' | 'deducted' | 'none'
export type RecommendationGroupKey = 'cookable' | 'missing'
export type EmptyReason = 'INVENTORY_EMPTY' | null

export interface IngredientRef {
  id: string
  name: string
  category: IngredientCategory
}

export interface InventoryItemView {
  id: string
  ingredient: IngredientRef
  quantity: number
  unit: string
  location: Location
  addedOn: string
  expiresOn: string | null
  note: string
  expiryStatus: ExpiryStatus
  daysUntilExpiry: number | null
  updatedAt: string
}

export interface InventoryListResponse {
  items: InventoryItemView[]
  totalInStock: number
  filteredCount: number
}

export interface RecipeSummary {
  id: string
  name: string
  category: RecipeCategory
  durationMinutes: number | null
  baseServings: 2
  mainIngredientCount: number
}

export interface RecipeRef {
  id: string
  name: string
}

export interface RecipeIngredientView {
  ingredientId: string
  displayName: string
  quantity: number
  unit: string
  role: IngredientRole
}

export interface RecipeStep {
  seq: number
  text: string
}

export interface RecipeDetail {
  id: string
  name: string
  category: RecipeCategory
  durationMinutes: number | null
  baseServings: 2
  mainIngredientCount: number
  ingredients: RecipeIngredientView[]
  steps: RecipeStep[]
  source: 'builtin'
}

export interface RecipeListResponse {
  items: RecipeSummary[]
  total: number
}

export interface MissingIngredient {
  ingredientId: string
  name: string
}

export interface RecommendationItem {
  recipe: RecipeSummary
  status: 'cookable' | 'missing'
  missingMainIngredients: MissingIngredient[]
  matchedMainCount: number
  mainCount: number
  missingCount: number
}

export interface RecommendationGroup {
  key: RecommendationGroupKey
  title: string
  items: RecommendationItem[]
}

export interface RecommendationResponse {
  inventoryItemCount: number
  generatedAt: string
  groups: RecommendationGroup[]
  fallback: boolean
  emptyReason: EmptyReason
}

export interface MenuItemDeductionSummary {
  lineCount: number
  appliedAt: string
}

export interface MenuItemView {
  id: string
  menuId: string
  date: string
  meal: Meal
  kind: MenuItemKind
  recipe: RecipeRef | null
  customName: string | null
  servings: number
  status: MenuItemStatus
  doneAt: string | null
  stockImpact: StockImpact
  deductionSummary: MenuItemDeductionSummary | null
}

export interface MenuMealView {
  meal: Meal
  menuId: string | null
  completeness: MenuCompleteness
  items: MenuItemView[]
}

export interface MenuDayView {
  date: string
  meals: MenuMealView[]
}
