import { buildReview, emptyBook, parseGame, settingsFor } from '@chessreview/core'
import { expect, test } from '@playwright/test'

test('searched names can be selected and forgotten without exposing opponents', async ({ page }) => {
  const pgn = '[White "Alice"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 1-0'
  await page.route('https://api.chess.com/pub/player/*/games/archives', (route) =>
    route.fulfill({
      json: { archives: ['https://api.chess.com/pub/player/alice/games/2026/12'] },
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  )
  await page.route('https://api.chess.com/pub/player/*/games/2026/12', (route) =>
    route.fulfill({
      json: {
        games: [
          {
            url: 'https://www.chess.com/game/live/1',
            pgn,
            rules: 'chess',
            time_class: 'rapid',
            end_time: 1,
            white: { username: 'Alice', result: 'win' },
            black: { username: 'Opponent', result: 'checkmated' },
          },
        ],
      },
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  )
  await page.route('https://lichess.org/api/games/user/**', (route) =>
    route.fulfill({
      body: JSON.stringify({
        id: 'game',
        variant: 'standard',
        speed: 'rapid',
        status: 'mate',
        createdAt: 1,
        lastMoveAt: 1,
        players: { white: { user: { name: 'Bob' } }, black: { user: { name: 'Opponent' } } },
        pgn,
      }),
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  )
  await page.goto('/#/')
  const username = page.locator('#user')
  await username.fill('Alice')
  await page.getByRole('button', { name: 'Load games' }).click()
  await expect(page.getByText('Alice on chess.com')).toBeVisible()
  await page.getByRole('radio', { name: 'Lichess' }).click()
  await username.fill('Bob')
  await page.getByRole('button', { name: 'Load games' }).click()
  await expect(page.getByText('Bob on Lichess')).toBeVisible()
  await page.getByRole('radio', { name: 'chess.com' }).click()
  await username.fill('alice')
  await page.getByRole('button', { name: 'Load games' }).click()
  await expect(page.getByText('alice on chess.com')).toBeVisible()

  const game = parseGame(pgn)
  const review = buildReview(
    game,
    game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] })),
    emptyBook,
    settingsFor('quick', 'test-engine'),
  )
  await page.evaluate(
    async ({ review, pgn }) => {
      const request = indexedDB.open('chessreview', 2)
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error('Could not open reviews'))
      })
      const tx = db.transaction('reviews', 'readwrite')
      tx.objectStore('reviews').put({
        id: 'aaaaaaaaaaaaaaaa',
        pgn,
        review,
        summary: { accuracy: review.accuracy, spark: review.winSeries },
        createdAt: Date.now(),
      })
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error ?? new Error('Could not store review'))
      })
      db.close()
    },
    { review, pgn },
  )

  for (const route of ['insights', 'train']) {
    await page.goto(`/#/${route}`)
    await page.getByRole('button', { name: 'Player: alice on chess.com, 1 game' }).click()
    const history = page.getByRole('list', { name: 'Search history' })
    await expect(history.locator('li')).toHaveCount(2)
    await expect(history.getByRole('button', { name: 'alice (1 game) chess.com' })).toBeVisible()
    await expect(history.getByRole('button', { name: 'Bob (0 games) Lichess' })).toBeVisible()
    await expect(history).not.toContainText('Opponent')
    await page.getByRole('button', { name: 'Player: alice on chess.com, 1 game' }).click()
  }

  await page.goto('/#/')
  const history = page.getByRole('list', { name: 'Search history' })
  await expect(username).toHaveValue('alice')
  await page.getByRole('button', { name: 'Show all searched names' }).click()
  await expect(history.locator('li')).toHaveCount(2)
  await expect(history).toContainText('C')
  await expect(history).toContainText('L')
  await username.fill('bo')
  await expect(history.locator('li')).toHaveCount(1)
  await page.getByRole('button', { name: 'Show all searched names' }).click()
  await expect(history.locator('li')).toHaveCount(2)
  await username.fill('bo')
  await expect(history.locator('li')).toHaveCount(1)
  await history.getByRole('button', { name: 'Bob Lichess' }).click()
  await expect(username).toHaveValue('Bob')
  await expect(page.getByRole('radio', { name: 'Lichess' })).toBeChecked()
  await username.fill('')
  await history.getByRole('button', { name: 'Forget alice on chess.com' }).click()
  await page.reload()
  await username.fill('')
  await expect(history.locator('li')).toHaveCount(1)
  await expect(history).toContainText('Bob')
  for (const route of ['insights', 'train']) {
    await page.goto(`/#/${route}`)
    await page.getByRole('button', { name: 'Player: Bob on Lichess, 0 games' }).click()
    await expect(page.getByRole('list', { name: 'Search history' }).locator('li')).toHaveCount(1)
  }
})

