import { buildReview, emptyBook, parseGame, settingsFor } from '@chessreview/core'
import { expect, test } from '@playwright/test'

test('opens a review with both players, their move labels and estimated level over the board', async ({
  page,
}) => {
  const pgn =
    '[Event "Intro"]\n[White "Alice"]\n[Black "Bob"]\n[WhiteElo "1800"]\n[BlackElo "1200"]\n\n1. e4 e5 2. Nf3 *'
  const game = parseGame(pgn)
  const records = game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] }))
  const review = buildReview(game, records, emptyBook, settingsFor('quick', 'test-engine'))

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
        id: 'cccccccccccccccc',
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

  await page.goto('/#/review/cccccccccccccccc?u=Bob&platform=chesscom')
  const intro = page.getByRole('dialog', { name: 'Game summary' })
  await expect(intro).toBeVisible()
  await expect(intro.getByRole('region', { name: 'Alice, white' })).toContainText('1800')
  await expect(intro.getByRole('region', { name: 'Bob, black' })).toHaveClass(/\bme\b/)
  await expect(intro.getByRole('region', { name: 'Alice, white' })).not.toHaveClass(/\bme\b/)
  await expect(intro.getByText('Played like')).toHaveCount(1)
  await intro.getByRole('button', { name: 'Start review' }).click()
  await expect(intro).toBeHidden()
})
