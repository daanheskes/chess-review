export const INSIGHT_ROW_LIMIT = 6

export function visibleInsightRows<T>(rows: readonly T[], expanded: boolean): readonly T[] {
  return expanded ? rows : rows.slice(0, INSIGHT_ROW_LIMIT)
}