test('switching players in Insights and Train also changes the home search', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem(
        'chessreview.search-history',
        JSON.stringify([
          { name: 'Alice', source: 'chesscom' },
          { name: 'Bob', source: 'lichess' },
        ]),
      )
      localStorage.setItem('chessreview.user', 'Alice')
      localStorage.setItem('chessreview.source', 'chesscom')
      sessionStorage.setItem('seeded', 'yes')
    }
  })
  await page.route('https://api.chess.com/pub/player/*/games/archives', (route) =>
    route.fulfill({ json: { archives: [] }, headers: { 'Access-Control-Allow-Origin': '*' } }),
  )
  await page.route('https://lichess.org/api/games/user/**', (route) =>
    route.fulfill({ body: '', headers: { 'Access-Control-Allow-Origin': '*' } }),
  )
  await page.goto('/#/insights')
  await page.getByRole('button', { name: 'Player: Alice on chess.com, 0 games' }).click()
  await page
    .getByRole('list', { name: 'Search history' })
    .getByRole('button', { name: 'Bob (0 games) Lichess' })
    .click()
  await expect(page.getByText('No reviewed games for Bob on this device yet.')).toBeVisible()
  await page.goto('/#/')
  await expect(page.locator('#user')).toHaveValue('Bob')
  await expect(page.getByRole('radio', { name: 'Lichess' })).toBeChecked()
  await expect(page.getByText('Bob on Lichess')).toBeVisible()

  await page.goto('/#/train')
  await page.getByRole('button', { name: 'Player: Bob on Lichess, 0 games' }).click()
  await page
    .getByRole('list', { name: 'Search history' })
    .getByRole('button', { name: 'Alice (0 games) chess.com' })
    .click()
  await page.goto('/#/')
  await expect(page.locator('#user')).toHaveValue('Alice')
  await expect(page.getByRole('radio', { name: 'chess.com' })).toBeChecked()
  await expect(page.getByText('Alice on chess.com')).toBeVisible()
  await page.reload()
  await expect(page.locator('#user')).toHaveValue('Alice')
})

test('only searches that load games are saved', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem(
        'chessreview.search-history',
        JSON.stringify([{ name: 'Existing', source: 'chesscom' }]),
      )
      localStorage.setItem('chessreview.user', 'Existing')
      localStorage.setItem('chessreview.source', 'chesscom')
      sessionStorage.setItem('seeded', 'yes')
    }
  })
  await page.route('https://api.chess.com/pub/player/*/games/archives', (route) => {
    const url = route.request().url()
    if (url.includes('/missing/'))
      return route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' } })
    return route.fulfill({ json: { archives: [] }, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  let release: () => void = () => undefined
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('https://lichess.org/api/games/user/**', async (route) => {
    await pending
    await route.fulfill({
      body: JSON.stringify({
        id: 'game',
        variant: 'standard',
        speed: 'rapid',
        status: 'mate',
        createdAt: 1,
        lastMoveAt: 1,
        players: { white: { user: { name: 'Valid' } }, black: { user: { name: 'Opponent' } } },
        pgn: '[White "Valid"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 1-0',
      }),
      headers: { 'Access-Control-Allow-Origin': '*' },
    })
  })
  await page.goto('/#/')
  const username = page.locator('#user')
  const history = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('chessreview.search-history') ?? '[]') as unknown)
  await expect(page.getByText('Existing on chess.com')).toBeVisible()
  await username.fill('missing')
  await page.getByRole('button', { name: 'Load games' }).click()
  await expect(page.getByRole('alert')).toContainText('no player named')
  expect(await history()).toEqual([{ name: 'Existing', source: 'chesscom' }])
  await username.fill('Empty')
  await page.getByRole('button', { name: 'Load games' }).click()
  await expect(page.getByText('Empty on chess.com')).toBeVisible()
  expect(await history()).toEqual([{ name: 'Existing', source: 'chesscom' }])
  expect(await page.evaluate(() => localStorage.getItem('chessreview.user'))).toBe('Existing')
  await page.getByRole('radio', { name: 'Lichess' }).click()
  await username.fill('Valid')
  await page.getByRole('button', { name: 'Load games' }).click()
  await expect(page.getByRole('button', { name: 'Loading…' })).toBeVisible()
  expect(await history()).toEqual([{ name: 'Existing', source: 'chesscom' }])
  release()
  await expect(page.getByText('Valid on Lichess')).toBeVisible()
  expect(await history()).toEqual([
    { name: 'Valid', source: 'lichess' },
    { name: 'Existing', source: 'chesscom' },
  ])
})

