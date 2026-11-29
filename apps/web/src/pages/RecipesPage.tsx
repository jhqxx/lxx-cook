import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getRecipes } from '../api/endpoints'
import { isRecipeCategory, RECIPE_CATEGORIES } from '../api/enums'
import type { RecipeCategory, RecipeSummary } from '../api/types'
import { Badge } from '../components/Badge'
import {
  ArrowRightIcon,
  BookIcon,
  ClockIcon,
  RefreshIcon,
  SearchIcon,
} from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import { EmptyState, ErrorState, Notice } from '../components/StatePanel'
import { LoadingRegion, Skeleton, SkeletonLines } from '../components/Skeleton'
import { useAsyncData } from '../hooks/useAsyncData'
import { useDebouncedValue, useDocumentTitle } from '../hooks/useDocumentTitle'
import { RECIPE_CATEGORY_LABELS, labelOf } from '../lib/labels'
import { formatDuration, formatNumber } from '../lib/format'

function RecipeCard({ recipe }: { recipe: RecipeSummary }) {
  const detailPath = recipe.id
    ? `/recipes/${encodeURIComponent(recipe.id)}`
    : null

  return (
    <li className="recipe-card">
      <div className="recipe-card__top">
        <Badge tone="brand">
          {labelOf(RECIPE_CATEGORY_LABELS, recipe.category)}
        </Badge>
        <span className="recipe-card__category">2 人份基准</span>
      </div>

      <h3 className="recipe-card__title">
        {detailPath ? <Link to={detailPath}>{recipe.name}</Link> : recipe.name}
      </h3>

      <p className="recipe-card__meta">
        <span>
          <ClockIcon size={15} />
          {formatDuration(recipe.durationMinutes)}
        </span>
        <span>主料 {formatNumber(recipe.mainIngredientCount)} 种</span>
      </p>

      <div className="recipe-card__footer">
        <span>内置菜谱</span>
        {detailPath ? (
          <Link className="text-link" to={detailPath}>
            看用料与步骤
            <ArrowRightIcon size={15} />
          </Link>
        ) : null}
      </div>
    </li>
  )
}

function RecipeSkeleton() {
  return (
    <LoadingRegion label="正在加载菜谱库">
      <div className="section-heading">
        <Skeleton width={140} height={24} />
        <Skeleton width={70} height={14} />
      </div>
      <div className="card-grid card-grid--four">
        {Array.from({ length: 8 }, (_, index) => (
          <div className="recipe-card recipe-card--skeleton" key={index}>
            <Skeleton width={62} height={20} radius={999} />
            <Skeleton width="64%" height={24} />
            <SkeletonLines count={2} />
          </div>
        ))}
      </div>
    </LoadingRegion>
  )
}

