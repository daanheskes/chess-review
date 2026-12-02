import { freshProgress, type PuzzleRecord } from '@chessreview/core'
import { expect, test } from '@playwright/test'

for (const viewport of [
  { width: 390, height: 844 },
  { width: 390, height: 1600 },
  { width: 1280, height: 900 },
]) {
  test(`advancing a puzzle at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/')
    const records: PuzzleRecord[] = ['Bob', 'Carol', 'Dave'].map((opponent, index) => ({
      id: `alice|${index}`,
      player: 'alice',
      gameId: `game-${index}`,
      opponent,
      date: null,
      tactic: null,
      perspective: null,
      kind: 'miss',
      checkedWith: { depth: 18, nodes: 3_000_000 },
      progress: freshProgress(),
      puzzle: {
        kind: 'miss',
        moveIndex: 0,
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        context: null,
        color: 'w',
        solution: 'e2e4',
        solutionSan: 'e4',
        line: ['e2e4'],
        playedUci: 'd2d4',
        playedSan: 'd4',
        label: 'Mistake',
        loss: 30 - index,
        cpLoss: 200,
        winBefore: 50,
        phase: 'middlegame',
        gambit: false,
        bestWin: 70,
        gap: 20,
      },
    }))
    await page.evaluate(async (puzzles) => {
      localStorage.setItem(
        'chessreview.search-history',
        JSON.stringify([{ name: 'Alice', source: 'chesscom' }]),
      )
      const request = indexedDB.open('chessreview', 2)
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error ?? new Error('Could not open database'))
      })
      const tx = db.transaction('puzzles', 'readwrite')
      for (const puzzle of puzzles) tx.objectStore('puzzles').put(puzzle)
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error ?? new Error('Could not write puzzles'))
      })
      db.close()
    }, records)
    await page.goto('/#/train')
    await page.reload()
    await expect(page.getByText('from your game against Bob')).toBeVisible()
    await page.getByRole('button', { name: 'Show the answer' }).click()
    const next = page.getByRole('button', { name: 'Next puzzle' })
    await next.scrollIntoViewIfNeeded()
    const before = await page.evaluate(() => window.scrollY)
    const boardBefore = await page.getByRole('region', { name: 'Puzzle board' }).boundingBox()
    await next.click()
    await expect(page.getByText('from your game against Carol')).toBeVisible()
    if (
      viewport.width <= 920 &&
      boardBefore &&
      (boardBefore.y < -1 || boardBefore.y + boardBefore.height > viewport.height + 1)
    ) {
      await expect
        .poll(
          async () => {
            const board = await page.getByRole('region', { name: 'Puzzle board' }).boundingBox()
            return board !== null && board.y >= -1 && board.y + board.height <= viewport.height + 1
          },
          { timeout: 5000 },
        )
        .toBe(true)
      const stage = await page.locator('.train-stage').boundingBox()
      if (stage && stage.height <= viewport.height) expect(stage.y).toBeGreaterThanOrEqual(-1)
    } else {
      await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 }).toBeCloseTo(before, 0)
    }
  })
}