test('a search abandoned before games load does not update history', async ({ page }) => {
  let release: () => void = () => undefined
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('https://lichess.org/api/games/user/**', async (route) => {
    await pending
    await route.fulfill({
      body: JSON.stringify({
        id: 'game',
        variant: 'standard',
        speed: 'rapid',
        status: 'mate',
        createdAt: 1,
        lastMoveAt: 1,
        players: { white: { user: { name: 'Pending' } }, black: { user: { name: 'Opponent' } } },
        pgn: '[White "Pending"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 1-0',
      }),
      headers: { 'Access-Control-Allow-Origin': '*' },
    })
  })
  await page.goto('/#/')
  await page.getByRole('radio', { name: 'Lichess' }).click()
  await page.locator('#user').fill('Pending')
  await page.getByRole('button', { name: 'Load games' }).click()
  await expect(page.getByRole('button', { name: 'Loading…' })).toBeVisible()
  await page.getByRole('link', { name: 'Insights' }).click()
  const response = page.waitForResponse('https://lichess.org/api/games/user/**')
  release()
  await response
  await expect(page.getByText('No searched players yet.')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('chessreview.search-history'))).toBeNull()
})

test('player picker shows full long names on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.addInitScript(() => {
    localStorage.setItem(
      'chessreview.search-history',
      JSON.stringify([
        { name: 'WWWWWWWWWWWWWWW', source: 'chesscom' },
        { name: 'abcdefghijklmnop', source: 'lichess' },
      ]),
    )
    localStorage.setItem('chessreview.user', 'WWWWWWWWWWWWWWW')
    localStorage.setItem('chessreview.source', 'chesscom')
  })
  for (const route of ['insights', 'train']) {
    await page.goto(`/#/${route}`)
    await page.getByRole('button', { name: 'Player: WWWWWWWWWWWWWWW on chess.com, 0 games' }).click()
    const history = page.getByRole('list', { name: 'Search history' })
    const exact = history.getByRole('button', { name: 'WWWWWWWWWWWWWWW (0 games) chess.com' })
    const longName = history.getByRole('button', { name: 'abcdefghijklmnop (0 games) Lichess' })
    await expect(exact).toContainText('WWWWWWWWWWWWWWW (0 games)')
    await expect(longName).toContainText('abcdefghijklmnop (0 games)')
    expect(await exact.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await longName.click()
    const selected = page.getByRole('button', { name: 'Player: abcdefghijklmnop on Lichess, 0 games' })
    await expect(selected).toContainText('abcdefghijklmnop (0 games)')
    expect(await selected.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await page.evaluate(() => {
      localStorage.setItem('chessreview.user', 'WWWWWWWWWWWWWWW')
      localStorage.setItem('chessreview.source', 'chesscom')
    })
  }
})

test('the legacy last search is retained but can be forgotten', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('chessreview.user', 'Legacy')
      localStorage.setItem('chessreview.source', 'lichess')
      sessionStorage.setItem('seeded', 'yes')
    }
  })
  await page.route('https://lichess.org/api/games/user/**', (route) =>
    route.fulfill({ body: '', headers: { 'Access-Control-Allow-Origin': '*' } }),
  )
  await page.goto('/#/')
  await page.locator('#user').fill('')
  await page.getByRole('button', { name: 'Forget Legacy on Lichess' }).click()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'See where your games turned.' })).toBeVisible()
  await page.locator('#user').focus()
  await expect(page.getByRole('list', { name: 'Search history' })).toHaveCount(0)
})

test('the same name on both platforms can be forgotten separately', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'chessreview.search-history',
      JSON.stringify([
        { name: 'Alice', source: 'lichess' },
        { name: 'alice', source: 'chesscom' },
      ]),
    )
  })
  await page.goto('/#/')
  await page.getByRole('button', { name: 'Show all searched names' }).click()
  const history = page.getByRole('list', { name: 'Search history' })
  await expect(history.locator('li')).toHaveCount(2)
  await history.getByRole('button', { name: 'Forget Alice on Lichess' }).click()
  await expect(history.locator('li')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Show all searched names' })).toHaveCount(0)
  await history.getByRole('button', { name: 'alice chess.com' }).click()
  await expect(page.locator('#user')).toHaveValue('alice')
  await expect(page.getByRole('radio', { name: 'chess.com' })).toBeChecked()
})