export function RecipesPage() {
  useDocumentTitle('菜谱库')
  const [searchParams, setSearchParams] = useSearchParams()
  const q = searchParams.get('q') ?? ''
  const categoryParam = searchParams.get('category')
  const category: RecipeCategory | null = isRecipeCategory(categoryParam)
    ? categoryParam
    : null

  const [searchInput, setSearchInput] = useState(q)
  const debouncedSearch = useDebouncedValue(searchInput, 300)

  const updateParam = useCallback(
    (key: string, value: string | null) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          if (value === null || value === '') next.delete(key)
          else next.set(key, value)
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  useEffect(() => {
    const next = debouncedSearch.trim()
    if (next !== q) updateParam('q', next || null)
  }, [debouncedSearch, q, updateParam])

  const { data, error, status, isLoading, isRefreshing, reload } = useAsyncData(
    (signal) => getRecipes({ q, category }, signal),
    [q, category],
  )

  const hasFilters = q.trim().length > 0 || category !== null
  const items = data?.items ?? []

  const clearFilters = () => {
    setSearchInput('')
    setSearchParams(new URLSearchParams(), { replace: true })
  }

  return (
    <div className="page">
      <PageHeader
        eyebrow={
          <>
            <BookIcon size={16} />
            <span>内置菜谱 · 只读</span>
          </>
        }
        title="菜谱库"
        description="浏览全部内置菜谱，按菜名或分类筛选；总数取接口的 total，不是当前渲染数量。"
        actions={
          <button
            type="button"
            className="button button--secondary"
            onClick={reload}
            disabled={isLoading}
          >
            <RefreshIcon size={18} />
            {isLoading ? '刷新中…' : '刷新'}
          </button>
        }
      />

      <div className="recipe-toolbar">
        <form
          className="search-field"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            updateParam('q', searchInput.trim() || null)
          }}
        >
          <label htmlFor="recipe-search">按菜名找</label>
          <div className="search-field__control">
            <SearchIcon size={18} />
            <input
              id="recipe-search"
              type="search"
              value={searchInput}
              maxLength={20}
              placeholder="例如：番茄炒蛋"
              onChange={(event) => setSearchInput(event.target.value)}
            />
            {searchInput ? (
              <button
                type="button"
                className="search-field__clear"
                aria-label="清空搜索"
                onClick={() => {
                  setSearchInput('')
                  updateParam('q', null)
                }}
              >
                ×
              </button>
            ) : null}
          </div>
        </form>

        <div className="filter-chips" role="group" aria-label="按菜谱分类筛选">
          <button
            type="button"
            className={`filter-chip ${category === null ? 'is-active' : ''}`}
            aria-pressed={category === null}
            onClick={() => updateParam('category', null)}
          >
            全部
          </button>
          {RECIPE_CATEGORIES.map((item) => (
            <button
              type="button"
              className={`filter-chip ${category === item ? 'is-active' : ''}`}
              aria-pressed={category === item}
              key={item}
              onClick={() =>
                updateParam('category', category === item ? null : item)
              }
            >
              {RECIPE_CATEGORY_LABELS[item]}
            </button>
          ))}
        </div>
      </div>

      {!data && status === 'loading' ? <RecipeSkeleton /> : null}

      {!data && error ? (
        <ErrorState title="菜谱库没取到" error={error} onRetry={reload} />
      ) : null}

      {data ? (
        <>
          {isRefreshing ? <Notice title="正在更新筛选结果…" /> : null}

          {status === 'error' && error ? (
            <Notice
              tone="warning"
              title="刷新失败，正在显示上一次的结果"
              action={
                <button
                  type="button"
                  className="button button--small"
                  onClick={reload}
                >
                  重试
                </button>
              }
            >
              {error.message}
            </Notice>
          ) : null}

          <div className="section-heading">
            <h2>{hasFilters ? '筛选结果' : '全部菜谱'}</h2>
            <span>
              共 {formatNumber(data.total)} 道
              {hasFilters ? ` · 当前 ${items.length} 道` : ''}
            </span>
          </div>

          {items.length === 0 ? (
            hasFilters ? (
              <EmptyState
                icon={<SearchIcon size={28} />}
                title="没有找到符合条件的菜谱"
                description={`当前条件：${[
                  q ? `菜名包含「${q}」` : '',
                  category
                    ? `分类为「${RECIPE_CATEGORY_LABELS[category]}」`
                    : '',
                ]
                  .filter(Boolean)
                  .join('，')}`}
                primaryAction={
                  <button
                    type="button"
                    className="button button--primary"
                    onClick={clearFilters}
                  >
                    清除全部筛选
                  </button>
                }
              />
            ) : (
              <EmptyState
                icon={<BookIcon size={28} />}
                title="菜谱库还没准备好"
                description="接口返回 0 道菜谱；这是数据未就绪，不是筛选造成的。"
                primaryAction={
                  <button
                    type="button"
                    className="button button--primary"
                    onClick={reload}
                  >
                    <RefreshIcon size={18} />
                    重新加载
                  </button>
                }
              />
            )
          ) : (
            <ul className="card-grid card-grid--four">
              {items.map((recipe, index) => (
                <RecipeCard
                  recipe={recipe}
                  key={`${recipe.id}-${index}`}
                />
              ))}
            </ul>
          )}

          <p className="page-footnote">
            菜谱为内置只读数据；筛选字段为 q 与 category，均由接口处理。
          </p>
        </>
      ) : null}
    </div>
  )
}
