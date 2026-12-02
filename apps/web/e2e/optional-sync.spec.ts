import {
  ANALYSIS_VERSION,
  buildReview,
  emptyBook,
  exportJson,
  parseGame,
  reviewKey,
  settingsFor,
} from '@chessreview/core'
import { expect, test } from '@playwright/test'

test('public sync starts automatically, respects CSP and keeps reviews available when the server is offline', async ({
  page,
}) => {
  const pgn =
    '[Site "https://lichess.org/syncgame"]\n[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n\n1. e4 e5 1-0'
  const game = parseGame(pgn)
  const settings = settingsFor('standard', 'stockfish-19-lite-single')
  const review = buildReview(
    game,
    game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] })),
    emptyBook,
    settings,
  )
  const id = await reviewKey(pgn, settings)
  const value: unknown = JSON.parse(exportJson(id, pgn, review))
  let requests = 0
  const messages: string[] = []
  page.on('console', (message) => messages.push(message.text()))
  await page.addInitScript(() => {
    localStorage.setItem('chessreview.user', 'Alice')
    localStorage.setItem('chessreview.source', 'lichess')
    localStorage.setItem('chessreview.public-sync', '0')
  })
  await page.route('https://lichess.org/api/games/user/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: JSON.stringify({
        id: 'syncgame',
        variant: 'standard',
        speed: 'rapid',
        status: 'mate',
        createdAt: 1,
        lastMoveAt: 1,
        winner: 'white',
        players: { white: { user: { name: 'Alice' } }, black: { user: { name: 'Bob' } } },
        pgn,
      }),
    })
  })
  await page.route('http://127.0.0.1:8765/**', async (route) => {
    requests++
    await route.fulfill({
      json:
        new URL(route.request().url()).pathname === '/v1/review-index'
          ? { items: [{ pgn, schemaVersion: review.schemaVersion }] }
          : { items: [{ kind: 'review', key: id, value }], next: null },
      headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4173' },
    })
  })
  await page.goto('/#/')
  await expect(page.locator('.gamerow')).toHaveCount(1)
  await expect(page.locator('.gamerow.reviewed')).toHaveCount(1)
  expect(requests).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByText('Sync public reviews and puzzles')).toHaveCount(0)

  await page.unroute('http://127.0.0.1:8765/**')
  await page.route('http://127.0.0.1:8765/**', (route) => route.abort('failed'))
  await page.reload()
  await expect.poll(() => messages.some((message) => message.includes('Sync unavailable'))).toBe(true)
  await expect(page.locator('.gamerow.reviewed')).toHaveCount(1)

  await page.unroute('http://127.0.0.1:8765/**')
  const previousRequests = requests
  await page.route('http://127.0.0.1:8765/**', (route) => {
    requests++
    return route.fulfill({
      json:
        new URL(route.request().url()).pathname === '/v1/review-index'
          ? { items: [{ pgn, schemaVersion: review.schemaVersion }] }
          : { items: [{ kind: 'review', key: id, value }], next: null },
      headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4173' },
    })
  })
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => requests).toBeGreaterThan(previousRequests)
})

test('the deployed site can reach its named sync origin under the production CSP', async ({ page }) => {
  let requests = 0
  await page.addInitScript(() => {
    localStorage.setItem('chessreview.user', 'Alice')
    localStorage.setItem('chessreview.source', 'lichess')
  })
  await page.route('https://chess-review.xyz/**', async (route) => {
    const url = new URL(route.request().url())
    const local = new URL(`${url.pathname}${url.search}`, 'http://127.0.0.1:4173')
    await route.fulfill({ response: await route.fetch({ url: local.href }) })
  })
  await page.route('https://lichess.org/api/games/user/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
  )
  await page.route('https://sync.chess-review.xyz/**', async (route) => {
    requests++
    await route.fulfill({
      json:
        new URL(route.request().url()).pathname === '/v1/review-index'
          ? { items: [] }
          : { items: [], next: null },
      headers: { 'Access-Control-Allow-Origin': 'https://chess-review.xyz' },
    })
  })
  await page.goto('https://chess-review.xyz/#/')
  await expect.poll(() => requests).toBeGreaterThan(0)
})

