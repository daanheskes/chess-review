import { buildReview, emptyBook, parseGame, settingsFor } from '@chessreview/core'
import { expect, test } from '@playwright/test'

test('copies the original PGN from the move list', async ({ page }) => {
  const pgn = '[Event "Clipboard test"]\n[White "Player"]\n[Black "Opponent"]\n\n1. e4 e5 2. Nf3 *'
  const game = parseGame(pgn)
  const records = game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] }))
  const review = buildReview(game, records, emptyBook, settingsFor('quick', 'test-engine'))

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset.copiedPgn = text
        },
      },
    })
  })
  await page.goto('/#/')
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

  await page.goto('/#/review/aaaaaaaaaaaaaaaa')
  await page.getByRole('button', { name: 'Copy PGN to clipboard' }).click()
  await expect(page.locator('.move-list-actions [role="status"]')).toHaveText('PGN copied.')
  await expect(page.locator('html')).toHaveAttribute('data-copied-pgn', pgn)
})

test('copies played moves from the opening trainer', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset.copiedPgn = text
        },
      },
    })
  })
  await page.goto('/#/')
  await page.evaluate(() => sessionStorage.setItem('chessreview.lichess-token', 'test-token'))
  await page.goto('/#/openings/practice?side=w')
  await page.getByRole('button', { name: 'Start Free mode' }).click()
  await page.locator('[data-square="e2"]').click()
  await page.locator('[data-square="e4"]').click()

  const copyButton = page.getByRole('button', { name: 'Copy PGN to clipboard' })
  await expect(copyButton).toBeVisible()
  await copyButton.click()
  await expect(page.locator('.move-list-actions [role="status"]')).toHaveText('PGN copied.')
  const copiedPgn = await page.locator('html').getAttribute('data-copied-pgn')
  expect(copiedPgn).toContain('[White "Me"]')
  expect(copiedPgn).toContain('[Black "Opening Trainer"]')
  expect(copiedPgn).toContain('1. e4 *')
})
