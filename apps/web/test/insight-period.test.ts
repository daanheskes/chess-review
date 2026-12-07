import { describe, expect, it } from 'vitest'
import { inPeriod, periodBounds } from '../src/insight-period'

describe('Insights date periods', () => {
  it('includes today and the preceding calendar days, including across years', () => {
    const bounds = periodBounds('7', '', '', new Date(2026, 0, 3, 23, 30))
    expect(bounds).toEqual({ from: '2025-12-28', to: '2026-01-03' })
    expect(inPeriod('2025-12-28', bounds)).toBe(true)
    expect(inPeriod('2026-01-03', bounds)).toBe(true)
    expect(inPeriod('2025-12-27', bounds)).toBe(false)
    expect(inPeriod('2026-01-04', bounds)).toBe(false)
  })

  it('keeps undated games only without date bounds, and supports open custom ranges', () => {
    expect(inPeriod(null, periodBounds('all', '', ''))).toBe(true)
    expect(inPeriod(null, periodBounds('custom', '2026-01-01', ''))).toBe(false)
    expect(inPeriod('2026-01-01', periodBounds('custom', '2026-01-01', ''))).toBe(true)
    expect(inPeriod('2026-02-01', periodBounds('custom', '', '2026-01-31'))).toBe(false)
  })
})
