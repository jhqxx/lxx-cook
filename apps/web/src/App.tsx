import { useEffect } from 'react'
import {
  BrowserRouter,
  Link,
  NavLink,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom'
import type { ComponentType } from 'react'
import { ErrorBoundary } from './components/ErrorBoundary'
import {
  BookIcon,
  BoxIcon,
  CalendarIcon,
  SparklesIcon,
} from './components/Icons'
import { HomePage } from './pages/HomePage'
import { InventoryPage } from './pages/InventoryPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { RecipeDetailPage } from './pages/RecipeDetailPage'
import { RecipesPage } from './pages/RecipesPage'
import { RecommendationsPage } from './pages/RecommendationsPage'

interface NavItem {
  to: string
  label: string
  icon: ComponentType<{ size?: number }>
  end?: boolean
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '今日菜单', icon: CalendarIcon, end: true },
  { to: '/inventory', label: '库存', icon: BoxIcon },
  { to: '/recommend', label: '推荐', icon: SparklesIcon },
  { to: '/recipes', label: '菜谱', icon: BookIcon },
]

function RouteEffects() {
  const location = useLocation()

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    const frame = window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>('#main h1')
        ?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [location.pathname])

  return null
}

function AppLayout() {
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        跳到主要内容
      </a>

      <header className="site-header">
        <div className="site-header__inner">
          <Link className="brand" to="/" aria-label="李笑笑厨房首页">
            <span className="brand__mark" aria-hidden="true">
              笑
            </span>
            <span className="brand__text">
              <span className="brand__name">李笑笑厨房</span>
              <span className="brand__tagline">家里今天吃什么</span>
            </span>
          </Link>

          <nav className="site-nav" aria-label="主导航">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                className={({ isActive }) =>
                  `site-nav__link ${isActive ? 'is-active' : ''}`.trim()
                }
                end={end}
                key={to}
                to={to}
              >
                <Icon size={19} />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <main className="site-main" id="main">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/recommend" element={<RecommendationsPage />} />
          <Route path="/recipes" element={<RecipesPage />} />
          <Route path="/recipes/:id" element={<RecipeDetailPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>

      <footer className="site-footer">
        <div className="site-footer__inner">
          <p>
            v0.1 · <span>数据来自 Mock</span> · 字段以 contracts/openapi.yaml
            为准
          </p>
          <p className="site-footer__meta">李笑笑厨房 · 内部预览</p>
        </div>
      </footer>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <RouteEffects />
        <AppLayout />
      </ErrorBoundary>
    </BrowserRouter>
  )
}
