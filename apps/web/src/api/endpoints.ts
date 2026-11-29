import { request } from './client'
import {
  normalizeInventory,
  normalizeMenuDay,
  normalizeRecipeDetail,
  normalizeRecipeList,
  normalizeRecommendations,
} from './normalize'
import type {
  InventoryListResponse,
  MenuDayView,
  RecipeCategory,
  RecipeDetail,
  RecipeListResponse,
  RecommendationResponse,
} from './types'

export async function getMenuDay(
  date: string,
  signal: AbortSignal,
): Promise<MenuDayView> {
  const raw = await request<unknown>(`/menus/${encodeURIComponent(date)}`, {
    signal,
  })
  return normalizeMenuDay(raw, date)
}

export async function getInventory(
  signal: AbortSignal,
): Promise<InventoryListResponse> {
  const raw = await request<unknown>('/inventory', { signal })
  return normalizeInventory(raw)
}

export async function getRecommendations(
  onlyCookable: boolean,
  signal: AbortSignal,
): Promise<RecommendationResponse> {
  const raw = await request<unknown>('/recommendations', {
    signal,
    query: onlyCookable ? { onlyCookable: true } : undefined,
  })
  return normalizeRecommendations(raw)
}

export async function getRecipes(
  filters: { q?: string; category?: RecipeCategory | null },
  signal: AbortSignal,
): Promise<RecipeListResponse> {
  const raw = await request<unknown>('/recipes', {
    signal,
    query: {
      q: filters.q?.trim() || undefined,
      category: filters.category ?? undefined,
      limit: 200,
    },
  })
  return normalizeRecipeList(raw)
}

export async function getRecipe(
  id: string,
  signal: AbortSignal,
): Promise<RecipeDetail> {
  const raw = await request<unknown>(`/recipes/${encodeURIComponent(id)}`, {
    signal,
  })
  return normalizeRecipeDetail(raw)
}
