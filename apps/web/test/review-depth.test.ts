import { describe, expect, it } from 'vitest'
import { shouldRefreshBestLine } from '../src/services/review-depth'

describe('review best-line refresh', () => {
  it('does not start live analysis while navigating the game', () => {
    expect(shouldRefreshBestLine(true, false, false, true, 1)).toBe(false)
  })

  it('starts live analysis only for an explicitly shown missing alternative', () => {
    expect(shouldRefreshBestLine(true, false, true, true, 1)).toBe(true)
  })

  it('does not refresh inactive, exploring, complete, or identical positions', () => {
    expect(shouldRefreshBestLine(false, false, true, true, 1)).toBe(false)
    expect(shouldRefreshBestLine(true, true, true, true, 1)).toBe(false)
    expect(shouldRefreshBestLine(true, false, true, true, 2)).toBe(false)
    expect(shouldRefreshBestLine(true, false, true, false, 1)).toBe(false)
  })
})
