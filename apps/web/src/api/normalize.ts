import { ApiError } from './client'
import {
  MEALS,
  isExpiryStatus,
  isIngredientCategory,
  isIngredientRole,
  isLocation,
  isMeal,
  isMenuItemStatus,
  isRecipeCategory,
  isRecommendationGroupKey,
  isStockImpact,
} from './enums'
import type {
  IngredientRef,
  InventoryItemView,
  InventoryListResponse,
  MenuDayView,
  MenuItemDeductionSummary,
  MenuItemView,
  MenuMealView,
  RecommendationGroup,
  RecommendationItem,
  RecommendationResponse,
  RecipeDetail,
  RecipeIngredientView,
  RecipeListResponse,
  RecipeRef,
  RecipeStep,
  RecipeSummary,
} from './types'

type UnknownRecord = Record<string, unknown>

const isRecord = (value: unknown): value is UnknownRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asString = (value: unknown, fallback = ''): string => {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return fallback
}

const asNumber = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

const asNullableString = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null

/** 契约要求 date；Mock 偶尔给 RFC3339，这里只取日期部分用于展示。 */
const asDate = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim())
  return match ? match[1] : null
}

const invalidResponse = (model: string): ApiError =>
  new ApiError(`接口返回的${model}结构不符合契约`, {
    code: 'INVALID_RESPONSE',
    status: 200,
  })

function normalizeIngredientRef(value: unknown): IngredientRef {
  const record = isRecord(value) ? value : {}
  return {
    id: asString(record.id),
    name: asString(record.name) || '未命名食材',
    category: isIngredientCategory(record.category) ? record.category : 'other',
  }
}

function normalizeRecipeSummary(value: unknown): RecipeSummary {
  const record = isRecord(value) ? value : {}
  const duration = asNumber(record.durationMinutes, Number.NaN)

  return {
    id: asString(record.id),
    name: asString(record.name) || '未命名菜谱',
    category: isRecipeCategory(record.category) ? record.category : 'other',
    durationMinutes:
      Number.isFinite(duration) && duration > 0 ? Math.round(duration) : null,
    baseServings: 2,
    mainIngredientCount: asNumber(record.mainIngredientCount),
  }
}

function normalizeRecipeRef(value: unknown): RecipeRef | null {
  if (!isRecord(value)) return null
  const id = asString(value.id)
  const name = asString(value.name)
  if (!id && !name) return null
  return { id, name: name || '未命名菜谱' }
}

function normalizeDeductionSummary(
  value: unknown,
): MenuItemDeductionSummary | null {
  if (!isRecord(value)) return null
  const appliedAt = asString(value.appliedAt)
  if (!appliedAt) return null
  return {
    lineCount: asNumber(value.lineCount),
    appliedAt,
  }
}

function normalizeMenuItem(
  value: UnknownRecord,
  meal: MenuDayView['meals'][number]['meal'],
  fallbackDate: string,
): MenuItemView {
  const kind =
    value.kind === 'recipe' || value.kind === 'custom'
      ? value.kind
      : isRecord(value.recipe)
        ? 'recipe'
        : 'custom'

  return {
    id: asString(value.id),
    menuId: asString(value.menuId),
    date: asDate(value.date) ?? fallbackDate,
    meal,
    kind,
    recipe: normalizeRecipeRef(value.recipe),
    customName: asNullableString(value.customName),
    servings: normalizeServings(value.servings),
    status: isMenuItemStatus(value.status) ? value.status : 'planned',
    doneAt: asNullableString(value.doneAt),
    stockImpact: isStockImpact(value.stockImpact)
      ? value.stockImpact
      : 'pending',
    deductionSummary: normalizeDeductionSummary(value.deductionSummary),
  }
}

function normalizeServings(value: unknown): number {
  return value === 0.5 || value === 1 || value === 1.5 || value === 2 ? value : 1
}

/**
 * 契约固定返回早餐/午餐/晚餐/加餐四个餐次。
 * Mock 会返回重复、缺失或顺序错误的餐次，这里按契约补齐；完成度按条目派生，
 * 避免出现「未排」却列表非空的矛盾展示。
 */
export function normalizeMenuDay(
  value: unknown,
  requestedDate: string,
): MenuDayView {
  if (!isRecord(value) || !Array.isArray(value.meals)) {
    throw invalidResponse('菜单')
  }

  const itemsByMeal = new Map<string, UnknownRecord[]>()
  const menuIdByMeal = new Map<string, string>()

  for (const rawMeal of value.meals) {
    if (!isRecord(rawMeal) || !isMeal(rawMeal.meal)) continue
    const merged = itemsByMeal.get(rawMeal.meal) ?? []

    if (Array.isArray(rawMeal.items)) {
      for (const rawItem of rawMeal.items) {
        if (isRecord(rawItem)) merged.push(rawItem)
      }
    }

    itemsByMeal.set(rawMeal.meal, merged)

    const menuId = asNullableString(rawMeal.menuId)
    if (menuId) menuIdByMeal.set(rawMeal.meal, menuId)
  }

  const meals: MenuMealView[] = MEALS.map((meal) => {
    const rawItems = itemsByMeal.get(meal) ?? []
    const items = rawItems.map((item) =>
      normalizeMenuItem(item, meal, requestedDate),
    )
    const allDone =
      items.length > 0 && items.every((item) => item.status === 'done')

    return {
      meal,
      menuId: items.length
        ? (menuIdByMeal.get(meal) ?? items[0]?.menuId ?? null) || null
        : null,
      completeness: items.length === 0 ? 'empty' : allDone ? 'done' : 'planned',
      items,
    }
  })

  return {
    date: asDate(value.date) ?? requestedDate,
    meals,
  }
}

