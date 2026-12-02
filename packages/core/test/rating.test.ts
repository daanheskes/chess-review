import { describe, expect, it } from 'vitest'
import { estimateRating, headerElo } from '../src'

// Expected values come from estimate_rating in reference/python.
describe('estimateRating', () => {
  it('is the performance level when no rating is known', () => {
    expect(estimateRating(30)).toBe(2720)
    expect(estimateRating(100)).toBe(1240)
    expect(estimateRating(300)).toBe(400)
    expect(estimateRating(10)).toBe(3000)
  })

  it('moves from the known rating toward the performance', () => {
    expect(estimateRating(80, 40, 1800)).toBe(1760)
    expect(estimateRating(15, 40, 1800)).toBe(1960)
    expect(estimateRating(30, 0, 1800)).toBe(2720)
  })

  it('trusts a longer game more', () => {
    expect(estimateRating(80, 80, 1800)).toBeLessThan(estimateRating(80, 40, 1800))
  })
})

describe('headerElo', () => {
  it('accepts plausible ratings only', () => {
    expect(headerElo('1850')).toBe(1850)
    expect(headerElo('?')).toBeNull()
    expect(headerElo(undefined)).toBeNull()
    expect(headerElo('0')).toBeNull()
  })
})
