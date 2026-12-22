import { BrandMark } from './icons'
import { Settings } from './Settings'

export type NavKey = 'games' | 'insights' | 'train' | 'openings'

/** The bar at the top of every page: brand, where you can go, and the settings. */
export function AppHeader({ active }: { active?: NavKey }) {
  const knownRoutes = ['/insights', '/train', '/openings', '/review/']
  const playerRoute =
    !knownRoutes.some((route) => location.pathname === route || location.pathname.startsWith(route)) &&
    /^\/[^/]+$/.test(location.pathname) &&
    (new URLSearchParams(location.search).get('platform') === 'c' ||
      new URLSearchParams(location.search).get('platform') === 'l')
  const gamesHref = playerRoute ? `${location.pathname}${location.search}` : '/'
  return (
    <header className="appbar">
      <a href={gamesHref} className="brand">
        <BrandMark />
        <span className="brand-name">chessreview</span>
      </a>
      <nav className="mainnav" aria-label="Main">
        <a href={gamesHref} aria-current={active === 'games' ? 'page' : undefined}>
          Games
        </a>
        <a href="/insights" aria-current={active === 'insights' ? 'page' : undefined}>
          Insights
        </a>
        <a href="/train" aria-current={active === 'train' ? 'page' : undefined}>
          Train
        </a>
        <a href="/openings" aria-current={active === 'openings' ? 'page' : undefined}>
          Openings
        </a>
      </nav>
      <div className="appbar-end">
        <Settings />
      </div>
    </header>
  )
}