export function normalizeInventory(
  value: unknown,
): InventoryListResponse {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw invalidResponse('库存列表')
  }

  const items: InventoryItemView[] = value.items
    .filter(isRecord)
    .map((record) => {
      const days = asNumber(record.daysUntilExpiry, Number.NaN)

      return {
        id: asString(record.id),
        ingredient: normalizeIngredientRef(record.ingredient),
        quantity: asNumber(record.quantity),
        unit: asString(record.unit),
        location: isLocation(record.location) ? record.location : 'pantry',
        addedOn: asDate(record.addedOn) ?? '',
        expiresOn: asDate(record.expiresOn),
        note: asString(record.note),
        expiryStatus: isExpiryStatus(record.expiryStatus)
          ? record.expiryStatus
          : 'none',
        daysUntilExpiry: Number.isFinite(days) ? Math.round(days) : null,
        updatedAt: asString(record.updatedAt),
      }
    })

  return {
    items,
    totalInStock: asNumber(value.totalInStock, items.length),
    filteredCount: asNumber(value.filteredCount, items.length),
  }
}

export function normalizeRecommendations(
  value: unknown,
): RecommendationResponse {
  if (!isRecord(value) || !Array.isArray(value.groups)) {
    throw invalidResponse('推荐结果')
  }

  const groups: RecommendationGroup[] = []

  for (const rawGroup of value.groups) {
    if (
      !isRecord(rawGroup) ||
      !isRecommendationGroupKey(rawGroup.key)
    ) {
      continue
    }

    const rawItems = Array.isArray(rawGroup.items) ? rawGroup.items : []
    const items = rawItems
      .filter(isRecord)
      .map((rawItem) => normalizeRecommendationItem(rawItem))

    groups.push({
      key: rawGroup.key,
      title:
        asString(rawGroup.title) ||
        (rawGroup.key === 'cookable' ? '现在就能做' : '还差几样'),
      items,
    })
  }

  return {
    inventoryItemCount: asNumber(value.inventoryItemCount),
    generatedAt: asString(value.generatedAt),
    groups,
    fallback: value.fallback === true,
    emptyReason: value.emptyReason === 'INVENTORY_EMPTY' ? 'INVENTORY_EMPTY' : null,
  }
}

function normalizeRecommendationItem(value: UnknownRecord): RecommendationItem {
  const rawMissing = Array.isArray(value.missingMainIngredients)
    ? value.missingMainIngredients
    : []
  const missingMainIngredients = rawMissing.filter(isRecord).map((item) => ({
    ingredientId: asString(item.ingredientId),
    name: asString(item.name) || '未知食材',
  }))

  return {
    recipe: normalizeRecipeSummary(value.recipe),
    status: value.status === 'cookable' ? 'cookable' : 'missing',
    missingMainIngredients,
    matchedMainCount: asNumber(value.matchedMainCount),
    mainCount: asNumber(value.mainCount),
    missingCount: asNumber(value.missingCount),
  }
}

export function normalizeRecipeList(value: unknown): RecipeListResponse {
  if (!isRecord(value) || !Array.isArray(value.items)) {
    throw invalidResponse('菜谱列表')
  }

  const items = value.items
    .filter(isRecord)
    .map((item) => normalizeRecipeSummary(item))

  return {
    items,
    total: asNumber(value.total, items.length),
  }
}

function normalizeRecipeIngredients(value: unknown): RecipeIngredientView[] {
  if (!Array.isArray(value)) return []

  return value.filter(isRecord).map((item) => ({
    ingredientId: asString(item.ingredientId),
    displayName: asString(item.displayName) || '未命名食材',
    quantity: asNumber(item.quantity),
    unit: asString(item.unit),
    role: isIngredientRole(item.role) ? item.role : 'aux',
  }))
}

function normalizeRecipeSteps(value: unknown): RecipeStep[] {
  if (!Array.isArray(value)) return []

  return value
    .filter(isRecord)
    .map((item, index) => ({
      seq: Math.max(1, Math.round(asNumber(item.seq, index + 1))),
      text: asString(item.text),
    }))
    .filter((step) => step.text.length > 0)
}

export function normalizeRecipeDetail(value: unknown): RecipeDetail {
  if (!isRecord(value)) {
    throw invalidResponse('菜谱详情')
  }

  return {
    id: asString(value.id),
    name: asString(value.name) || '未命名菜谱',
    category: isRecipeCategory(value.category) ? value.category : 'other',
    durationMinutes: (() => {
      const duration = asNumber(value.durationMinutes, Number.NaN)
      return Number.isFinite(duration) && duration > 0
        ? Math.round(duration)
        : null
    })(),
    baseServings: 2,
    mainIngredientCount: asNumber(value.mainIngredientCount),
    ingredients: normalizeRecipeIngredients(value.ingredients),
    steps: normalizeRecipeSteps(value.steps),
    source: 'builtin',
  }
}
