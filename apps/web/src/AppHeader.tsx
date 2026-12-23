import { BrandMark } from './icons'
import { Settings } from './Settings'
import { navigateTo, routeLocation } from './routing'
import type { MouseEvent } from 'react'

export type NavKey = 'games' | 'insights' | 'train' | 'openings'

/** The bar at the top of every page: brand, where you can go, and the settings. */
export function AppHeader({ active }: { active?: NavKey }) {
  const route = routeLocation()
  const knownRoutes = ['/insights', '/train', '/openings', '/review/']
  const playerRoute =
    !knownRoutes.some((known) => route.pathname === known || route.pathname.startsWith(known)) &&
    /^\/[^/]+$/.test(route.pathname) &&
    (new URLSearchParams(route.search).get('platform') === 'c' ||
      new URLSearchParams(route.search).get('platform') === 'l')
  const gamesHref = playerRoute ? `${route.pathname}${route.search}` : '/'
  const navigate = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigateTo(event.currentTarget.getAttribute('href') ?? '/')
  }
  return (
    <header className="appbar">
      <a href={gamesHref} className="brand" onClick={navigate}>
        <BrandMark />
        <span className="brand-name">chessreview</span>
      </a>
      <nav className="mainnav" aria-label="Main">
        <a href={gamesHref} aria-current={active === 'games' ? 'page' : undefined} onClick={navigate}>
          Games
        </a>
        <a href="/insights" aria-current={active === 'insights' ? 'page' : undefined} onClick={navigate}>
          Insights
        </a>
        <a href="/train" aria-current={active === 'train' ? 'page' : undefined} onClick={navigate}>
          Train
        </a>
        <a href="/openings" aria-current={active === 'openings' ? 'page' : undefined} onClick={navigate}>
          Openings
        </a>
      </nav>
      <div className="appbar-end">
        <Settings />
      </div>
    </header>
  )
}