test('shows the deepest review and offers upgrades for a shallower one', async ({ page }) => {
  const pgn =
    '[Site "https://lichess.org/depthgame"]\n[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n\n1. e4 e5 1-0'
  const game = parseGame(pgn)
  const records = await Promise.all(
    (['quick', 'deep'] as const).map(async (preset) => {
      const settings = settingsFor(preset, 'stockfish-19-lite-single')
      const review = buildReview(
        game,
        game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] })),
        emptyBook,
        settings,
      )
      const id = await reviewKey(pgn, settings)
      return { kind: 'review', key: id, value: JSON.parse(exportJson(id, pgn, review)) as unknown }
    }),
  )
  let deepAvailable = false
  await page.addInitScript(() => {
    localStorage.setItem('chessreview.user', 'Alice')
    localStorage.setItem('chessreview.source', 'lichess')
    localStorage.setItem('chessreview.prefs', JSON.stringify({ preset: 'standard' }))
  })
  await page.route('https://lichess.org/api/games/user/**', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body: JSON.stringify({
        id: 'depthgame',
        variant: 'standard',
        speed: 'rapid',
        status: 'mate',
        createdAt: 1,
        lastMoveAt: 1,
        winner: 'white',
        players: { white: { user: { name: 'Alice' } }, black: { user: { name: 'Bob' } } },
        pgn,
      }),
    }),
  )
  await page.route('http://127.0.0.1:8765/**', (route) =>
    route.fulfill({
      json:
        new URL(route.request().url()).pathname === '/v1/review-index'
          ? { items: [{ pgn, schemaVersion: ANALYSIS_VERSION }] }
          : { items: deepAvailable ? records : [records[0]], next: null },
      headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4173' },
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('.gamerow.reviewed')).toHaveCount(1)
  await page.locator('.gamerow').click()
  await expect(page.getByText('Review done on Quick depth.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Standard', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Deep', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Standard', exact: true }).click()
  const standardId = await reviewKey(pgn, settingsFor('standard', 'stockfish-19-lite-single'))
  await expect(page).toHaveURL(new RegExp(standardId))
  await expect(page.getByRole('heading', { name: 'Alice vs Bob' })).toBeVisible({ timeout: 60_000 })

  deepAvailable = true
  await page.goto('/#/')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect
    .poll(async () =>
      page.evaluate(async (id) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('chessreview')
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error ?? new Error('Could not open review storage.'))
        })

        return new Promise<{
          storageVersion: number | undefined
          hasFens: boolean
          moveHasSan: boolean
        } | null>((resolve, reject) => {
          const request = db.transaction('reviews').objectStore('reviews').get(id)
          request.onsuccess = () => {
            const row = request.result as
              | {
                  storageVersion?: unknown
                  review?: { fens?: unknown; moves?: unknown[] }
                }
              | undefined
            const storedReview = row?.review
            if (!row || !storedReview) {
              resolve(null)
              return
            }
            const firstMove = storedReview.moves?.[0]
            resolve({
              storageVersion: typeof row.storageVersion === 'number' ? row.storageVersion : undefined,
              hasFens: 'fens' in storedReview,
              moveHasSan: firstMove !== null && typeof firstMove === 'object' && 'san' in firstMove,
            })
          }
          request.onerror = () => reject(request.error ?? new Error('Could not read review storage.'))
        })
      }, records[1]!.key),
    )
    .toEqual({ storageVersion: 3, hasFens: false, moveHasSan: false })
  await page.locator('.gamerow').click()
  await expect(page).toHaveURL(new RegExp(records[1]!.key))
  await expect(page.getByText('Review done on Quick depth.')).toHaveCount(0)
  await page.goto('/#/insights')
  await expect(page.getByRole('button', { name: 'Player: Alice on Lichess, 1 game' })).toBeVisible()
})

