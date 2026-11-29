import { Link, useParams } from 'react-router-dom'
import { getRecipe } from '../api/endpoints'
import type { IngredientRole } from '../api/types'
import { Badge } from '../components/Badge'
import {
  ArrowRightIcon,
  BookIcon,
  ChevronLeftIcon,
  ClockIcon,
  LeafIcon,
} from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import { EmptyState, ErrorState, Notice } from '../components/StatePanel'
import { LoadingRegion, Skeleton, SkeletonLines } from '../components/Skeleton'
import { useAsyncData } from '../hooks/useAsyncData'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { RECIPE_CATEGORY_LABELS, ROLE_LABELS, labelOf } from '../lib/labels'
import { formatDuration, formatNumber } from '../lib/format'

const ROLE_ORDER: readonly IngredientRole[] = ['main', 'aux', 'seasoning']

function RecipeDetailSkeleton() {
  return (
    <LoadingRegion label="正在加载菜谱详情">
      <div className="detail-layout">
        <div>
          <Skeleton width="42%" height={32} />
          <Skeleton width="68%" height={16} />
          <div className="detail-skeleton-block">
            {Array.from({ length: 4 }, (_, index) => (
              <SkeletonLines count={1} key={index} />
            ))}
          </div>
        </div>
        <div className="detail-skeleton-block">
          {Array.from({ length: 5 }, (_, index) => (
            <SkeletonLines count={2} key={index} />
          ))}
        </div>
      </div>
    </LoadingRegion>
  )
}

export function RecipeDetailPage() {
  const { id = '' } = useParams()
  const { data, error, status, isRefreshing, reload } = useAsyncData(
    (signal) => getRecipe(id, signal),
    [id],
  )

  useDocumentTitle(data?.name ?? '菜谱详情')

  const roleGroups = ROLE_ORDER.map((role) => ({
    role,
    items: data?.ingredients.filter((item) => item.role === role) ?? [],
  })).filter((group) => group.items.length > 0)

  const backAction = (
    <Link className="button button--secondary" to="/recipes">
      <ChevronLeftIcon size={18} />
      回菜谱库
    </Link>
  )

  return (
    <div className="page">
      <PageHeader
        eyebrow={
          <>
            <BookIcon size={16} />
            <span>菜谱详情 · 只读</span>
          </>
        }
        title={data?.name ?? '菜谱详情'}
        description={
          data
            ? `${labelOf(RECIPE_CATEGORY_LABELS, data.category)} · ${formatDuration(
                data.durationMinutes,
              )} · 基准 ${data.baseServings} 人份`
            : '用料与步骤都来自内置菜谱库。'
        }
        actions={backAction}
      />

      {!data && status === 'loading' ? <RecipeDetailSkeleton /> : null}

      {!data && error ? (
        error.status === 404 ? (
          <EmptyState
            icon={<BookIcon size={28} />}
            title="没找到这道菜"
            description="它可能已经不在菜谱库里了。"
            primaryAction={
              <Link className="button button--primary" to="/recipes">
                回菜谱库
              </Link>
            }
            secondaryAction={
              <Link className="button button--ghost" to="/recommend">
                去找菜
              </Link>
            }
          />
        ) : (
          <ErrorState
            title="这道菜没取到"
            error={error}
            onRetry={reload}
            secondaryAction={backAction}
          />
        )
      ) : null}

      {data ? (
        <>
          {isRefreshing ? (
            <p className="refresh-note" role="status">
              正在刷新菜谱…
            </p>
          ) : null}

          {status === 'error' && error ? (
            <Notice
              tone="warning"
              title="刷新失败，仍在显示已加载的内容"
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

          {data.ingredients.length === 0 && data.steps.length === 0 ? (
            <EmptyState
              icon={<LeafIcon size={28} />}
              title="这道菜的用料还没准备好"
              description="接口返回了空用料与空步骤；可以回菜谱库换一道。"
              primaryAction={
                <Link className="button button--primary" to="/recipes">
                  回菜谱库
                </Link>
              }
            />
          ) : (
            <div className="detail-layout">
              <div className="detail-main">
                <div className="detail-meta">
                  <Badge tone="brand">
                    {labelOf(RECIPE_CATEGORY_LABELS, data.category)}
                  </Badge>
                  <span className="detail-meta__item">
                    <ClockIcon size={15} />
                    {formatDuration(data.durationMinutes)}
                  </span>
                  <span className="detail-meta__item">
                    主料 {formatNumber(data.mainIngredientCount)} 种
                  </span>
                  <span className="detail-meta__item">内置只读</span>
                </div>

                <section aria-labelledby="recipe-ingredients">
                  <div className="section-heading">
                    <h2 id="recipe-ingredients">用料</h2>
                    <span>1 份 = 2 人份</span>
                  </div>

                  {roleGroups.length === 0 ? (
                    <p className="group-empty">还没有录入用料。</p>
                  ) : (
                    <div className="ingredient-groups">
                      {roleGroups.map((group) => (
                        <div className="ingredient-group" key={group.role}>
                          <h3>{ROLE_LABELS[group.role]}</h3>
                          <table className="ingredient-table">
                            <caption className="sr-only">
                              {ROLE_LABELS[group.role]}清单
                            </caption>
                            <thead>
                              <tr>
                                <th scope="col">食材</th>
                                <th scope="col">用量</th>
                                <th scope="col">角色</th>
                              </tr>
                            </thead>
                            <tbody>
                              {group.items.map((ingredient, index) => (
                                <tr
                                  key={`${ingredient.ingredientId}-${index}`}
                                >
                                  <td data-label="食材">
                                    {ingredient.displayName}
                                  </td>
                                  <td data-label="用量">
                                    {formatNumber(ingredient.quantity)}{' '}
                                    {ingredient.unit}
                                  </td>
                                  <td data-label="角色">
                                    {ROLE_LABELS[ingredient.role]}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {group.role === 'seasoning' ? (
                            <p className="ingredient-group__note">
                              调料只展示，不参与扣减。
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              <section className="detail-side" aria-labelledby="recipe-steps">
                <div className="section-heading">
                  <h2 id="recipe-steps">做法</h2>
                  <span>{data.steps.length} 步</span>
                </div>

                {data.steps.length === 0 ? (
                  <p className="group-empty">还没有录入步骤。</p>
                ) : (
                  <ol className="step-list">
                    {data.steps.map((step, index) => (
                      <li className="step" key={`${step.seq}-${index}`}>
                        <span className="step__index" aria-hidden="true">
                          {index + 1}
                        </span>
                        <p>{step.text}</p>
                      </li>
                    ))}
                  </ol>
                )}

                <Link className="button button--ghost detail-back" to="/recommend">
                  按冰箱食材找菜
                  <ArrowRightIcon size={16} />
                </Link>
              </section>
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}
