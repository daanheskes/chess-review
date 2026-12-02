import {
  buildReview,
  emptyBook,
  exportJson,
  freshProgress,
  importJson,
  parseGame,
  positionKey,
  reviewKey,
  settingsFor,
  type PresetName,
  type PuzzleRecord,
} from '@chessreview/core'
import { describe, expect, it } from 'vitest'
import { memoryStore, packReview, summarize } from '../src/services/storage'
import { syncPlayer } from '../src/services/sync-records'
import { bestReviews } from '../src/services/review-depth'

const pgn = '[Site "https://lichess.org/example"]\n[White "Alice"]\n[Black "Bob"]\n[Result "*"]\n\n1. e4 e5 *'

async function fixture(preset: PresetName = 'quick', gamePgn = pgn) {
  const game = parseGame(gamePgn)
  const settings = settingsFor(preset, 'test-engine')
  const review = buildReview(
    game,
    game.fens.map(() => ({ cp: 0, mate: null, best: null, secondCp: null, pv: [] })),
    emptyBook,
    settings,
  )
  const id = await reviewKey(gamePgn, settings)
  const puzzle: PuzzleRecord = {
    id: `alice|${positionKey(game.fens[0]!)}`,
    player: 'alice',
    gameId: id,
    opponent: 'Bob',
    date: null,
    tactic: null,
    checkedWith: { depth: 18, nodes: 3_000_000 },
    puzzle: null,
    progress: freshProgress(),
  }
  return { review: { id, pgn: gamePgn, review, summary: summarize(review), createdAt: 1 }, puzzle }
}

function fakeServer() {
  const records = new Map<string, { kind: 'review' | 'puzzle'; key: string; value: unknown }>()
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (init?.method === 'PUT') {
      if (typeof init.body !== 'string') throw new Error('Expected a JSON request body')
      const body = JSON.parse(init.body) as {
        source: string
        user: string
        kind: 'review' | 'puzzle'
        key: string
        value: unknown
      }
      records.set(`${body.source}|${body.user}|${body.kind}|${body.key}`, body)
      return Response.json({ ok: true })
    }
    const prefix = `${url.searchParams.get('source')}|${url.searchParams.get('user')}|`
    if (url.pathname === '/v1/review-index') {
      return Response.json({
        items: [...records.entries()]
          .filter(([key, record]) => key.startsWith(prefix) && record.kind === 'review')
          .map(([, record]) => {
            const value = record.value as { pgn: string; review: { schemaVersion: number } }
            return { pgn: value.pgn, schemaVersion: value.review.schemaVersion }
          }),
      })
    }
    return Response.json({
      items: [...records.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
      next: null,
    })
  }
  return { records, fetcher }
}

function withEmptyIndex(fetcher: typeof fetch): typeof fetch {
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    return url.pathname === '/v1/review-index'
      ? Promise.resolve(Response.json({ items: [] }))
      : fetcher(input, init)
  }
}

function playablePuzzle(puzzle: PuzzleRecord) {
  return {
    ...puzzle,
    puzzle: {
      kind: 'miss',
      moveIndex: 0,
      fen: parseGame(pgn).fens[0]!,
      context: null,
      color: 'w',
      solution: 'e2e4',
      solutionSan: 'e4',
      line: ['e2e4'],
      playedUci: 'd2d4',
      playedSan: 'd4',
      label: 'Blunder',
      loss: 25,
      cpLoss: 150,
      winBefore: 50,
      phase: 'opening',
      gambit: false,
      bestWin: 60,
      gap: 20,
    },
  } satisfies PuzzleRecord
}

