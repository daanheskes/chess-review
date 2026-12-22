import type { PresetName, PuzzlePerspective } from '@chessreview/core'
import { Suspense, lazy, useEffect, useState } from 'react'
import { Home } from './Home'
import { applyUpdate, useUpdateReady } from './offline'
import { ReviewPage } from './Review'
import type { ReviewPlatform } from './services/shared-game'

export interface ReviewShare {
  platform: ReviewPlatform
  depth: PresetName
  game: string
  month?: string
}

const isReviewPlatform = (value: string | null): value is ReviewPlatform =>
  value === 'chesscom' || value === 'lichess'
const isPresetName = (value: string | null): value is PresetName =>
  value === 'quick' || value === 'standard' || value === 'deep'

// Insights is a page of its own, loaded only when opened.
const InsightsPage = lazy(() => import('./Insights').then((m) => ({ default: m.InsightsPage })))
const TrainPage = lazy(() => import('./Train').then((m) => ({ default: m.TrainPage })))
const LearnPage = lazy(() => import('./Learn').then((m) => ({ default: m.LearnPage })))

// Routes use normal URLs so navigation and reloads stay shareable:
//   /                       game list
//   /review/<id>?u=<name>&ply=<ply>  one review (u = whose games you were browsing)
//   Shared game links add platform, depth and game; chess.com links also need month.
//   /insights               statistics across every stored review
//   /train[?tab=mistakes&tactic=<kind>&p=<side>&u=<name>]  puzzles or recent mistake positions
//   /openings[/<opening>[/<line>]]  study and practice opening lines
function parse(pathname: string, search: string) {
  const m = pathname.match(/^\/review\/([a-f0-9]+)$/)
  if (!m?.[1]) return null
  const q = new URLSearchParams(search)
  const platform = q.get('platform')
  const depth = q.get('depth')
  const game = q.get('game')
  const month = q.get('month')
  const rawPly = q.get('ply')
  const parsedPly = rawPly && /^\d+$/.test(rawPly) ? Number(rawPly) : 0
  const initialPly = Number.isSafeInteger(parsedPly) ? parsedPly : 0
  const share: ReviewShare | null =
    isReviewPlatform(platform) &&
    isPresetName(depth) &&
    !!game &&
    (platform !== 'chesscom' || (!!month && !!q.get('u')))
      ? {
          platform,
          depth,
          game,
          ...(month ? { month } : {}),
        }
      : null
  return { id: m[1], me: q.get('u'), share, initialPly }
}

/** What a `/train?tactic=<kind>&p=<side>&u=<name>` link asks for: one tactic (null for all puzzles), which side of it, and whose. */
function trainFocus(search: string): {
  tab: 'puzzles' | 'mistakes'
  tactic: string | null
  perspective: PuzzlePerspective | null
  player: string | null
} {
  const q = new URLSearchParams(search)
  const side = q.get('p')
  return {
    tab: q.get('tab') === 'mistakes' ? 'mistakes' : 'puzzles',
    tactic: q.get('tactic') || null,
    perspective: q.get('tactic') && (side === 'allowed' || side === 'missed') ? side : null,
    player: q.get('u') || null,
  }
}

export function App({ lichessLoginError = null }: { lichessLoginError?: string | null }) {
  const [historyVersion, setHistoryVersion] = useState(0)
  useEffect(() => {
    const onPop = () => {
      setHistoryVersion((version) => version + 1)
    }
    const onClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return
      const anchor = event.target instanceof Element ? event.target.closest('a') : null
      if (!anchor || anchor.target || anchor.hasAttribute('download')) return
      const href = anchor.getAttribute('href')
      if (!href || href.startsWith('http://') || href.startsWith('https://') || href.startsWith('//'))
        return
      const url = new URL(href, location.href)
      if (url.origin !== location.origin || url.hash) return
      event.preventDefault()
      if (`${url.pathname}${url.search}` !== `${location.pathname}${location.search}`) {
        history.pushState(null, '', `${url.pathname}${url.search}`)
        dispatchEvent(new PopStateEvent('popstate'))
      }
    }
    addEventListener('popstate', onPop)
    addEventListener('click', onClick)
    return () => {
      removeEventListener('popstate', onPop)
      removeEventListener('click', onClick)
    }
  }, [])

  const updateReady = useUpdateReady()
  if (location.hash.startsWith('#/')) {
    const legacy = location.hash.slice(1)
    const target =
      legacy === '/'
        ? location.pathname !== '/' && /^\/[^/]+$/.test(location.pathname)
          ? `${location.pathname}${location.search}`
          : '/'
        : legacy
    history.replaceState(null, '', target)
  }
  const pathname = location.pathname
  const route = parse(pathname, location.search)
  return (
    <>
      {lichessLoginError && (
        <p className="error" role="alert">
          {lichessLoginError}
        </p>
      )}
      {updateReady && (
        <p className="update" role="status">
          A new version of chessreview is ready.{' '}
          <button className="ghost" onClick={applyUpdate}>
            Reload
          </button>
        </p>
      )}
      {pathname === '/insights' ? (
        <Suspense fallback={null}>
          <InsightsPage />
        </Suspense>
      ) : pathname === '/train' ? (
        <Suspense fallback={null}>
          <TrainPage {...trainFocus(location.search)} />
        </Suspense>
      ) : pathname === '/openings' || pathname.startsWith('/openings/') ? (
        <Suspense fallback={null}>
          <LearnPage
            route={pathname}
            navigate={(next) => {
              history.pushState(null, '', next)
              dispatchEvent(new PopStateEvent('popstate'))
            }}
          />
        </Suspense>
      ) : route ? (
        <ReviewPage id={route.id} me={route.me} share={route.share} initialPly={route.initialPly} />
      ) : (
        <Home key={historyVersion} />
      )}
    </>
  )
}

export function reviewHash(id: string, me: string | null, share: ReviewShare | null = null, initialPly = 0) {
  const q = new URLSearchParams()
  if (me) q.set('u', me)
  if (share) {
    q.set('platform', share.platform)
    q.set('depth', share.depth)
    q.set('game', share.game)
    if (share.month) q.set('month', share.month)
  }
  if (Number.isSafeInteger(initialPly) && initialPly > 0) q.set('ply', String(initialPly))
  return `/review/${id}${q.size ? `?${q}` : ''}`
}

export function openReview(id: string, me: string | null, share: ReviewShare | null = null, initialPly = 0) {
  history.pushState(null, '', reviewHash(id, me, share, initialPly))
  dispatchEvent(new PopStateEvent('popstate'))
}
