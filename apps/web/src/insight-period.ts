export type InsightPeriod = 'all' | '7' | '14' | '30' | '60' | '90' | 'custom'

export function periodBounds(
  period: InsightPeriod,
  from: string,
  to: string,
  now: Date = new Date(),
): { from: string; to: string } {
  if (period === 'all') return { from: '', to: '' }
  if (period === 'custom') return { from, to }
  const date = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  start.setDate(start.getDate() - Number(period) + 1)
  return { from: date(start), to: date(now) }
}

export function inPeriod(date: string | null, bounds: { from: string; to: string }): boolean {
  if (!bounds.from && !bounds.to) return true
  return date !== null && (!bounds.from || date >= bounds.from) && (!bounds.to || date <= bounds.to)
}
