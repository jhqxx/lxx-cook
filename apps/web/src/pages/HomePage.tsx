import { Link } from 'react-router-dom'
import { getMenuDay } from '../api/endpoints'
import type { MenuDayView, MenuItemView } from '../api/types'
import { Badge } from '../components/Badge'
import {
  ArrowRightIcon,
  CalendarIcon,
  CheckIcon,
  LeafIcon,
  RefreshIcon,
} from '../components/Icons'
import { PageHeader, Stat } from '../components/PageHeader'
import { EmptyState, ErrorState, Notice } from '../components/StatePanel'
import { LoadingRegion, Skeleton, SkeletonLines } from '../components/Skeleton'
import { useAsyncData } from '../hooks/useAsyncData'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import {
  COMPLETENESS_LABELS,
  MEAL_LABELS,
  MENU_ITEM_STATUS_LABELS,
  STOCK_IMPACT_LABELS,
} from '../lib/labels'
import {
  formatDate,
  formatDateTime,
  formatFullDate,
  formatServings,
  todayInShanghai,
} from '../lib/format'

function itemName(item: MenuItemView): string {
  if (item.kind === 'custom') {
    return item.customName ?? item.recipe?.name ?? '未命名菜品'
  }
  return item.recipe?.name ?? item.customName ?? '未命名菜品'
}

function completenessTone(
  completeness: MenuDayView['meals'][number]['completeness'],
): 'neutral' | 'brand' | 'success' {
  if (completeness === 'done') return 'success'
  if (completeness === 'planned') return 'brand'
  return 'neutral'
}

function MenuItemRow({ item }: { item: MenuItemView }) {
  return (
    <li className="menu-item">
      <div className="menu-item__main">
        <span className="menu-item__name">{itemName(item)}</span>
        <span className="menu-item__badges">
          {item.kind === 'custom' ? (
            <Badge tone="accent">自定义</Badge>
          ) : null}
          <Badge tone={item.status === 'done' ? 'success' : 'neutral'}>
            {MENU_ITEM_STATUS_LABELS[item.status]}
          </Badge>
          <Badge tone={item.stockImpact === 'deducted' ? 'brand' : 'neutral'}>
            {STOCK_IMPACT_LABELS[item.stockImpact]}
          </Badge>
        </span>
      </div>
      <div className="menu-item__meta">
        <span>{formatServings(item.servings)}</span>
        {item.doneAt ? (
          <span>
            <CheckIcon size={14} /> {formatDateTime(item.doneAt)}
          </span>
        ) : null}
      </div>
    </li>
  )
}

function MenuSkeleton() {
  return (
    <LoadingRegion label="正在加载今天的菜单">
      <div className="stat-grid">
        {Array.from({ length: 3 }, (_, index) => (
          <div className="stat stat--skeleton" key={index}>
            <Skeleton width="35%" height={10} />
            <Skeleton width="52%" height={28} />
          </div>
        ))}
      </div>
      <div className="meal-grid">
        {Array.from({ length: 4 }, (_, index) => (
          <div className="meal-card" key={index}>
            <div className="meal-card__head">
              <Skeleton width={92} height={22} />
              <Skeleton width={56} height={20} radius={999} />
            </div>
            <SkeletonLines count={2} />
          </div>
        ))}
      </div>
    </LoadingRegion>
  )
}

export function HomePage() {
  useDocumentTitle('今日菜单')
  const today = todayInShanghai()
  const { data, error, status, isLoading, isRefreshing, reload } = useAsyncData(
    (signal) => getMenuDay(today, signal),
    [today],
  )

  const allItems = data?.meals.flatMap((meal) => meal.items) ?? []
  const doneCount = allItems.filter((item) => item.status === 'done').length
  const plannedCount = allItems.length - doneCount

  return (
    <div className="page">
      <PageHeader
        eyebrow={
          <>
            <CalendarIcon size={16} />
            <time dateTime={today}>{formatFullDate(today)}</time>
          </>
        }
        title="今日菜单"
        description="今天四餐的安排与完成情况，完成度与库存影响都以接口返回为准。"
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

      {!data && status === 'loading' ? <MenuSkeleton /> : null}

      {!data && error ? (
        <ErrorState
          title="今天的菜单没取到"
          error={error}
          onRetry={reload}
          secondaryAction={
            <Link className="button button--ghost" to="/inventory">
              去冰箱看看
            </Link>
          }
        />
      ) : null}

      {data ? (
        <>
          {isRefreshing ? (
            <Notice title="正在刷新今天的菜单…" />
          ) : null}

          {status === 'error' && error ? (
            <Notice
              tone="warning"
              title="刷新失败，正在显示上一次的数据"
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

          <div className="stat-grid">
            <Stat
              label="已排菜品"
              value={`${allItems.length} 道`}
              hint={`${formatDate(today)} 四餐合计`}
            />
            <Stat label="计划中" value={`${plannedCount} 道`} hint="还没标记已做" />
            <Stat label="已做" value={`${doneCount} 道`} hint="完成度由条目派生" />
          </div>

          {allItems.length === 0 ? (
            <EmptyState
              compact
              icon={<LeafIcon size={26} />}
              title="今天四餐都还没排"
              description="四个餐次仍然保留；可以先去推荐里看看现在能做什么。"
              primaryAction={
                <Link className="button button--primary" to="/recommend">
                  去推荐里找菜
                  <ArrowRightIcon size={18} />
                </Link>
              }
              secondaryAction={
                <Link className="button button--ghost" to="/inventory">
                  查看库存
                </Link>
              }
            />
          ) : null}

          <div className="meal-grid">
            {data.meals.map((meal) => (
              <section
                className="meal-card"
                key={meal.meal}
                aria-labelledby={`meal-${meal.meal}`}
              >
                <header className="meal-card__head">
                  <div>
                    <h2 id={`meal-${meal.meal}`}>{MEAL_LABELS[meal.meal]}</h2>
                    <p>{meal.items.length} 道菜</p>
                  </div>
                  <Badge tone={completenessTone(meal.completeness)}>
                    {COMPLETENESS_LABELS[meal.completeness]}
                  </Badge>
                </header>

                {meal.items.length === 0 ? (
                  <div className="meal-card__empty">
                    <p>这一餐还没排菜</p>
                    <Link className="text-link" to="/recommend">
                      去推荐里选
                      <ArrowRightIcon size={15} />
                    </Link>
                  </div>
                ) : (
                  <ul className="menu-list">
                    {meal.items.map((item, index) => (
                      <MenuItemRow
                        item={item}
                        key={`${item.id}-${index}`}
                      />
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>

          <p className="page-footnote">
            完成度由条目派生；Mock 数据只用于验证结构与交互。
          </p>
        </>
      ) : null}
    </div>
  )
}
