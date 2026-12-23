import { describe, expect, it, vi } from 'vitest'
import { scheduleStart } from '../src/async-start'

describe('scheduleStart', () => {
  it('starts work only after the requested delay', () => {
    vi.useFakeTimers()
    const start = vi.fn()
    scheduleStart(200, start)

    vi.advanceTimersByTime(199)
    expect(start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(start).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })

  it('can cancel work that has not started', () => {
    vi.useFakeTimers()
    const start = vi.fn()
    const cancel = scheduleStart(200, start)

    cancel()
    vi.advanceTimersByTime(200)
    expect(start).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})
