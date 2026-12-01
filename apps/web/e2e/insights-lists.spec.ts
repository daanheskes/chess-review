import { ANALYSIS_VERSION } from '@chessreview/core'
import { expect, test } from '@playwright/test'

test('expands opening games and shows Brilliant moves by game', async ({ page }) => {
  const openings = [
    'Italian Game',
    'Ruy Lopez',
    'Ponziani Opening',
    'Scotch Game',
    'English Opening',
    'London System',
    "Queen's Gambit",
    'Réti Opening',
    'Caro-Kann Defense',
    'Homebrew Opening',
  ]
  const games = [...openings.slice(0, 8), ...openings.slice(0, 8), ...openings.slice(8)]

  await page.goto('/')
  await page.evaluate(
    ({ names, schemaVersion }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('chessreview', 2)
        request.onupgradeneeded = () => {
          for (const store of ['reviews', 'requests', 'puzzles']) {
            request.result.createObjectStore(store, { keyPath: 'id' })
          }
        }
        request.onerror = () => reject(new Error(String(request.error)))
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('reviews', 'readwrite')
          const move = (color: 'w' | 'b', ply: number, number: number, san: string, label = 'Brilliant') => ({
            ply,
            color,
            number,
            san,
            uci: '',
            bestSan: san,
            bestUci: '',
            winBefore: 50,
            winAfter: 50,
            loss: 0,
            cpLoss: 0,
            accuracy: 100,
            label,
            phase: 'opening',
            gap: null,
            clockMs: null,
          })
          const initialFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
          names.forEach((opening, index) => {
            const moves =
              index === 0
                ? [move('w', 1, 1, 'e4'), move('b', 2, 1, 'e5', 'Good'), move('w', 3, 2, 'Nf3')]
                : index > 0 && index < 7
                  ? [move('w', 1, 1, 'Bb5')]
                  : index === 7
                    ? [move('b', 2, 1, 'e5')]
                    : []
            const fens = Array.from({ length: moves.length + 1 }, () => initialFen)
            const whiteBrilliants = moves.filter((m) => m.color === 'w' && m.label === 'Brilliant').length
            const blackBrilliants = moves.filter((m) => m.color === 'b' && m.label === 'Brilliant').length
            tx.objectStore('reviews').put({
              id: `a${index.toString(16).padStart(7, '0')}`,
              createdAt: index,
              review: {
                schemaVersion,
                settings: { depth: 16, nodes: 1_500_000, hashMb: 16, engine: 'stockfish-19-lite-single' },
                white: 'Alice',
                black: `Opponent ${index}`,
                result: index === 0 ? '0-1' : '1-0',
                headers: {
                  Date: `2024.01.${String((index % 28) + 1).padStart(2, '0')}`,
                  ...(index === 0 ? { Site: 'https://lichess.org/abcd1234' } : {}),
                },
                opening,
                eco: '',
                fens,
                evals: fens.map(() => ({ cp: 0, mate: null })),
                lines: fens.map(() => []),
                winSeries: fens.map(() => 50),
                moves,
                accuracy: { white: 80, black: 75 },
                counts: {
                  white: whiteBrilliants ? { Brilliant: whiteBrilliants } : {},
                  black: blackBrilliants ? { Brilliant: blackBrilliants } : {},
                },
                phases: {
                  white: { opening: whiteBrilliants, middlegame: null, endgame: null },
                  black: { opening: blackBrilliants, middlegame: null, endgame: null },
                },
                acpl: { white: 0, black: 0 },
                ratingEstimate: { white: 0, black: 0 },
              },
            })
          })
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(new Error(String(tx.error)))
        }
      }),
    { names: games, schemaVersion: ANALYSIS_VERSION },
  )

  await page.goto('/#/insights')

  const section = page.getByRole('region', { name: 'Openings' })
  const rows = section.locator('.opening-row')
  await expect(rows).toHaveCount(6)
  const showAll = section.getByRole('button', { name: 'Show all 10 openings' })
  await expect(showAll).toHaveClass('ghost more')
  await showAll.click()
  await expect(rows).toHaveCount(openings.length)
  const showLess = section.getByRole('button', { name: 'Show less' })
  await expect(showLess).toHaveClass('ghost more')
  await showLess.click()
  await expect(rows).toHaveCount(6)
  await section.getByRole('button', { name: 'Show all 10 openings' }).click()
  await expect(rows).toHaveCount(openings.length)
  await expect(section.locator('.opening-trainer')).toHaveCount(openings.length - 1)
  await expect(section.getByRole('button', { name: 'Show games for Homebrew Opening' })).toBeVisible()
  await expect(section.getByRole('row', { name: /Homebrew Opening/ }).getByRole('link')).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 844 })
  const tableScroll = section.locator('.opening-table-scroll')
  await expect
    .poll(() => tableScroll.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeGreaterThan(0)
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
    )
    .toBeLessThanOrEqual(0)

  const italianToggle = section.getByRole('button', { name: /games for Italian Game/ })
  await expect(italianToggle).toHaveAttribute('aria-expanded', 'false')
  await italianToggle.click()
  const italianGames = section.getByRole('list', { name: 'Italian Game games' })
  await expect(italianGames.getByRole('link')).toHaveCount(2)
  const italianGameLinks = italianGames.getByRole('link')
  await expect(italianGameLinks.nth(0)).toContainText('2024-01-09')
  await expect(italianGameLinks.nth(0)).toContainText('vs Opponent 8')
  await expect(italianGameLinks.nth(0).locator('.pill')).toHaveClass('pill won')
  await expect(italianGameLinks.nth(0)).toHaveAttribute('href', '#/review/a0000008?u=Alice')
  await expect(italianGameLinks.nth(1)).toContainText('2024-01-01')
  await expect(italianGameLinks.nth(1).locator('.pill')).toHaveClass('pill lost')
  await expect(italianGameLinks.nth(1)).toHaveAttribute(
    'href',
    '#/review/a0000000?u=Alice&platform=lichess&depth=standard&game=abcd1234',
  )
  const gameFont = (element: Element) => {
    const { fontFamily, fontSize, fontWeight } = getComputedStyle(element)
    return { fontFamily, fontSize, fontWeight }
  }
  const openingGameFont = await italianGameLinks.first().locator('time').evaluate(gameFont)
  await italianToggle.click()
  await expect(italianToggle).toHaveAttribute('aria-expanded', 'false')

  await page.setViewportSize({ width: 1440, height: 900 })
  const brilliantSection = page.getByRole('region', { name: 'Brilliant moves' })
  const brilliantSummary = brilliantSection.locator('.brilliant-summary')
  await expect(brilliantSummary.locator('.brilliant-total b')).toHaveText('8')
  await expect(brilliantSummary.locator('.brilliant-glyph')).toHaveText('(!!)')
  await expect(brilliantSummary.locator('.brilliant-total strong')).toHaveText('Brilliant moves')
  await expect(brilliantSummary.locator('.brilliant-detail')).toHaveText(
    '7 games with a Brilliant · 0.44 per reviewed game',
  )
  await expect(brilliantSection.locator('thead th')).toHaveText([
    'Game',
    'Result',
    'Brilliant moves',
    'Open game or expand moves',
  ])
  await expect(brilliantSection.locator('.brilliant-game-row')).toHaveCount(6)
  await brilliantSection.getByRole('button', { name: 'Show all 7 brilliants' }).click()
  await expect(brilliantSection.locator('.brilliant-game-row')).toHaveCount(7)
  const singleBrilliantGameRow = brilliantSection
    .locator('.brilliant-game-row')
    .filter({ hasText: 'Opponent 1' })
  await expect(singleBrilliantGameRow.getByRole('link')).toHaveAttribute(
    'href',
    '#/review/a0000001?u=Alice&ply=1',
  )
  await expect(singleBrilliantGameRow.getByRole('button')).toHaveCount(0)
  await expect(singleBrilliantGameRow.locator('time')).toHaveAttribute('datetime', '2024-01-02')
  await expect(singleBrilliantGameRow.locator('th')).toContainText('vs Opponent 1')
  expect(await singleBrilliantGameRow.locator('time').evaluate(gameFont)).toEqual(openingGameFont)
  await expect(singleBrilliantGameRow.locator('td').nth(0)).toHaveText('Win')
  await expect(singleBrilliantGameRow.locator('td').nth(1)).toContainText('1')
  await brilliantSection.getByRole('button', { name: 'Show less' }).click()
  await expect(brilliantSection.locator('.brilliant-game-row')).toHaveCount(6)
  await brilliantSection.getByRole('button', { name: 'Show all 7 brilliants' }).click()
  const multipleBrilliantGameRow = brilliantSection
    .locator('.brilliant-game-row')
    .filter({ hasText: 'Opponent 0' })
  await expect(multipleBrilliantGameRow.getByRole('link')).toHaveCount(0)
  const brilliantGameAction = multipleBrilliantGameRow.locator('.brilliant-row-action')
  const multiGameRowBounds = await multipleBrilliantGameRow.boundingBox()
  const multiGameActionBounds = await brilliantGameAction.boundingBox()
  expect(multiGameRowBounds).not.toBeNull()
  expect(multiGameActionBounds?.width).toBeGreaterThan(multiGameRowBounds!.width - 2)
  await multipleBrilliantGameRow.click({
    position: { x: multiGameRowBounds!.width - 10, y: multiGameRowBounds!.height / 2 },
  })
  await expect(brilliantGameAction).toHaveAttribute('aria-expanded', 'true')
  const brilliantMoves = brilliantSection.getByRole('list', {
    name: 'Brilliant moves for 2024-01-01 · vs Opponent 0',
  })
  await expect(brilliantMoves.getByRole('link')).toHaveCount(2)
  await expect(brilliantMoves.getByRole('link', { name: '1. e4' })).toHaveAttribute(
    'href',
    '#/review/a0000000?u=Alice&platform=lichess&depth=standard&game=abcd1234&ply=1',
  )
  await expect(brilliantMoves.getByRole('link', { name: '2. Nf3' })).toHaveAttribute(
    'href',
    '#/review/a0000000?u=Alice&platform=lichess&depth=standard&game=abcd1234&ply=3',
  )
  await brilliantSection
    .getByRole('button', { name: 'Hide Brilliant moves for 2024-01-01 · vs Opponent 0' })
    .click()

  const italianTrainer = section.getByRole('link', { name: 'Study Italian Game in the opening trainer' })
  await expect(italianTrainer).toHaveAttribute('href', '#/openings/italian-game')
  await italianTrainer.click()
  await expect(page).toHaveURL(/#\/openings\/italian-game/)
  await expect(page.getByRole('heading', { name: 'Italian Game', exact: true })).toBeVisible()

  await page.goto('/#/insights')
  await page.getByRole('button', { name: 'Show all 7 brilliants' }).click()
  const singleGameRowForNavigation = page
    .getByRole('region', { name: 'Brilliant moves' })
    .locator('.brilliant-game-row')
    .filter({ hasText: 'Opponent 1' })
  const singleGameRowBounds = await singleGameRowForNavigation.boundingBox()
  expect(singleGameRowBounds).not.toBeNull()
  await singleGameRowForNavigation.click({
    position: { x: singleGameRowBounds!.width - 10, y: singleGameRowBounds!.height / 2 },
  })
  await expect(page).toHaveURL(/#\/review\/a0000001\?.*&ply=1$/)
  await expect(
    page.getByRole('list', { name: 'Moves' }).getByRole('button', { name: 'Bb5, Brilliant' }),
  ).toHaveAttribute('aria-current', 'true')

  await page.goto('/#/insights')
  await page.getByRole('button', { name: 'Show all 7 brilliants' }).click()
  await page.getByRole('button', { name: 'Show Brilliant moves for 2024-01-01 · vs Opponent 0' }).click()
  await page.getByRole('link', { name: '1. e4' }).click()
  await expect(page).toHaveURL(/#\/review\/a0000000\?.*&ply=1$/)
  await expect(
    page.getByRole('list', { name: 'Moves' }).getByRole('button', { name: 'e4, Brilliant' }),
  ).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('button', { name: 'Copy share link' })).toBeVisible()

  await page.goto('/#/insights')
  await page.getByRole('button', { name: 'Show all 7 brilliants' }).click()
  await page.getByRole('button', { name: 'Show Brilliant moves for 2024-01-01 · vs Opponent 0' }).click()
  await page.getByRole('link', { name: '2. Nf3' }).click()
  await expect(page).toHaveURL(/#\/review\/a0000000\?.*&ply=3$/)
  await expect(
    page.getByRole('list', { name: 'Moves' }).getByRole('button', { name: 'Nf3, Brilliant' }),
  ).toHaveAttribute('aria-current', 'true')
})
