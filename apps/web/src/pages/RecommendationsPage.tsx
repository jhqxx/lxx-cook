import { Link, useSearchParams } from 'react-router-dom'
import { getRecommendations } from '../api/endpoints'
import type {
  RecommendationItem,
  RecommendationResponse,
} from '../api/types'
import { Badge } from '../components/Badge'
import {
  ArrowRightIcon,
  LeafIcon,
  RefreshIcon,
  SparklesIcon,
} from '../components/Icons'
import { PageHeader, Stat } from '../components/PageHeader'
import { EmptyState, ErrorState, Notice } from '../components/StatePanel'
import { LoadingRegion, Skeleton, SkeletonLines } from '../components/Skeleton'
import { useAsyncData } from '../hooks/useAsyncData'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import {
  RECIPE_CATEGORY_LABELS,
  labelOf,
} from '../lib/labels'
import { formatDateTime, formatDuration, formatNumber } from '../lib/format'

function OnlyCookableSwitch({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="switch">
      <input
        type="checkbox"
        className="switch__input"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch__track" aria-hidden="true">
        <span className="switch__thumb" />
      </span>
      <span className="switch__label">只看可做</span>
    </label>
  )
}

function RecommendationCard({ item }: { item: RecommendationItem }) {
  const { recipe } = item
  const isCookable = item.status === 'cookable'
  const detailPath = recipe.id
    ? `/recipes/${encodeURIComponent(recipe.id)}`
    : null

  return (
    <li className="recipe-card">
      <div className="recipe-card__top">
        <Badge tone={isCookable ? 'success' : 'warning'}>
          {isCookable ? '现在能做' : `还差 ${item.missingCount} 样`}
        </Badge>
        <span className="recipe-card__category">
          {labelOf(RECIPE_CATEGORY_LABELS, recipe.category)}
        </span>
      </div>

      <h3 className="recipe-card__title">
        {detailPath ? <Link to={detailPath}>{recipe.name}</Link> : recipe.name}
      </h3>

      <p className="recipe-card__meta">
        <span>{formatDuration(recipe.durationMinutes)}</span>
        <span>基准 2 人份</span>
        <span>主料 {formatNumber(recipe.mainIngredientCount)} 种</span>
      </p>

      <p className="recipe-card__match">
        主料匹配 <strong>{formatNumber(item.matchedMainCount)}</strong> /{' '}
        {formatNumber(item.mainCount)}
      </p>

      {item.missingMainIngredients.length > 0 ? (
        <div className="recipe-card__missing">
          <span className="field-label">缺少主料</span>
          <ul className="chip-list">
            {item.missingMainIngredients.map((missing, index) => (
              <li className="chip" key={`${missing.ingredientId}-${index}`}>
                {missing.name}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="recipe-card__ready">主料都在冰箱里</p>
      )}

      <div className="recipe-card__footer">
        <span>缺料 {formatNumber(item.missingCount)} 样</span>
        {detailPath ? (
          <Link className="text-link" to={detailPath}>
            查看菜谱
            <ArrowRightIcon size={15} />
          </Link>
        ) : null}
      </div>
    </li>
  )
}

function RecommendationSkeleton() {
  return (
    <LoadingRegion label="正在按冰箱里的食材找菜">
      <div className="stat-grid">
        {Array.from({ length: 3 }, (_, index) => (
          <div className="stat stat--skeleton" key={index}>
            <Skeleton width="38%" height={10} />
            <Skeleton width="56%" height={28} />
          </div>
        ))}
      </div>
      <div className="recommend-group">
        <Skeleton width={180} height={24} />
        <div className="card-grid">
          {Array.from({ length: 4 }, (_, index) => (
            <div className="recipe-card recipe-card--skeleton" key={index}>
              <Skeleton width={78} height={20} radius={999} />
              <Skeleton width="58%" height={24} />
              <SkeletonLines count={3} />
            </div>
          ))}
        </div>
      </div>
    </LoadingRegion>
  )
}

function groupCount(response: RecommendationResponse): number {
  return response.groups.reduce((total, group) => total + group.items.length, 0)
}

export function RecommendationsPage() {
  useDocumentTitle('找菜推荐')
  const [searchParams, setSearchParams] = useSearchParams()
  const onlyCookable = searchParams.get('onlyCookable') === 'true'

  const { data, error, status, isLoading, isRefreshing, reload } = useAsyncData(
    (signal) => getRecommendations(onlyCookable, signal),
    [onlyCookable],
  )

  const setOnlyCookable = (checked: boolean) => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (checked) next.set('onlyCookable', 'true')
        else next.delete('onlyCookable')
        return next
      },
      { replace: true },
    )
  }

  const totalItems = data ? groupCount(data) : 0
  const cookableCount =
    data?.groups
      .flatMap((group) => group.items)
      .filter((item) => item.status === 'cookable').length ?? 0
  const missingCount = totalItems - cookableCount

  return (
    <div className="page">
      <PageHeader
        eyebrow={
          <>
            <SparklesIcon size={16} />
            <span>按现有食材找菜</span>
          </>
        }
        title="找菜推荐"
        description="每次进入都按当前在库重新计算；分组、组内顺序和匹配数全部按接口返回展示，前端不重排。"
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

      {!data && status === 'loading' ? <RecommendationSkeleton /> : null}

      {!data && error ? (
        <ErrorState
          title="这次没找到菜"
          error={error}
          onRetry={reload}
          secondaryAction={
            <Link className="button button--ghost" to="/inventory">
              查看库存
            </Link>
          }
        />
      ) : null}

      {data ? (
        <>
          {isRefreshing ? <Notice title="正在重新计算推荐…" /> : null}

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

          <div className="recommend-toolbar">
            <OnlyCookableSwitch
              checked={onlyCookable}
              onChange={setOnlyCookable}
            />
            <p className="recommend-toolbar__meta">
              参与匹配 <strong>{formatNumber(data.inventoryItemCount)}</strong>{' '}
              条在库 · 生成于 {formatDateTime(data.generatedAt)}
            </p>
          </div>

          <div className="stat-grid">
            <Stat
              label="推荐菜品"
              value={`${formatNumber(totalItems)} 道`}
              hint="当前结果合计"
            />
            <Stat
              label="现在能做"
              value={`${formatNumber(cookableCount)} 道`}
              hint="status = cookable"
            />
            <Stat
              label="还差几样"
              value={`${formatNumber(missingCount)} 道`}
              hint="status = missing"
            />
          </div>

          {data.fallback ? (
            <Notice
              tone="warning"
              title="暂时都差一点"
              action={
                <Link className="button button--small" to="/recipes">
                  查看全部菜谱
                </Link>
              }
            >
              有食材，但当前没有可直接做的菜；下面是缺料最少的几道。
            </Notice>
          ) : null}

          {totalItems === 0 ? (
            data.emptyReason === 'INVENTORY_EMPTY' ||
            data.inventoryItemCount === 0 ? (
              <EmptyState
                icon={<LeafIcon size={28} />}
                title="先往冰箱里加食材"
                description="推荐只基于当前在库计算；库存为空时不会返回菜谱。"
                primaryAction={
                  <Link className="button button--primary" to="/inventory">
                    去冰箱看看
                  </Link>
                }
              />
            ) : onlyCookable ? (
              <EmptyState
                icon={<SparklesIcon size={28} />}
                title="现在还没有能直接做的菜"
                description="关掉「只看可做」，可以看到还差几样的菜。"
                primaryAction={
                  <button
                    type="button"
                    className="button button--primary"
                    onClick={() => setOnlyCookable(false)}
                  >
                    关闭只看可做
                  </button>
                }
              />
            ) : (
              <EmptyState
                icon={<LeafIcon size={28} />}
                title="这次没有找到合适的菜"
                description="接口返回了空分组；可以刷新重试，或先去库存页确认在库食材。"
                primaryAction={
                  <button
                    type="button"
                    className="button button--primary"
                    onClick={reload}
                  >
                    <RefreshIcon size={18} />
                    重新计算
                  </button>
                }
              />
            )
          ) : (
            <div className="recommend-groups">
              {data.groups.map((group, groupIndex) => {
                const headingId = `recommend-${group.key}-${groupIndex}`

                return (
                  <section
                    className="recommend-group"
                    key={headingId}
                    aria-labelledby={headingId}
                  >
                    <div className="section-heading">
                      <h2 id={headingId}>{group.title}</h2>
                      <span>{group.items.length} 道</span>
                    </div>
                    {group.items.length === 0 ? (
                      <p className="group-empty">这一组暂时没有菜。</p>
                    ) : (
                      <ul className="card-grid">
                        {group.items.map((item, index) => (
                          <RecommendationCard
                            item={item}
                            key={`${group.key}-${item.recipe.id}-${index}`}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                )
              })}
            </div>
          )}

          <p className="page-footnote">
            推荐顺序由服务端一次确定；Mock 数据只用于验证结构与交互。
          </p>
        </>
      ) : null}
    </div>
  )
}
