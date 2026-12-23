export function scheduleStart(delayMs: number, start: () => void): () => void {
  const timer = setTimeout(start, delayMs)
  return () => clearTimeout(timer)
}
