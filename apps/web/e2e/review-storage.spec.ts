import {
  buildReview,
  emptyBook,
  exportJson,
  parseGame,
  reviewKey,
  settingsFor,
  type ReviewFile,
} from '@chessreview/core'
import { expect, test } from '@playwright/test'

test('migrates compact reviews and opens them after reload', async ({ page }) => {
  const pgn = '[White "Alice"]\n[Black "Bob"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *'
  const game = parseGame(pgn)
  const settings = settingsFor('quick', 'test-engine')
  const review = buildReview(
    game,
    game.fens.map((_, i) => ({
      cp: 0,
      mate: null,
      best: i === 0 ? 'd2d4' : null,
      secondCp: null,
      pv: [],
    })),
    emptyBook,
    settings,
  )
  review.lines = [['d2d4', 'd7d5'], ['e7e5', 'g1f3'], ['g1f3', 'b8c6'], ['b8c6', 'f1b5'], []]
  review.moves[1]!.label = 'Mistake'
  review.moves[1]!.loss = 12.34567
  const id = await reviewKey(pgn, settings)
  const file = JSON.parse(exportJson(id, pgn, review)) as ReviewFile
  await page.goto('/')
  await page.evaluate(
    async ({ id, pgn, compact, accuracy, spark }) => {
      const request = indexedDB.open('chessreview', 2)
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error('Could not open database'))
      })
      const tx = db.transaction('reviews', 'readwrite')
      tx.objectStore('reviews').put({
        id,
        pgn,
        review: compact,
        summary: { accuracy, spark },
        createdAt: 1,
        storageVersion: 2,
      })
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error ?? new Error('Could not write review'))
      })
      db.close()
    },
    { id, pgn, compact: file.review, accuracy: review.accuracy, spark: review.winSeries },
  )
  await page.goto(`/#/review/${id}?ply=2`)
  await expect(page.getByText('Mistake.', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Mistake.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: /e4,/ }).click()
  await expect(page.getByText('Live engine line', { exact: true })).toBeVisible({ timeout: 60_000 })
  const saved = await page.evaluate(async (id) => {
    const request = indexedDB.open('chessreview', 2)
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Could not open database'))
    })
    const get = db.transaction('reviews').objectStore('reviews').get(id)
    const value = await new Promise<unknown>((resolve, reject) => {
      get.onsuccess = () => resolve(get.result)
      get.onerror = () => reject(get.error ?? new Error('Could not read review'))
    })
    db.close()
    return value
  }, id)
  expect(saved).toMatchObject({
    storageVersion: 3,
    review: { lines: ['d2d4', 'e7e5 g1f3', 'g1f3 b8c6', 'b8c6', ''] },
  })
  expect(saved).not.toHaveProperty('summary')
})
