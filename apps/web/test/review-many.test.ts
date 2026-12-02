import { describe, expect, it } from 'vitest'
import { ReviewService } from '../src/services/reviews'
import type { ReviewStore } from '../src/services/storage'

describe('ReviewService.startMany', () => {
  it('skips games that have no moves instead of failing', async () => {
    const store = { getReview: async () => undefined } as unknown as ReviewStore
    const service = new ReviewService({
      store,
      engine: () => Promise.reject(new Error('unused')),
      loadBook: () => Promise.reject(new Error('unused')),
      engineId: 'lite',
    })
    const empty = '[Event "x"]\n[Result "*"]\n\n*'
    await expect(service.startMany([empty, empty], 'fast' as never)).resolves.toEqual([])
  })
})
