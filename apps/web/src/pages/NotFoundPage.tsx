import { Link } from 'react-router-dom'
import { LeafIcon } from '../components/Icons'
import { PageHeader } from '../components/PageHeader'
import { EmptyState } from '../components/StatePanel'
import { useDocumentTitle } from '../hooks/useDocumentTitle'

export function NotFoundPage() {
  useDocumentTitle('页面不存在')

  return (
    <div className="page">
      <PageHeader
        title="这个页面不存在"
        description="链接可能写错了，或者页面已经被移除。"
      />
      <EmptyState
        icon={<LeafIcon size={28} />}
        title="换个入口试试"
        description="可以回今日菜单，或者去冰箱看看现在有什么。"
        primaryAction={
          <Link className="button button--primary" to="/">
            回今日菜单
          </Link>
        }
        secondaryAction={
          <Link className="button button--ghost" to="/inventory">
            回冰箱
          </Link>
        }
      />
    </div>
  )
}