describe('optional public sync', () => {
  it('packs local reviews without duplicate summaries and keeps lines needed for tactical explanations', async () => {
    const gamePgn = '[White "Alice"]\n[Black "Bob"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 *'
    const { review: stored } = await fixture('quick', gamePgn)
    stored.review.lines = [
      ['e2e4', 'e7e5', 'g1f3'],
      ['e7e5', 'g1f3', 'b8c6'],
      ['g1f3', 'b8c6', 'f1b5'],
      ['b8c6', 'f1b5', 'a7a6'],
      [],
    ]
    stored.review.moves[1]!.label = 'Mistake'
    stored.review.moves[1]!.loss = 12.34567
    stored.review.accuracy.white = 52.29967635676993
    const packed = packReview(stored)

    expect(packed.storageVersion).toBe(3)
    expect(packed).not.toHaveProperty('summary')
    expect(packed.review.lines).toEqual(['e2e4', 'e7e5 g1f3 b8c6', 'g1f3 b8c6 f1b5', 'b8c6', ''])
    expect(packed.review.moves[1]![3]).toBe(12.35)
    expect(packed.review.accuracy.white).toBe(52.3)
    expect(JSON.stringify(packed).length).toBeLessThan(
      JSON.stringify({
        ...stored,
        storageVersion: 2,
        review: JSON.parse(exportJson(stored.id, stored.pgn, stored.review)).review,
      }).length,
    )
  })

  it('exports compact reviews and imports both compact and legacy files losslessly', async () => {
    const { review } = await fixture()
    const compactText = exportJson(review.id, review.pgn, review.review)
    const compact = JSON.parse(compactText) as {
      version: number
      review: Record<string, unknown> & { moves: Record<string, unknown>[] }
    }
    const legacyText = JSON.stringify({
      format: 'chessreview-review',
      version: 1,
      id: review.id,
      pgn: review.pgn,
      review: review.review,
    })

    expect(compact.version).toBe(2)
    expect(compactText.length).toBeLessThan(legacyText.length)
    for (const field of ['white', 'black', 'result', 'headers', 'fens', 'winSeries'])
      expect(compact.review).not.toHaveProperty(field)
    expect(compact.review.moves).toMatchObject([
      { bestUci: expect.any(String) },
      { bestUci: expect.any(String) },
    ])
    for (const field of ['ply', 'color', 'number', 'san', 'uci', 'bestSan', 'clockMs'])
      expect(compact.review.moves[0]).not.toHaveProperty(field)

    await expect(importJson(compactText)).resolves.toEqual({
      id: review.id,
      pgn: review.pgn,
      review: review.review,
    })
    await expect(importJson(legacyText)).resolves.toEqual({
      id: review.id,
      pgn: review.pgn,
      review: review.review,
    })
  })

  it('selects the deepest stored review regardless of order or engine preference', async () => {
    const quick = (await fixture('quick')).review
    const deep = (await fixture('deep')).review
    expect(bestReviews([deep, quick]).get(pgn)?.id).toBe(deep.id)
    expect(bestReviews([quick, deep]).get(pgn)?.id).toBe(deep.id)
  })

  it('uploads only a deeper review and keeps puzzles associated with an older local review in sync', async () => {
    const a = memoryStore()
    const b = memoryStore()
    const quick = await fixture('quick')
    const deep = await fixture('deep')
    await a.putReview(deep.review)
    await b.putReview(quick.review)
    await b.putPuzzles([quick.puzzle])
    const server = fakeServer()
    const sync = (store: typeof a) =>
      syncPlayer(
        store,
        'http://127.0.0.1:8765',
        'lichess',
        'alice',
        new AbortController().signal,
        () => {},
        server.fetcher,
      )
    await sync(a)
    await sync(b)
    expect([...server.records.values()].filter((r) => r.kind === 'review').map((r) => r.key)).toEqual([
      deep.review.id,
    ])
    expect([...server.records.values()].find((r) => r.kind === 'puzzle')?.value).toMatchObject({
      gameId: deep.review.id,
    })
    expect(await b.getReview(deep.review.id)).toBeDefined()

    const c = memoryStore()
    const otherServer = fakeServer()
    await c.putReview(quick.review)
    const syncOther = (store: typeof a) =>
      syncPlayer(
        store,
        'http://127.0.0.1:8765',
        'lichess',
        'alice',
        new AbortController().signal,
        () => {},
        otherServer.fetcher,
      )
    await syncOther(c)
    await syncOther(a)
    expect([...otherServer.records.values()].filter((r) => r.kind === 'review').map((r) => r.key)).toContain(
      deep.review.id,
    )
  })
  it('shares matching reviews and puzzles between devices, keeping newer puzzle progress', async () => {
    const a = memoryStore()
    const b = memoryStore()
    const { review, puzzle } = await fixture()
    await a.putReview(review)
    await a.putPuzzles([puzzle])
    const server = fakeServer()
    const sync = (store: typeof a) =>
      syncPlayer(
        store,
        'http://127.0.0.1:8765',
        'lichess',
        'Alice',
        new AbortController().signal,
        () => {},
        server.fetcher,
      )

    await sync(a)
    await sync(b)
    expect(await b.getReview(review.id)).toMatchObject({ pgn })
    expect(await b.allPuzzles()).toEqual([puzzle])

    const newer = { ...puzzle, progress: { ...puzzle.progress, attempts: 1, solved: 1, lastAt: 200 } }
    await b.putPuzzles([newer])
    await sync(b)
    await sync(a)
    expect(await a.allPuzzles()).toEqual([newer])

    await a.putPuzzles([{ ...puzzle, progress: { ...puzzle.progress, lastAt: 100 } }])
    await sync(a)
    expect(await a.allPuzzles()).toEqual([newer])
  })

  it('imports a server page before notifying the game list', async () => {
    const store = memoryStore()
    const first = await fixture()
    const second = await fixture('quick', pgn.replace('[Result "*"]', '[Event "Another game"]\n[Result "*"]'))
    let changes = 0
    const server: typeof fetch = async () =>
      Response.json({
        items: [
          {
            kind: 'review',
            key: first.review.id,
            value: JSON.parse(exportJson(first.review.id, first.review.pgn, first.review.review)),
          },
          {
            kind: 'review',
            key: second.review.id,
            value: JSON.parse(exportJson(second.review.id, second.review.pgn, second.review.review)),
          },
        ],
        next: null,
      })

    await syncPlayer(
      store,
      'http://127.0.0.1:8765',
      'lichess',
      'alice',
      new AbortController().signal,
      () => changes++,
      withEmptyIndex(server),
    )

    expect(await store.allReviews()).toHaveLength(2)
    expect(changes).toBe(1)
  })

  it('publishes the compatible review index before downloading records', async () => {
    const store = memoryStore()
    const { review } = await fixture()
    const value = JSON.parse(exportJson(review.id, review.pgn, review.review)) as unknown
    let indexed: Set<string> | undefined
    const server: typeof fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.pathname === '/v1/review-index') {
        return Response.json({
          items: [
            { pgn, schemaVersion: review.review.schemaVersion },
            { pgn: 'old', schemaVersion: review.review.schemaVersion - 1 },
          ],
        })
      }
      expect(indexed).toEqual(new Set([pgn]))
      expect(await store.allReviews()).toEqual([])
      return Response.json({ items: [{ kind: 'review', key: review.id, value }], next: null })
    }
    await syncPlayer(
      store,
      'http://127.0.0.1:8765',
      'lichess',
      'alice',
      new AbortController().signal,
      () => {},
      server,
      (games) => {
        indexed = games
      },
    )
    expect(await store.getReview(review.id)).toBeDefined()
  })

  it('leaves local data available if the server is offline', async () => {
    const store = memoryStore()
    const { review } = await fixture()
    await store.putReview(review)
    const offline: typeof fetch = async () => {
      throw new TypeError('Network unavailable')
    }
    await expect(
      syncPlayer(
        store,
        'http://127.0.0.1:8765',
        'lichess',
        'alice',
        new AbortController().signal,
        () => {},
        offline,
      ),
    ).rejects.toThrow('Network unavailable')
    expect(await store.getReview(review.id)).toEqual(review)
  })

  it('does not upload another player or platform', async () => {
    const store = memoryStore()
    const { review, puzzle } = await fixture()
    await store.putReview(review)
    await store.putPuzzles([puzzle])
    const server = fakeServer()
    await syncPlayer(
      store,
      'http://127.0.0.1:8765',
      'chesscom',
      'alice',
      new AbortController().signal,
      () => {},
      server.fetcher,
    )
    expect(server.records.size).toBe(0)
  })

  it('keeps a playable puzzle when another device only checked that position', async () => {
    const a = memoryStore()
    const b = memoryStore()
    const { review, puzzle } = await fixture()
    await a.putReview(review)
    await a.putPuzzles([puzzle])
    const server = fakeServer()
    const sync = (store: typeof a) =>
      syncPlayer(
        store,
        'http://127.0.0.1:8765',
        'lichess',
        'alice',
        new AbortController().signal,
        () => {},
        server.fetcher,
      )
    await sync(a)
    await sync(b)
    const playable = playablePuzzle(puzzle)
    await b.putPuzzles([playable])
    await sync(b)
    await sync(a)
    expect(await a.allPuzzles()).toEqual([playable])
  })

  it('rejects malformed server data rather than storing it', async () => {
    const store = memoryStore()
    const bad: typeof fetch = async () =>
      Response.json({ items: [{ kind: 'puzzle', key: 'alice|bad', value: { id: 'alice|bad' } }], next: null })
    await expect(
      syncPlayer(
        store,
        'http://127.0.0.1:8765',
        'lichess',
        'alice',
        new AbortController().signal,
        () => {},
        withEmptyIndex(bad),
      ),
    ).rejects.toThrow()
    expect(await store.allPuzzles()).toEqual([])
  })

  it('rejects a playable puzzle that does not match the reviewed position', async () => {
    const store = memoryStore()
    const { review, puzzle } = await fixture()
    await store.putReview(review)
    const playable = playablePuzzle(puzzle)
    const bad: typeof fetch = async () =>
      Response.json({
        items: [
          {
            kind: 'puzzle',
            key: puzzle.id,
            value: { ...playable, puzzle: { ...playable.puzzle, color: 'b' } },
          },
        ],
        next: null,
      })
    await expect(
      syncPlayer(
        store,
        'http://127.0.0.1:8765',
        'lichess',
        'alice',
        new AbortController().signal,
        () => {},
        withEmptyIndex(bad),
      ),
    ).rejects.toThrow('does not match its game')
    expect(await store.allPuzzles()).toEqual([])
  })

  it('rejects a review whose engine lines are missing', async () => {
    const store = memoryStore()
    const { review } = await fixture()
    const value = JSON.parse(exportJson(review.id, review.pgn, review.review)) as {
      review: { lines?: string[][] }
    }
    delete value.review.lines
    const bad: typeof fetch = async () =>
      Response.json({ items: [{ kind: 'review', key: review.id, value }], next: null })
    await expect(
      syncPlayer(
        store,
        'http://127.0.0.1:8765',
        'lichess',
        'alice',
        new AbortController().signal,
        () => {},
        withEmptyIndex(bad),
      ),
    ).rejects.toThrow()
    expect(await store.allReviews()).toEqual([])
  })

  it('continues syncing current reviews when the server also has an incompatible review', async () => {
    const store = memoryStore()
    const { review } = await fixture()
    await store.putReview(review)
    const old = JSON.parse(exportJson(review.id, review.pgn, review.review)) as {
      review: { schemaVersion: number }
    }
    old.review.schemaVersion--
    let uploaded = false
    const server: typeof fetch = async (_input, init) => {
      if (init?.method === 'PUT') {
        uploaded = true
        return Response.json({ ok: true })
      }
      return Response.json({ items: [{ kind: 'review', key: 'old', value: old }], next: null })
    }
    const result = await syncPlayer(
      store,
      'http://127.0.0.1:8765',
      'lichess',
      'alice',
      new AbortController().signal,
      () => {},
      withEmptyIndex(server),
    )
    expect(result.incompatible).toBe(1)
    expect(uploaded).toBe(true)
  })
})
