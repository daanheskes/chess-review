import { describe, expect, it } from 'vitest'
import {
  DEFAULT_OPENING_FREE_SETTINGS,
  readOpeningFreeSettings,
  writeOpeningFreeSettings,
} from '../src/opening-free-settings'

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size
    },
  }
}

describe('opening free mode settings', () => {
  it('remembers settings between reads and ignores unsupported rating groups', () => {
    const storage = memoryStorage()
    const settings = {
      ...DEFAULT_OPENING_FREE_SETTINGS,
      freeMode: true,
      freeRatings: [1000, 1600],
      showMoveBadges: true,
      showEvaluationBar: true,
      showBestMove: true,
    }

    writeOpeningFreeSettings(settings, storage)

    expect(readOpeningFreeSettings(storage)).toEqual(settings)
    storage.setItem('chessreview.opening-free-settings', JSON.stringify({ freeRatings: [1600, 1234] }))
    expect(readOpeningFreeSettings(storage).freeRatings).toEqual([1600])
  })

  it('falls back to defaults for malformed stored data', () => {
    const storage = memoryStorage()
    storage.setItem('chessreview.opening-free-settings', '{')

    expect(readOpeningFreeSettings(storage)).toEqual(DEFAULT_OPENING_FREE_SETTINGS)
  })
})
