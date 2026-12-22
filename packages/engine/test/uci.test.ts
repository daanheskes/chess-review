import { describe, expect, it } from 'vitest'
import type { Transport } from '../src/transport'
import { UciEngine, positionCommand } from '../src/uci'

class FakeTransport implements Transport {
  private lineListeners = new Set<(line: string) => void>()
  private errorListeners = new Set<(error: Error) => void>()

  send(line: string) {
    if (line === 'uci') queueMicrotask(() => this.emit('uciok'))
    if (line === 'isready') queueMicrotask(() => this.emit('readyok'))
    if (line.startsWith('go ')) {
      queueMicrotask(() => {
        this.emit('info depth 20 nodes 1000 multipv 1 score cp 550 pv e2e4 e7e5')
        this.emit('info depth 20 nodes 1000 multipv 2 score cp 50 pv d2d4 d7d5')
        this.emit('bestmove e2e4')
      })
    }
  }

  onLine(listener: (line: string) => void) {
    this.lineListeners.add(listener)
    return () => this.lineListeners.delete(listener)
  }

  onError(listener: (error: Error) => void) {
    this.errorListeners.add(listener)
    return () => this.errorListeners.delete(listener)
  }

  terminate() {}

  private emit(line: string) {
    for (const listener of [...this.lineListeners]) listener(line)
  }
}

describe('positionCommand', () => {
  it('sends a standalone FEN when no history is supplied', () => {
    expect(positionCommand({ fen: '8/8/8/8/8/8/8/K6k w - - 0 1' })).toBe(
      'position fen 8/8/8/8/8/8/8/K6k w - - 0 1',
    )
  })

  it('includes the move history from the position FEN', () => {
    expect(
      positionCommand({
        fen: '8/8/8/8/8/8/8/K6k w - - 0 1',
        position: {
          fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
          moves: ['g1f3', 'g8f6', 'f3g1', 'f6g8'],
        },
      }),
    ).toBe('position fen rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 moves g1f3 g8f6 f3g1 f6g8')
  })
})

describe('UciEngine', () => {
  it('uses the primary MultiPV line when the last info line belongs to another line', async () => {
    const engine = await UciEngine.start(new FakeTransport())
    const result = await engine.analyse({
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      depth: 20,
      nodes: 1_000,
      multiPv: 2,
    })

    expect(result.eval).toEqual({ cp: 550, mate: null })
    expect(result.best).toBe('e2e4')
    expect(result.pv).toEqual(['e2e4', 'e7e5'])
  })
})
