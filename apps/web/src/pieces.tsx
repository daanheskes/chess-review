import { useId, type ComponentProps } from 'react'
import { Chessboard, defaultPieces, type PieceRenderObject } from 'react-chessboard'

type BoardArrow = {
  startSquare: string
  endSquare: string
  color: string
  engineRank?: number
  opacity?: number
  width?: number
  headSize?: number
}

function squarePoint(square: string, orientation: 'white' | 'black') {
  const file = square.charCodeAt(0) - 97
  const rank = Number(square[1]) - 1
  const column = orientation === 'white' ? file : 7 - file
  const row = orientation === 'white' ? 7 - rank : rank
  return { x: (column + 0.5) * 100, y: (row + 0.5) * 100 }
}

function ExternalArrows({ arrows, orientation }: { arrows: BoardArrow[]; orientation: 'white' | 'black' }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 800 800"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 20,
      }}
    >
      {arrows.map((arrow, index) => {
        const from = squarePoint(arrow.startSquare, orientation)
        const to = squarePoint(arrow.endSquare, orientation)
        const dx = to.x - from.x
        const dy = to.y - from.y
        const length = Math.hypot(dx, dy)
        if (!length) return null
        const headSize = arrow.headSize ?? 1
        const headLength = 40 * headSize
        const headWidth = 20 * headSize
        const endReducer = 12.5
        const isKnight =
          (Math.abs(dx) === 100 && Math.abs(dy) === 200) || (Math.abs(dx) === 200 && Math.abs(dy) === 100)
        let pathPoints: Array<{ x: number; y: number }>
        let finalUnit: { x: number; y: number }
        if (isKnight) {
          const verticalFirst = Math.abs(dx) < Math.abs(dy)
          const corner = verticalFirst ? { x: from.x, y: to.y } : { x: to.x, y: from.y }
          const start = { x: from.x, y: from.y }
          const finalDx = to.x - corner.x
          const finalDy = to.y - corner.y
          const finalLength = Math.hypot(finalDx, finalDy)
          if (!finalLength) return null
          finalUnit = { x: finalDx / finalLength, y: finalDy / finalLength }
          const tip = {
            x: to.x - finalUnit.x * endReducer,
            y: to.y - finalUnit.y * endReducer,
          }
          pathPoints = [
            start,
            corner,
            {
              x: tip.x - finalUnit.x * headLength,
              y: tip.y - finalUnit.y * headLength,
            },
          ]
        } else {
          const ux = dx / length
          const uy = dy / length
          finalUnit = { x: ux, y: uy }
          const tip = {
            x: to.x - ux * endReducer,
            y: to.y - uy * endReducer,
          }
          pathPoints = [
            { x: from.x, y: from.y },
            {
              x: tip.x - ux * headLength,
              y: tip.y - uy * headLength,
            },
          ]
        }
        const tipPoint = {
          x: to.x - finalUnit.x * endReducer,
          y: to.y - finalUnit.y * endReducer,
        }
        const base = {
          x: tipPoint.x - finalUnit.x * headLength,
          y: tipPoint.y - finalUnit.y * headLength,
        }
        const px = -finalUnit.y
        const py = finalUnit.x
        const points = `${tipPoint.x},${tipPoint.y} ${base.x + px * headWidth},${base.y + py * headWidth} ${base.x - px * headWidth},${base.y - py * headWidth}`
        const width = arrow.width ?? 20
        return (
          <g key={`${arrow.startSquare}-${arrow.endSquare}-${index}`} opacity={arrow.opacity ?? 1}>
            <polyline
              points={pathPoints.map((point) => `${point.x},${point.y}`).join(' ')}
              fill="none"
              stroke={arrow.color}
              strokeWidth={width}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polygon points={points} fill={arrow.color} />
          </g>
        )
      })}
    </svg>
  )
}

/** Hidden boards cannot be measured for animations; each visible board also needs a unique ID. */
export function VisibleChessboard({
  active,
  options,
}: {
  active: boolean
  options: ComponentProps<typeof Chessboard>['options']
}) {
  const id = useId()
  const boardId = `board-${Array.from(id, (character) => character.codePointAt(0)!.toString(16)).join('-')}`
  const arrows = (options?.arrows ?? []) as BoardArrow[]
  const fullAlternative = (arrow: BoardArrow) =>
    arrow.engineRank === 1 && (arrow.headSize ?? 1) === 1 && (arrow.width ?? 20) === 20
  const nativeArrows = arrows
    .filter((arrow) => arrow.engineRank !== 1 || fullAlternative(arrow))
    .map(({ startSquare, endSquare, color }) => ({ startSquare, endSquare, color }))
  const alternativeArrows = arrows.filter((arrow) => arrow.engineRank === 1 && !fullAlternative(arrow))
  const orientation = options?.boardOrientation ?? 'white'
  return active ? (
    <div style={{ position: 'relative', width: '100%', aspectRatio: '1' }}>
      <Chessboard options={{ ...options, id: boardId, arrows: nativeArrows }} />
      {alternativeArrows.length > 0 && (
        <ExternalArrows arrows={alternativeArrows} orientation={orientation} />
      )}
    </div>
  ) : null
}

export const PIECE_NAMES: Record<string, string> = {
  K: 'king',
  Q: 'queen',
  R: 'rook',
  B: 'bishop',
  N: 'knight',
  P: 'pawn',
}

/** The default pieces, each named ("White knight, f3") so a screen reader can tell what it would drag. */
export const NAMED_PIECES: PieceRenderObject = Object.fromEntries(
  Object.entries(defaultPieces).map(([code, draw]) => [
    code,
    (props) => (
      <div
        role="img"
        aria-label={`${code[0] === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[code[1]!]}${props?.square ? `, ${props.square}` : ''}`}
        style={{ width: '100%', height: '100%' }}
      >
        {draw(props)}
      </div>
    ),
  ]),
)

/** Pieces slide between moves unless the user asked the system for less motion. */
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export const isLight = (sq: string) => (sq.charCodeAt(0) - 97 + Number(sq[1]) - 1) % 2 === 1
