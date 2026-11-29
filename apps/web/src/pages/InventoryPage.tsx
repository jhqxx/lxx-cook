import { Link } from 'react-router-dom'
import { getInventory } from '../api/endpoints'
import type { InventoryItemView } from '../api/types'
import { Badge } from '../components/Badge'
import { BoxIcon, LeafIcon, RefreshIcon } from '../components/Icons'
import { PageHeader, Stat } from '../components/PageHeader'
import { EmptyState, ErrorState, Notice } from '../components/StatePanel'
import { LoadingRegion, Skeleton } from '../components/Skeleton'
import { useAsyncData } from '../hooks/useAsyncData'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import {
  EXPIRY_LABELS,
  INGREDIENT_CATEGORY_LABELS,
  LOCATION_LABELS,
} from '../lib/labels'
import {
  formatDate,
  formatDaysUntilExpiry,
  formatNumber,
  formatQuantity,
} from '../lib/format'

function InventoryRow({ item }: { item: InventoryItemView }) {
  const initial = item.ingredient.name.trim().slice(0, 1) || '?'

  return (
    <li className="inventory-row">
      <div className="inventory-row__identity">
        <span className="inventory-avatar" aria-hidden="true">
          {initial}
        </span>
        <div className="inventory-row__name-block">
          <strong className="inventory-row__name">{item.ingredient.name}</strong>
          <span className="inventory-row__sub">
            {INGREDIENT_CATEGORY_LABELS[item.ingredient.category]} ·{' '}
            {LOCATION_LABELS[item.location]}
          </span>
          {item.note ? (
            <span className="inventory-row__note">{item.note}</span>
          ) : null}
        </div>
      </div>

      <div className="inventory-row__quantity">
        <span className="field-label">数量</span>
        <strong>{formatQuantity(item.quantity, item.unit)}</strong>
      </div>

      <div className="inventory-row__expiry">
        <span className="field-label">保质期</span>
        <span className="inventory-row__expiry-line">
          {item.expiryStatus === 'expired' || item.expiryStatus === 'soon' ? (
            <Badge
              tone={item.expiryStatus === 'expired' ? 'danger' : 'warning'}
            >
              {EXPIRY_LABELS[item.expiryStatus]}
            </Badge>
          ) : null}
          <span>
            {item.expiresOn
              ? `到期 ${formatDate(item.expiresOn)}`
              : '不跟踪保质期'}
          </span>
        </span>
        <span className="inventory-row__hint">
          {item.expiresOn
            ? formatDaysUntilExpiry(item.daysUntilExpiry)
            : '未填写到期日'}
        </span>
      </div>

      <div className="inventory-row__added">
        <span className="field-label">加入日期</span>
        <span>{item.addedOn ? formatDate(item.addedOn) : '—'}</span>
      </div>
    </li>
  )
}

function InventorySkeleton() {
  return (
    <LoadingRegion label="正在加载冰箱库存">
      <div className="stat-grid stat-grid--four">
        {Array.from({ length: 4 }, (_, index) => (
          <div className="stat stat--skeleton" key={index}>
            <Skeleton width="42%" height={10} />
            <Skeleton width="58%" height={28} />
          </div>
        ))}
      </div>
      <div className="inventory-list inventory-list--skeleton">
        {Array.from({ length: 6 }, (_, index) => (
          <div className="inventory-row" key={index}>
            <div className="inventory-row__identity">
              <Skeleton width={44} height={44} radius={999} />
              <div className="inventory-row__name-block">
                <Skeleton width={120} height={16} />
                <Skeleton width={90} height={12} />
              </div>
            </div>
            <Skeleton width={90} height={20} />
            <Skeleton width={150} height={16} />
            <Skeleton width={80} height={16} />
          </div>
        ))}
      </div>
    </LoadingRegion>
  )
}

export function InventoryPage() {
  useDocumentTitle('冰箱库存')
  const { data, error, status, isLoading, isRefreshing, reload } = useAsyncData(
    (signal) => getInventory(signal),
    [],
  )

  const items = data?.items ?? []
  const expiredCount = items.filter(
    (item) => item.expiryStatus === 'expired',
  ).length
  const soonCount = items.filter((item) => item.expiryStatus === 'soon').length

  return (
    <div className="page">
      <PageHeader
        eyebrow={
          <>
            <BoxIcon size={16} />
            <span>在库清单</span>
          </>
        }
        title="冰箱库存"
        description="按服务端顺序展示：过期 → 临期 → 正常 → 无到期日，同组按加入日期倒序。前端不重排。"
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

      {!data && status === 'loading' ? <InventorySkeleton /> : null}

      {!data && error ? (
        <ErrorState title="冰箱清单没取到" error={error} onRetry={reload} />
      ) : null}

      {data ? (
        <>
          {isRefreshing ? <Notice title="正在刷新库存…" /> : null}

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

          <div className="stat-grid stat-grid--four">
            <Stat
              label="在库总条数"
              value={formatNumber(data.totalInStock)}
              hint="totalInStock（未过滤）"
            />
            <Stat
              label="当前展示"
              value={formatNumber(data.filteredCount)}
              hint="filteredCount"
            />
            <Stat label="临期" value={`${soonCount} 条`} hint="到期日 ≤ 3 天" />
            <Stat label="已过期" value={`${expiredCount} 条`} hint="需要优先处理" />
          </div>

          {items.length === 0 ? (
            data.totalInStock === 0 ? (
              <EmptyState
                icon={<BoxIcon size={28} />}
                title="冰箱还是空的"
                description="还没有在库食材；先看看推荐页，或回今日菜单。"
                primaryAction={
                  <Link className="button button--primary" to="/recommend">
                    去推荐页
                  </Link>
                }
              />
            ) : (
              <EmptyState
                icon={<LeafIcon size={28} />}
                title="当前没有可展示的在库条目"
                description={`服务端报告在库 ${formatNumber(
                  data.totalInStock,
                )} 条，但列表返回为空。可以刷新重试。`}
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
            <section aria-labelledby="inventory-list-title">
              <div className="section-heading">
                <h2 id="inventory-list-title">在库清单</h2>
                <span>{items.length} 条记录</span>
              </div>
              <ul className="inventory-list">
                {items.map((item, index) => (
                  <InventoryRow item={item} key={`${item.id}-${index}`} />
                ))}
              </ul>
            </section>
          )}

          <p className="page-footnote">
            数量、临期状态与排序均由服务端给出；Mock 数据只用于验证结构与交互。
          </p>
        </>
      ) : null}
    </div>
  )
}
