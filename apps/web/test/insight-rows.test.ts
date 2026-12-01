import { describe, expect, it } from 'vitest'
import { INSIGHT_ROW_LIMIT, visibleInsightRows } from '../src/insight-rows'

describe('visible Insights rows', () => {
  it('shows at most six rows until expanded, then returns all rows', () => {
    const rows = Array.from({ length: 9 }, (_, index) => index)

    expect(visibleInsightRows(rows, false)).toEqual(rows.slice(0, INSIGHT_ROW_LIMIT))
    expect(visibleInsightRows(rows, true)).toEqual(rows)
  })

  it('keeps shorter lists unchanged', () => {
    const rows = ['one', 'two']

    expect(visibleInsightRows(rows, false)).toEqual(rows)
  })
})
