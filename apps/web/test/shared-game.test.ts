import { describe, expect, it, vi } from 'vitest'
import { parseGame, settingsFor } from '@chessreview/core'
import { fetchSharedGame, gameIdFromUrl, shareForReview } from '../src/services/shared-game'

describe('shared game links', () => {
  it('extracts provider game ids only from supported game URLs', () => {
    expect(gameIdFromUrl('chesscom', 'https://www.chess.com/game/live/123456')).toBe('123456')
    expect(gameIdFromUrl('lichess', 'https://lichess.org/AbCd1234')).toBe('AbCd1234')
    expect(gameIdFromUrl('lichess', 'https://example.org/AbCd1234')).toBeNull()
  })

  it('uses the chess.com Link header and the ending month for a stored game', () => {
    const game = parseGame(
      '[Site "Chess.com"]\n[Date "2026.11.30"]\n[EndDate "2026.12.01"]\n[Link "https://www.chess.com/game/live/188450695232"]\n\n1. e4 e5 *',
    )
    expect(
      shareForReview({ headers: game.headers, settings: settingsFor('quick', 'engine') }, 'siggyman54'),
    ).toEqual({
      platform: 'chesscom',
      game: '188450695232',
      depth: 'quick',
      month: '2026/12',
    })
  })

  it('keeps Lichess Site links and does not invent sharing data for unsupported games', () => {
    const settings = settingsFor('standard', 'engine')
    expect(shareForReview({ headers: { Site: 'https://lichess.org/AbCd1234' }, settings }, null)).toEqual({
      platform: 'lichess',
      game: 'AbCd1234',
      depth: 'standard',
    })
    expect(shareForReview({ headers: { Site: 'Chess.com' }, settings }, 'Player')).toBeNull()
    expect(
      shareForReview(
        { headers: { Link: 'https://www.chess.com/game/live/123456', Date: '2026.12.01' }, settings },
        null,
      ),
    ).toBeNull()
  })

  it('loads a chess.com game from the specified player archive month', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          games: [
            {
              url: 'https://www.chess.com/game/live/123456',
              pgn: '[Event "Shared game"]\n\n1. e4 e5 *',
              rules: 'chess',
              time_class: 'rapid',
              end_time: 1,
              white: { username: 'Player', result: 'win' },
              black: { username: 'Opponent', result: 'checkmated' },
            },
          ],
        }),
        { status: 200 },
      ),
    )

    await expect(fetchSharedGame('chesscom', '123456', 'Player', '2025/03', fetchImpl)).resolves.toContain(
      '1. e4 e5',
    )
    expect(fetchImpl.mock.calls[0]?.[0]).toContain('/player/player/games/2025/03')
  })

  it('loads a Lichess game by its game id', async () => {
    const pgn = '[Event "Shared game"]\n\n1. d4 d5 *'
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(pgn, { status: 200 }))

    await expect(fetchSharedGame('lichess', 'AbCd1234', 'Player', null, fetchImpl)).resolves.toBe(pgn)
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://lichess.org/game/export/AbCd1234')
  })
})
