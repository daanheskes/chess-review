/** Small inline icons. They inherit colour from the text around them. */
import { useCallback, useEffect, useRef } from 'react'

export function BrandMark({ size = 22 }: { size?: number }) {
  // A win-chance trace that dips at one move: the yellow dot is where the game turned.
  return (
    <svg width={Math.round((size * 30) / 22)} height={size} viewBox="0 0 30 22" aria-hidden="true">
      <polyline
        points="1,6 8,7 13,5 18,17 23,11 29,12"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="18" cy="17" r="3.4" fill="var(--signal)" stroke="var(--ink)" strokeWidth="1.6" />
    </svg>
  )
}

export function GearIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3.2" />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M19.4 14.6a1.5 1.5 0 0 0 .3 1.7l.1.1a1.8 1.8 0 1 1-2.5 2.5l-.1-.1a1.5 1.5 0 0 0-1.7-.3 1.5 1.5 0 0 0-.9 1.4V20a1.8 1.8 0 1 1-3.6 0v-.1a1.5 1.5 0 0 0-1-1.4 1.5 1.5 0 0 0-1.7.3l-.1.1a1.8 1.8 0 1 1-2.5-2.5l.1-.1a1.5 1.5 0 0 0 .3-1.7 1.5 1.5 0 0 0-1.4-.9H4a1.8 1.8 0 1 1 0-3.6h.1a1.5 1.5 0 0 0 1.4-1 1.5 1.5 0 0 0-.3-1.7l-.1-.1a1.8 1.8 0 1 1 2.5-2.5l.1.1a1.5 1.5 0 0 0 1.7.3h.1a1.5 1.5 0 0 0 .9-1.4V4a1.8 1.8 0 1 1 3.6 0v.1a1.5 1.5 0 0 0 .9 1.4 1.5 1.5 0 0 0 1.7-.3l.1-.1a1.8 1.8 0 1 1 2.5 2.5l-.1.1a1.5 1.5 0 0 0-.3 1.7v.1a1.5 1.5 0 0 0 1.4.9H20a1.8 1.8 0 1 1 0 3.6h-.1a1.5 1.5 0 0 0-1.4.9Z"
      />
    </svg>
  )
}

const REPEAT_START_MS = 800
const REPEAT_FASTEST_MS = 250
const REPEAT_SPEEDUP = 0.925

export function IconButton({
  label,
  d,
  onClick,
  disabled,
  outline = false,
  small = false,
  repeat = false,
}: {
  label: string
  d: string
  onClick: () => void
  disabled: boolean
  /** Draw the path as a stroke instead of a filled shape. */
  outline?: boolean
  small?: boolean
  /** Keep firing onClick while held, starting slow and speeding up. */
  repeat?: boolean
}) {
  const latest = useRef(onClick)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    latest.current = onClick
  })
  const stop = useCallback(() => clearTimeout(timer.current), [])
  useEffect(() => stop, [stop])
  useEffect(() => {
    if (disabled) stop()
  }, [disabled, stop])

  const start = () => {
    latest.current()
    let delay = REPEAT_START_MS
    const tick = () => {
      latest.current()
      delay = Math.max(REPEAT_FASTEST_MS, delay * REPEAT_SPEEDUP)
      timer.current = setTimeout(tick, delay)
    }
    timer.current = setTimeout(tick, delay)
  }

  const holdProps = repeat
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          if (e.button !== 0 || disabled) return
          stop()
          start()
        },
        onPointerUp: stop,
        onPointerLeave: stop,
        onPointerCancel: stop,
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        // Pointer clicks already fired on press; only keyboard activation (detail 0) is left.
        onClick: (e: React.MouseEvent) => {
          if (e.detail === 0) onClick()
        },
      }
    : { onClick }

  return (
    <button
      className={`icon${small ? ' sm' : ''}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      {...holdProps}
    >
      <svg
        viewBox="0 0 24 24"
        width={small ? 16 : 20}
        height={small ? 16 : 20}
        fill={outline ? 'none' : 'currentColor'}
        stroke="currentColor"
        strokeWidth={outline ? 1.8 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={d} />
      </svg>
    </button>
  )
}
