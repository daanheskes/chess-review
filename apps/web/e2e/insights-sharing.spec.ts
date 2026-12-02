import { buildReview, emptyBook, parseGame, settingsFor } from '@chessreview/core'
import { expect, test } from '@playwright/test'

test('Brilliant links from Insights retain share data and the selected move', async ({ page, browser }) => {
  const pgn =
    '[Site "Chess.com"]\n[Date "2026.11.30"]\n[EndDate "2026.12.01"]\n[Link "https://www.chess.com/game/live/188450695232"]\n[White "Player"]\n[Black "Opponent"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0'
  const game = parseGame(pgn)
  const records = game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] }))
  const review = buildReview(game, records, emptyBook, settingsFor('quick', 'test-engine'))
  review.moves[0]!.label = 'Brilliant'
  review.moves[2]!.label = 'Brilliant'
  const singleReview = structuredClone(review)
  singleReview.moves[2]!.label = 'Good'

  await page.goto('/#/')
  await page.evaluate(
    async ({ review, singleReview, pgn }) => {
      const request = indexedDB.open('chessreview', 2)
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error('Could not open reviews'))
      })
      const tx = db.transaction('reviews', 'readwrite')
      for (const [id, value] of [
        ['aaaaaaaaaaaaaaaa', review],
        ['bbbbbbbbbbbbbbbb', singleReview],
      ] as const) {
        tx.objectStore('reviews').put({
          id,
          pgn,
          review: value,
          summary: { accuracy: value.accuracy, spark: value.winSeries },
          createdAt: Date.now(),
        })
      }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error ?? new Error('Could not store reviews'))
      })
      db.close()
      localStorage.setItem('chessreview.user', 'Player')
    },
    { review, singleReview, pgn },
  )
  await page.goto('/#/insights')
  await page.reload()

  const single = page.getByRole('link', { name: /Open review at Brilliant move/ })
  const expected = 'u=Player&platform=chesscom&depth=quick&game=188450695232&month=2026%2F12'
  await expect(single).toHaveAttribute('href', `#/review/bbbbbbbbbbbbbbbb?${expected}&ply=1`)
  await page.getByRole('button', { name: /Show Brilliant moves/ }).click()
  const move = page.getByRole('link', { name: /2\. Nf3/ })
  await expect(move).toHaveAttribute('href', `#/review/aaaaaaaaaaaaaaaa?${expected}&ply=3`)
  await move.click()
  await expect(page.getByRole('button', { name: 'Copy share link' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`ply=3$`))

  const other = await browser.newContext()
  try {
    const freshPage = await other.newPage()
    await freshPage.route('https://api.chess.com/pub/player/player/games/2026/12', async (route) => {
      await route.fulfill({
        json: {
          games: [
            {
              url: 'https://www.chess.com/game/live/188450695232',
              pgn,
              rules: 'chess',
              time_class: 'rapid',
              end_time: 1,
              white: { username: 'Player', result: 'win' },
              black: { username: 'Opponent', result: 'checkmated' },
            },
          ],
        },
      })
    })
    const archive = freshPage.waitForResponse('https://api.chess.com/pub/player/player/games/2026/12')
    await freshPage.goto(page.url())
    expect((await archive).status()).toBe(200)
    await expect(freshPage.getByRole('alert')).toHaveCount(0)
    await expect(freshPage).toHaveURL(/ply=3$/)
  } finally {
    await other.close()
  }
})
