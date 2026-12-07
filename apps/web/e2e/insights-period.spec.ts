import { buildReview, emptyBook, parseGame, reviewKey, settingsFor } from '@chessreview/core'
import { expect, test } from '@playwright/test'

test('Insights averages the displayed playing levels within the selected dates', async ({ page }) => {
  const dates = [
    '2026.12.07',
    '2026.12.01',
    '2026.11.24',
    '2026.11.08',
    '2026.10.09',
    '2026.09.09',
    '2026.09.08',
    '????.??.??',
  ]
  const ratings = [1620, 1870, 2080, 2350, 2400, 2450, 2500, 2550]
  const records = await Promise.all(
    dates.map(async (date, index) => {
      const pgn = `[Date "${date}"]\n[White "${index % 2 ? 'Opponent' : 'Player'}"]\n[Black "${index % 2 ? 'Player' : 'Opponent'}"]\n[WhiteElo "3000"]\n[BlackElo "3000"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0`
      const game = parseGame(pgn)
      const positions = game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] }))
      const review = buildReview(game, positions, emptyBook, settingsFor('quick', 'test-engine'))
      review.ratingEstimate[index % 2 ? 'black' : 'white'] = ratings[index]!
      review.ratingEstimate[index % 2 ? 'white' : 'black'] = 3000
      return { id: await reviewKey(pgn, review.settings), pgn, review }
    }),
  )

  await page.clock.setFixedTime(new Date(2026, 11, 7, 12))
  await page.goto('/#/')
  await page.evaluate(async (games) => {
    const request = indexedDB.open('chessreview', 2)
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Could not open reviews'))
    })
    const tx = db.transaction('reviews', 'readwrite')
    for (const { id, pgn, review } of games) {
      tx.objectStore('reviews').put({
        id,
        pgn,
        review,
        summary: { accuracy: review.accuracy, spark: review.winSeries },
        createdAt: Date.now(),
      })
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('Could not store reviews'))
    })
    db.close()
    localStorage.setItem('chessreview.user', 'Player')
  }, records)
  await page.goto('/#/insights')
  await page.reload()

  const period = page.getByLabel('Period')
  const elo = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Estimated Elo' }) })
  await expect(page.getByText('8 games reviewed.', { exact: false })).toBeVisible()
  await expect(elo.locator('.insight-elo')).toHaveText('2225')
  for (const [days, count, average] of [
    ['7', 2, 1725],
    ['14', 3, 1850],
    ['30', 4, 1975],
    ['60', 5, 2060],
    ['90', 6, 2125],
  ] as const) {
    await period.selectOption(days)
    await expect(page.getByText(`${count} games reviewed.`, { exact: false })).toBeVisible()
    await expect(elo.locator('.insight-elo')).toHaveText(String(average))
    await expect(page.locator('.tile').filter({ hasText: 'Record' })).toContainText(`${Math.ceil(count / 2)}`)
  }

  await period.selectOption('custom')
  await page.getByLabel('From').fill('2026-12-07')
  await page.getByLabel('To', { exact: true }).fill('2026-12-07')
  await expect(page.getByText('1 game reviewed.', { exact: false })).toBeVisible()
  await expect(elo.locator('.insight-elo')).toHaveText('1600')
  await expect(page.locator('.tile').filter({ hasText: 'Record' })).toContainText('1')
  await page.getByLabel('To', { exact: true }).fill('2026-12-06')
  await expect(page.getByRole('alert')).toHaveText('The start date must be on or before the end date.')
  await page.getByLabel('From').fill('2026-01-01')
  await page.getByLabel('To', { exact: true }).fill('2026-01-02')
  await expect(page.getByText('No reviewed games in this period.')).toBeVisible()
  await period.selectOption('all')
  await expect(page.getByText('8 games reviewed.', { exact: false })).toBeVisible()
  await page.goto(`/#/review/${records[0]!.id}?u=Player`)
  await expect(page.getByRole('region', { name: 'Player moves' }).locator('.intro-est')).toHaveText('1600')
})