test('compacts existing full reviews in IndexedDB on startup', async ({ page }) => {
  const pgn =
    '[Site "https://lichess.org/localgame"]\n[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n\n1. e4 e5 1-0'
  const game = parseGame(pgn)
  const settings = settingsFor('standard', 'stockfish-19-lite-single')
  const review = buildReview(
    game,
    game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] })),
    emptyBook,
    settings,
  )
  const id = await reviewKey(pgn, settings)
  await page.addInitScript(() => {
    localStorage.setItem('chessreview.user', 'Alice')
    localStorage.setItem('chessreview.source', 'lichess')
    localStorage.setItem('chessreview.public-sync', '0')
  })
  await page.route('https://lichess.org/api/games/user/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: JSON.stringify({
        id: 'localgame',
        variant: 'standard',
        speed: 'rapid',
        status: 'mate',
        createdAt: 1,
        lastMoveAt: 1,
        winner: 'white',
        players: { white: { user: { name: 'Alice' } }, black: { user: { name: 'Bob' } } },
        pgn,
      }),
    }),
  )
  await page.goto('/#/')
  await expect(page.locator('.gamerow')).toHaveCount(1)
  await page.evaluate(
    async (row) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('chessreview', 2)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error('Could not open review storage.'))
      })
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('reviews', 'readwrite')
        tx.objectStore('reviews').put(row)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error ?? new Error('Could not seed review storage.'))
      })
      db.close()
    },
    {
      id,
      pgn,
      review,
      summary: { accuracy: review.accuracy, spark: review.winSeries },
      createdAt: 1,
    },
  )
  await page.reload()
  await expect(page.locator('.gamerow.reviewed')).toHaveCount(1)
  await expect
    .poll(() =>
      page.evaluate(
        (reviewId) =>
          new Promise((resolve, reject) => {
            const request = indexedDB.open('chessreview')
            request.onerror = () => reject(request.error ?? new Error('Could not open review storage.'))
            request.onsuccess = () => {
              const db = request.result
              const read = db.transaction('reviews').objectStore('reviews').get(reviewId)
              read.onsuccess = () => {
                const row = read.result as
                  { storageVersion?: number; review?: Record<string, unknown> } | undefined
                resolve(
                  row
                    ? {
                        storageVersion: row.storageVersion,
                        hasFens: !!row.review && 'fens' in row.review,
                      }
                    : null,
                )
              }
              read.onerror = () => reject(read.error ?? new Error('Could not read review storage.'))
            }
          }),
        id,
      ),
    )
    .toEqual({ storageVersion: 3, hasFens: false })
})

test('marks server reviews before download and excludes corrupt games from the queue', async ({ page }) => {
  const pgn =
    '[Site "https://lichess.org/syncgame"]\n[White "Alice"]\n[Black "Bob"]\n[Result "1-0"]\n\n1. e4 e5 1-0'
  const game = parseGame(pgn)
  const settings = settingsFor('standard', 'stockfish-19-lite-single')
  const review = buildReview(
    game,
    game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] })),
    emptyBook,
    settings,
  )
  const id = await reviewKey(pgn, settings)
  const value: unknown = JSON.parse(exportJson(id, pgn, review))
  const newPgn = pgn.replace('syncgame', 'newgame').replace('1. e4 e5', '1. d4 d5')
  const corruptPgn = pgn.replace('syncgame', 'corruptgame').replace('1. e4 e5', '')
  let releaseDownload: () => void = () => {}
  const download = new Promise<void>((resolve) => {
    releaseDownload = resolve
  })
  await page.addInitScript(() => {
    localStorage.setItem('chessreview.user', 'Alice')
    localStorage.setItem('chessreview.source', 'lichess')
  })
  await page.route('https://lichess.org/api/games/user/**', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body: [pgn, newPgn, corruptPgn]
        .map((gamePgn, i) =>
          JSON.stringify({
            id: `game${i}`,
            variant: 'standard',
            speed: 'rapid',
            status: 'mate',
            createdAt: 1,
            lastMoveAt: 1,
            winner: 'white',
            players: { white: { user: { name: 'Alice' } }, black: { user: { name: 'Bob' } } },
            pgn: gamePgn,
          }),
        )
        .join('\n'),
    }),
  )
  await page.route('http://127.0.0.1:8765/**', async (route) => {
    const index = new URL(route.request().url()).pathname === '/v1/review-index'
    if (!index) await download
    await route.fulfill({
      json: index
        ? { items: [{ pgn, schemaVersion: review.schemaVersion }] }
        : { items: [{ kind: 'review', key: id, value }], next: null },
      headers: { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4173' },
    })
  })
  await page.goto('/#/')
  await expect(page.locator('.gamerow.reviewed')).toHaveCount(1)
  await expect(page.getByText('Fetching…', { exact: true })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('Fetching reviews from server')
  await expect(page.getByText('Corrupt', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Review all 1 new game' })).toBeEnabled()
  releaseDownload()
  await expect(page.locator('.gamerow.reviewed')).toContainText('Open')
})
