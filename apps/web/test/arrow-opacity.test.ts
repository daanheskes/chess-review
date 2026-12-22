import { describe, expect, it } from 'vitest'
import { arrowOpacity, engineArrows, liveEngineArrows, sortEngineLines } from '../src/explore'

describe('engine arrow opacity', () => {
  it('uses the candidate evaluation relative to the best move', () => {
    const opacity = arrowOpacity({ cp: 100, mate: null }, { cp: 50, mate: null }, 'w')
    expect(opacity).toBeGreaterThan(0)
    expect(opacity).toBeLessThan(1)
  })

  it('keeps equal evaluations fully visible', () => {
    expect(arrowOpacity({ cp: 100, mate: null }, { cp: 100, mate: null }, 'w')).toBe(1)
  })

  it('treats evaluations that display equally at one decimal as equal', () => {
    expect(arrowOpacity({ cp: 24, mate: null }, { cp: 20, mate: null }, 'w')).toBe(1)
  })

  it('accounts for the side to move', () => {
    expect(arrowOpacity({ cp: -100, mate: null }, { cp: -50, mate: null }, 'b')).toBeLessThan(1)
  })

  it('uses a two-pawn window and hides moves lower than it', () => {
    expect(arrowOpacity({ cp: 70, mate: null }, { cp: 50, mate: null }, 'w')).toBeCloseTo(0.9)
    expect(arrowOpacity({ cp: 300, mate: null }, { cp: 100, mate: null }, 'w')).toBe(0)
    expect(arrowOpacity({ cp: 300, mate: null }, { cp: 99, mate: null }, 'w')).toBe(0)
  })

  it('uses a 0.2-pawn difference for 90 percent strength', () => {
    expect(arrowOpacity({ cp: 30, mate: null }, { cp: 10, mate: null }, 'w')).toBeCloseTo(0.9)
  })

  it('hides alternatives that change which side is ahead', () => {
    expect(arrowOpacity({ cp: 20, mate: null }, { cp: -20, mate: null }, 'w')).toBe(-1)
    expect(arrowOpacity({ cp: -20, mate: null }, { cp: 20, mate: null }, 'w')).toBe(-1)
  })

  it('returns only the best move as an arrow', () => {
    const arrows = engineArrows(
      [
        { eval: { cp: 100, mate: null }, pv: ['e2e4'] },
        { eval: { cp: 50, mate: null }, pv: ['d2d4'] },
      ],
      'w',
    )
    expect(arrows).toEqual([
      {
        startSquare: 'e2',
        endSquare: 'e4',
        color: '#2E8B62',
      },
    ])
  })

  it('does not draw an arrow until the current live evaluation has arrived', () => {
    expect(liveEngineArrows(undefined, 'w')).toEqual([])
  })

  it('draws an arrow only from the current live evaluation', () => {
    expect(
      liveEngineArrows(
        {
          eval: { cp: 100, mate: null },
          line: ['g1f3'],
          lines: [{ eval: { cp: 100, mate: null }, pv: ['g1f3'] }],
        },
        'w',
      ),
    ).toEqual([{ startSquare: 'g1', endSquare: 'f3', color: '#2E8B62' }])
  })

  it('does not draw a best-move arrow when the opponent is to move', () => {
    expect(
      liveEngineArrows(
        {
          eval: { cp: 100, mate: null },
          line: ['g1f3'],
          lines: [{ eval: { cp: 100, mate: null }, pv: ['g1f3'] }],
        },
        'b',
        '#2E8B62',
        'w',
      ),
    ).toEqual([])
  })

  it('sorts lines with the highest mover evaluation first', () => {
    expect(
      sortEngineLines(
        [
          { eval: { cp: 60, mate: null }, pv: ['d2d4'] },
          { eval: { cp: 70, mate: null }, pv: ['e2e4'] },
        ],
        'w',
      ).map((line) => line.eval.cp),
    ).toEqual([70, 60])
  })

  it('sorts lines even when their rounded scores are close', () => {
    expect(
      sortEngineLines(
        [
          { eval: { cp: 0, mate: null }, pv: ['d2d4'] },
          { eval: { cp: 20, mate: null }, pv: ['e1e2'] },
        ],
        'w',
      ).map((line) => line.pv[0]),
    ).toEqual(['e1e2', 'd2d4'])
  })

  it('sorts Black lines by the mover perspective', () => {
    expect(
      sortEngineLines(
        [
          { eval: { cp: 280, mate: null }, pv: ['d7d5'] },
          { eval: { cp: 270, mate: null }, pv: ['e7e5'] },
        ],
        'b',
      ).map((line) => line.eval.cp),
    ).toEqual([270, 280])
  })

  it('sorts engine arrows even when the input lines are not in evaluation order', () => {
    const arrows = engineArrows(
      [
        { eval: { cp: 30, mate: null }, pv: ['d2d4'] },
        { eval: { cp: 50, mate: null }, pv: ['e2e4'] },
      ],
      'w',
    )
    expect(arrows[0]?.startSquare).toBe('e2')
  })
})
