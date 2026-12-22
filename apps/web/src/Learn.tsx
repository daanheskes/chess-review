import {
  PRESETS,
  checkStatus,
  loadBook,
  sanOf,
  settingsFor,
  terminal,
  winPercent,
  type Label,
} from '@chessreview/core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppHeader } from './AppHeader'
import { EvalBar } from './EvalBar'
import { explore, fenOf, lineMoves, liveEngineArrows, play, sortEngineLines, targets } from './explore'
import { useAsync, useLiveEval } from './hooks'
import { evalText } from './labels'
import { LegalMoveMarker, SQUARE_MARK_COLOR } from './LegalMoveMarker'
import {
  CopyOpeningPgn,
  OpeningTrainingMoveTable,
  OpeningTrainingReview,
  PieceMoveBadge,
  StockfishMoveBadge,
  evaluateOpeningMoveLabels,
  type OpeningAttemptError,
  type OpeningTrainingMoveEntry,
} from './OpeningTrainingReview'
import {
  curatedOpeningDescriptions,
  curatedOpeningIds,
  firstOpeningPiece,
  findOpeningVariation,
  groupLinesByName,
  openingGame,
  openingGroups,
  openingLines,
  openingLineSlug,
  openingProfiles,
  openingSlug,
  firstOpeningPieceExample,
  recommendedGroups,
  searchOpeningGroups,
  type OpeningLine,
} from './opening-lines'
import { isLight, NAMED_PIECES, PIECE_NAMES, reducedMotion, VisibleChessboard } from './pieces'
import {
  readOpeningFreeSettings,
  writeOpeningFreeSettings,
  type OpeningFreeSettings,
} from './opening-free-settings'
import { BOARDS, usePrefs } from './prefs'
import {
  advanceOpeningLevel,
  openingAttemptLabel,
  openingMoveDecision,
  openingMoveLoss,
  openingTrainingPgn,
  requiredOpeningMoves,
  shouldEvaluateOpeningPosition,
  shouldShowOpeningEngineLines,
  type OpeningTrainingLevel,
} from './opening-training'
import {
  beginLichessLogin,
  clearLichessToken,
  fetchOpeningMove,
  getLiveAnalysis,
  getLichessToken,
  LichessExplorerError,
  OPENING_RATING_GROUPS,
  ratingGroupForLevel,
  type ExplorerLevel,
} from './services'
import { ENGINE_ID } from './services/engine'
import { Segmented } from './Segmented'

type Side = 'w' | 'b'
type SideFilter = Side | 'all'
type OpeningDisplayMode = 'card' | 'list'
type LevelFilter = 'Any level' | 'Beginner' | 'Club' | 'Expert'
type StyleFilter = 'Any style' | 'Solid' | 'Aggressive'
type Saved = { id: string; side: Side }
type Progress = Saved & { correct: number; total: number }
type Completion = Saved & { done: number; total: number }
type TrainingLevel = OpeningTrainingLevel
type OpeningMove = ReturnType<typeof openingGame>['moves'][number] & { engine?: boolean }
type LevelStats = { highestLevel: TrainingLevel; attempts: number; errors: number }
type LevelProgress = Saved & { level: TrainingLevel; mastered: boolean; stats?: LevelStats }
function openingLevelName(level: TrainingLevel): string {
  return level === 11 ? 'IM Level' : level === 12 ? 'GM Level' : `Level ${level}`
}

const LEVEL_ORDER = { Beginner: 0, Club: 1, Expert: 2 } as const
const STYLE_ORDER = { Solid: 0, Aggressive: 1 } as const
const LEVEL_OPTIONS = ['Any level', 'Beginner', 'Club', 'Expert'] as const
const STYLE_OPTIONS = ['Any style', 'Solid', 'Aggressive'] as const
const STARTER_OPENINGS = [
  { name: 'London System', side: 'w', label: 'White' },
  { name: 'Caro-Kann Defense', side: 'b', label: 'Black · vs 1.e4' },
  { name: "King's Indian Defense", side: 'b', label: 'Black · vs 1.d4' },
] as const
const REPERTOIRE_KEY = 'chessreview.opening-repertoire'
const PROGRESS_KEY = 'chessreview.opening-progress'
const COMPLETION_KEY = 'chessreview.opening-completion'
const LEVEL_KEY = 'chessreview.opening-levels'
const START_POSITION_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const PLAYBACK_DELAY = 1200
const OPPONENT_DELAY = 650
const WRONG_MOVE_DELAY = 1000
const ENGINE_WRONG_MOVE_DELAY = 300
const OPENING_RATINGS = Object.values(OPENING_RATING_GROUPS)

function openingRatingGroupName(rating: number): string {
  if (rating === 0) return '0–999'
  if (rating === 2500) return '2500+'
  return `${rating}–${rating + (rating === 2200 ? 299 : 199)}`
}

function waitForDelay(duration: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false)
  return new Promise((resolve) => {
    const finish = (ready: boolean) => {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      resolve(ready)
    }
    const abort = () => finish(false)
    const timer = window.setTimeout(() => finish(true), duration)
    signal.addEventListener('abort', abort, { once: true })
  })
}
const openingNamesById = new Map(
  openingGroups.flatMap((group) => group.lines.map((line) => [line.id, group.name] as const)),
)

function sameOpening(first: Saved, second: Saved): boolean {
  return (
    first.side === second.side &&
    (openingNamesById.get(first.id) ?? first.id) === (openingNamesById.get(second.id) ?? second.id)
  )
}

function openingUrl(name: string, side: Side, line?: OpeningLine): string {
  return `/openings/${openingSlug(name)}${line ? `/${openingLineSlug(line)}` : ''}?side=${side}`
}

function catalogOpeningSide(name: string): Side {
  if (recommendedGroups.b.some((opening) => opening === name)) return 'b'
  if (recommendedGroups.w.some((opening) => opening === name)) return 'w'
  if (name === "King's Indian Attack") return 'w'
  return /\b(defen[cs]e|indian|declined|countergambit)\b/i.test(name) ? 'b' : 'w'
}

function practiceUrl(side: Side): string {
  return `/openings/practice?side=${side}`
}

const PRACTICE_LINE: OpeningLine = {
  id: 'practice-without-opening',
  eco: '',
  name: 'Practice without opening',
  pgn: '',
  types: [],
}

function readRepertoire(): { saved: Saved[]; error: string | null } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(REPERTOIRE_KEY) ?? '[]')
    if (
      !Array.isArray(raw) ||
      !raw.every(
        (item: unknown) =>
          typeof item === 'object' &&
          item !== null &&
          'id' in item &&
          typeof item.id === 'string' &&
          'side' in item &&
          (item.side === 'w' || item.side === 'b'),
      )
    )
      throw new Error('Invalid repertoire')
    const saved: Saved[] = []
    for (const entry of raw as Saved[]) {
      if (!saved.some((existing) => sameOpening(existing, entry))) saved.push(entry)
    }
    return { saved, error: null }
  } catch {
    return { saved: [], error: 'Could not read your repertoire. Reload the page before making changes.' }
  }
}

function readProgress(): { entries: Progress[]; error: string | null } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? '[]')
    if (
      !Array.isArray(raw) ||
      !raw.every(
        (item: unknown) =>
          typeof item === 'object' &&
          item !== null &&
          'id' in item &&
          typeof item.id === 'string' &&
          'side' in item &&
          (item.side === 'w' || item.side === 'b') &&
          'correct' in item &&
          typeof item.correct === 'number' &&
          Number.isInteger(item.correct) &&
          'total' in item &&
          typeof item.total === 'number' &&
          Number.isInteger(item.total) &&
          item.total > 0 &&
          item.correct >= 0 &&
          item.correct <= item.total,
      )
    )
      throw new Error('Invalid opening progress')
    return { entries: raw as Progress[], error: null }
  } catch {
    return { entries: [], error: 'Could not read your practice progress. Reload the page to save progress.' }
  }
}

function readCompletion(): { entries: Completion[]; error: string | null } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(COMPLETION_KEY) ?? '[]')
    if (
      !Array.isArray(raw) ||
      !raw.every(
        (item: unknown) =>
          typeof item === 'object' &&
          item !== null &&
          'id' in item &&
          typeof item.id === 'string' &&
          'side' in item &&
          (item.side === 'w' || item.side === 'b') &&
          'done' in item &&
          typeof item.done === 'number' &&
          Number.isInteger(item.done) &&
          'total' in item &&
          typeof item.total === 'number' &&
          Number.isInteger(item.total) &&
          item.total > 0 &&
          item.done >= 0 &&
          item.done <= item.total,
      )
    )
      throw new Error('Invalid opening completion')
    return { entries: raw as Completion[], error: null }
  } catch {
    return { entries: [], error: 'Could not read your opening progress. Reload the page before practicing.' }
  }
}

function readLevels(): { entries: LevelProgress[]; error: string | null } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LEVEL_KEY) ?? '[]')
    if (
      !Array.isArray(raw) ||
      !raw.every(
        (item: unknown) =>
          typeof item === 'object' &&
          item !== null &&
          'id' in item &&
          typeof item.id === 'string' &&
          'side' in item &&
          (item.side === 'w' || item.side === 'b') &&
          'level' in item &&
          typeof item.level === 'number' &&
          Number.isInteger(item.level) &&
          item.level >= 0 &&
          item.level <= 12 &&
          'mastered' in item &&
          typeof item.mastered === 'boolean' &&
          (!item.mastered || item.level === 3 || item.level === 12) &&
          (!('stats' in item) ||
            (typeof item.stats === 'object' &&
              item.stats !== null &&
              'highestLevel' in item.stats &&
              typeof item.stats.highestLevel === 'number' &&
              Number.isInteger(item.stats.highestLevel) &&
              item.stats.highestLevel >= item.level &&
              item.stats.highestLevel <= 12 &&
              'attempts' in item.stats &&
              typeof item.stats.attempts === 'number' &&
              Number.isSafeInteger(item.stats.attempts) &&
              item.stats.attempts >= 0 &&
              'errors' in item.stats &&
              typeof item.stats.errors === 'number' &&
              Number.isSafeInteger(item.stats.errors) &&
              item.stats.errors >= 0)),
      )
    )
      throw new Error('Invalid opening levels')
    const entries = (raw as LevelProgress[]).map((entry) =>
      entry.level === 3 && entry.mastered ? { ...entry, level: 4 as const, mastered: false } : entry,
    )
    return { entries, error: null }
  } catch {
    return { entries: [], error: 'Could not read your training levels. Reload the page before practicing.' }
  }
}

export function LearnPage({ route, navigate }: { route: string; navigate: (path: string) => void }) {
  const [repertoire, setRepertoire] = useState(readRepertoire)
  const [repertoireOpen, setRepertoireOpen] = useState(false)
  const [pendingRemoval, setPendingRemoval] = useState<(Saved & { name: string }) | null>(null)
  const [progress, setProgress] = useState(readProgress)
  const [completion, setCompletion] = useState(readCompletion)
  const [levels, setLevels] = useState(readLevels)
  const [sideFilter, setSideFilter] = useState<SideFilter>('all')
  const [level, setLevel] = useState<LevelFilter>('Any level')
  const [style, setStyle] = useState<StyleFilter>('Any style')
  const [openingSearch, setOpeningSearch] = useState('')
  const [openingDisplayMode, setOpeningDisplayMode] = useState<OpeningDisplayMode>('card')
  const hasFilters = sideFilter !== 'all' || level !== 'Any level' || style !== 'Any style'
  const segments = route.split('/').slice(2)
  const query = location.search.slice(1)
  const practiceWithoutOpening = segments[0] === 'practice' && segments.length === 1
  const allOpenings = segments[0] === 'all-openings' && segments.length === 1
  const group =
    segments[0] && !practiceWithoutOpening
      ? openingGroups.find((item) => openingSlug(item.name) === segments[0])
      : undefined
  const selected = segments[1]
    ? group?.lines.find((line) => openingLineSlug(line) === segments[1])
    : undefined
  const invalidRoute =
    !practiceWithoutOpening &&
    !allOpenings &&
    !!segments[0] &&
    (!group || (!!segments[1] && !selected) || segments.length > 2)
  const requestedSide = new URLSearchParams(query).get('side')
  const side: Side =
    requestedSide === 'w' || requestedSide === 'b'
      ? requestedSide
      : group && recommendedGroups.b.some((name) => name === group.name)
        ? 'b'
        : 'w'
  const recommendations = (['w', 'b'] as const).flatMap((color) =>
    recommendedGroups[color].map((name) => ({
      group: openingGroups.find((item) => item.name === name)!,
      side: color,
    })),
  )
  const missingStarter = STARTER_OPENINGS.filter(
    (starter) =>
      !repertoire.saved.some((entry) => {
        return entry.side === starter.side && openingNamesById.get(entry.id) === starter.name
      }),
  )
  const matches = recommendations
    .filter(
      (item) =>
        (sideFilter === 'all' || sideFilter === item.side) &&
        (level === 'Any level' || openingProfiles[item.group.name]!.level === level) &&
        (style === 'Any style' || openingProfiles[item.group.name]!.style === style),
    )
    .sort((a, b) => {
      const first = openingProfiles[a.group.name]!
      const second = openingProfiles[b.group.name]!
      return (
        LEVEL_ORDER[first.level] - LEVEL_ORDER[second.level] ||
        STYLE_ORDER[first.style] - STYLE_ORDER[second.style]
      )
    })
  const allOpeningCards = useMemo(() => {
    if (!allOpenings) return []
    return openingGroups.map((group) => {
      const side = catalogOpeningSide(group.name)
      const profile = openingProfiles[group.name]!
      return {
        group,
        side,
        profile,
        level: profile.level,
        style: profile.style,
        example: firstOpeningPieceExample(group.name, side),
      }
    })
  }, [allOpenings])
  const searchedOpenings = useMemo(() => new Set(searchOpeningGroups(openingSearch)), [openingSearch])
  const allOpeningMatches = allOpeningCards.filter(
    ({ group: item, side: cardSide, level: cardLevel, style: cardStyle }) =>
      searchedOpenings.has(item) &&
      (sideFilter === 'all' || sideFilter === cardSide) &&
      (level === 'Any level' || level === cardLevel) &&
      (style === 'Any style' || style === cardStyle),
  )
  const lines = group?.displayLines ?? []
  const baseLine = lines[0]?.name === group?.name ? lines[0] : undefined
  const lineGroups = [
    ...(baseLine ? [[baseLine]] : []),
    ...groupLinesByName(baseLine ? lines.slice(1) : lines),
  ]

  useEffect(() => {
    document.title = `${allOpenings ? 'All openings' : (selected?.name ?? group?.name ?? 'Openings')} · chessreview`
  }, [allOpenings, group, selected])

  const saveRepertoire = (next: Saved[]) => {
    if (repertoire.error) return
    try {
      localStorage.setItem(REPERTOIRE_KEY, JSON.stringify(next))
      setRepertoire({ saved: next, error: null })
    } catch {
      setRepertoire({
        saved: repertoire.saved,
        error: 'Could not save your repertoire. Check browser storage.',
      })
    }
  }

  const toggleSaved = (id: string, savedSide: Side) => {
    const exists = repertoire.saved.find((entry) => sameOpening(entry, { id, side: savedSide }))
    if (exists) {
      const line = openingLines.find((item) => item.id === id)!
      setPendingRemoval({ ...exists, name: line.name.split(/[:,]/, 1)[0]!.trim() })
    } else {
      saveRepertoire([...repertoire.saved, { id, side: savedSide }])
    }
  }

  const recordPractice = (id: string, practiceSide: Side, correct: number, total: number) => {
    if (progress.error) return
    const entries = [
      ...progress.entries.filter((entry) => entry.id !== id || entry.side !== practiceSide),
      { id, side: practiceSide, correct, total },
    ]
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(entries))
      setProgress({ entries, error: null })
    } catch {
      setProgress({
        entries: progress.entries,
        error: 'Could not save your practice progress. Check browser storage.',
      })
    }
  }

  const recordCompletion = (id: string, practiceSide: Side, done: number, total: number) => {
    if (completion.error || total === 0) return
    const previous = completion.entries.find((entry) => entry.id === id && entry.side === practiceSide)
    if (previous && previous.done >= done && previous.total === total) return
    const entries = [
      ...completion.entries.filter((entry) => entry.id !== id || entry.side !== practiceSide),
      { id, side: practiceSide, done, total },
    ]
    try {
      localStorage.setItem(COMPLETION_KEY, JSON.stringify(entries))
      setCompletion({ entries, error: null })
    } catch {
      setCompletion({
        entries: completion.entries,
        error: 'Could not save your opening progress. Check browser storage.',
      })
    }
  }

  const recordLevel = (
    id: string,
    practiceSide: Side,
    nextLevel: TrainingLevel,
    mastered: boolean,
    attemptErrors?: number,
    attemptCompleted = true,
  ) => {
    if (levels.error) return false
    const previous = levels.entries.find((entry) => entry.id === id && entry.side === practiceSide)
    const stats: LevelStats = {
      highestLevel: Math.max(
        previous?.stats?.highestLevel ?? previous?.level ?? 0,
        nextLevel,
      ) as TrainingLevel,
      attempts: (previous?.stats?.attempts ?? 0) + (attemptErrors === undefined || !attemptCompleted ? 0 : 1),
      errors: (previous?.stats?.errors ?? 0) + (attemptErrors ?? 0),
    }
    const entries = [
      ...levels.entries.filter((entry) => entry.id !== id || entry.side !== practiceSide),
      { id, side: practiceSide, level: nextLevel, mastered, stats },
    ]
    try {
      localStorage.setItem(LEVEL_KEY, JSON.stringify(entries))
      setLevels({ entries, error: null })
      return true
    } catch {
      setLevels({
        entries: levels.entries,
        error: 'Could not save your training level. Check browser storage.',
      })
      return false
    }
  }

  return (
    <>
      <AppHeader active="openings" />
      <main className="page learn">
        {(group && !invalidRoute) || allOpenings ? (
          <nav className="learn-breadcrumbs" aria-label="Breadcrumb">
            <a href="/openings">Openings</a>
            <span aria-hidden="true">/</span>
            {allOpenings ? (
              <span aria-current="page">All openings</span>
            ) : selected && group ? (
              <>
                <a href={openingUrl(group.name, side)}>{group.name}</a>
                <span aria-hidden="true">/</span>
                <span aria-current="page">{selected.name}</span>
              </>
            ) : group ? (
              <span aria-current="page">{group.name}</span>
            ) : null}
          </nav>
        ) : null}
        <div className="insights-head">
          <div className="learn-title">
            <h1>
              {allOpenings
                ? 'All openings'
                : (selected?.name ??
                  group?.name ??
                  (practiceWithoutOpening ? 'Practice without opening' : 'Openings'))}
            </h1>
            {group && !selected && !invalidRoute && (
              <RepertoireStar
                name={group.name}
                side={side}
                saved={repertoire.saved.some((entry) => sameOpening(entry, { id: group.lines[0]!.id, side }))}
                disabled={!!repertoire.error}
                onClick={() => toggleSaved(group.lines[0]!.id, side)}
              />
            )}
          </div>
        </div>
        {repertoire.error && (
          <p className="error" role="alert">
            {repertoire.error}
          </p>
        )}
        {progress.error && (
          <p className="error" role="alert">
            {progress.error}
          </p>
        )}
        {completion.error && (
          <p className="error" role="alert">
            {completion.error}
          </p>
        )}
        {levels.error && (
          <p className="error" role="alert">
            {levels.error}
          </p>
        )}
        {!segments[0] && (
          <section className="learn-repertoire" aria-label="My repertoire">
            <h2>
              <button
                type="button"
                className="learn-repertoire-toggle"
                aria-expanded={repertoireOpen}
                aria-controls="repertoire-content"
                onClick={() => setRepertoireOpen((open) => !open)}
              >
                My repertoire
                {!repertoire.error && (
                  <span
                    className="pill"
                    aria-label={`${repertoire.saved.length} saved opening${repertoire.saved.length === 1 ? '' : 's'}`}
                  >
                    {repertoire.saved.length}
                  </span>
                )}
                <span className="learn-repertoire-action" aria-hidden="true">
                  {repertoireOpen ? 'Hide' : 'Show'}
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor">
                    <path d={repertoireOpen ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} strokeWidth="2" />
                  </svg>
                </span>
              </button>
            </h2>
            <div id="repertoire-content" hidden={!repertoireOpen}>
              {repertoire.saved.length === 0 ? (
                <p className="muted">Add openings to your repertoire to see them here.</p>
              ) : (
                <>
                  <div className="learn-cards learn-repertoire-cards">
                    {repertoire.saved.map((entry) => {
                      const line = openingLines.find((item) => item.id === entry.id)
                      if (!line)
                        return (
                          <p key={`${entry.side}|${entry.id}`}>A saved opening is no longer available.</p>
                        )
                      const result = [...progress.entries].reverse().find((item) => sameOpening(item, entry))
                      const groupName = line.name.split(/[:,]/, 1)[0]!.trim()
                      const recommended = Object.values(recommendedGroups).some((names) =>
                        names.some((name) => name === groupName),
                      )
                      const pieceMove = recommended
                        ? firstOpeningPiece(groupName, entry.side).move
                        : openingGame(line).moves.find(
                            (move) => move.color === entry.side && /^[KQRBN]/.test(move.san),
                          )
                      return (
                        <article
                          className="learn-card learn-card-compact learn-opening-card"
                          key={`${entry.side}|${entry.id}`}
                        >
                          <div className="learn-card-heading">
                            {pieceMove && <OpeningPieceIcon move={pieceMove.san} side={entry.side} />}
                            <strong>{groupName}</strong>
                            <RepertoireStar
                              name={groupName}
                              side={entry.side}
                              saved
                              disabled={!!repertoire.error}
                              onClick={() => toggleSaved(line.id, entry.side)}
                            />
                          </div>
                          <div className="learn-card-tags">
                            <OpeningMoveBadge line={line} side={entry.side} />
                          </div>
                          <p className="learn-card-progress">
                            {entry.side === 'w' ? 'White' : 'Black'} ·{' '}
                            {result
                              ? `${Math.round((result.correct / result.total) * 100)}% first try (${result.correct}/${result.total})`
                              : 'Not practiced yet'}
                          </p>
                          <button
                            type="button"
                            className="cta"
                            aria-label={`Train ${groupName} as ${entry.side === 'w' ? 'White' : 'Black'}`}
                            onClick={() => {
                              navigate(openingUrl(groupName, entry.side))
                            }}
                          >
                            Train
                          </button>
                        </article>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          </section>
        )}
        {pendingRemoval && (
          <RemoveOpeningDialog
            opening={pendingRemoval}
            onClose={() => setPendingRemoval(null)}
            onConfirm={() =>
              saveRepertoire(
                repertoire.saved.filter(
                  (entry) => entry.id !== pendingRemoval.id || entry.side !== pendingRemoval.side,
                ),
              )
            }
          />
        )}
        {practiceWithoutOpening ? (
          <section className="learn-details" aria-label="Practice without opening">
            <p className="muted">Play freely from the starting position, without required opening moves.</p>
            <div className="learn-actions">
              <Segmented
                label="Play as"
                value={side}
                options={[
                  { value: 'w', label: 'White' },
                  { value: 'b', label: 'Black' },
                ]}
                onChange={(value) => navigate(practiceUrl(value))}
              />
            </div>
            <OpeningBoard
              key={`practice-without-opening|${side}`}
              line={PRACTICE_LINE}
              side={side}
              level={levels.entries.find((entry) => entry.id === PRACTICE_LINE.id && entry.side === side)}
              levelError={false}
              freePracticeOnly
              onLevelChange={recordLevel}
              onComplete={() => {}}
              onAdvance={() => {}}
            />
          </section>
        ) : invalidRoute ? (
          <p role="alert">
            This opening or line could not be found. <a href="/openings">Back to openings</a>
          </p>
        ) : group && !selected ? (
          <section aria-label="Opening variations">
            {openingProfiles[group.name] && (
              <p className="muted">{openingProfiles[group.name]!.description}</p>
            )}
            <div className="learn-picker">
              <span>Play as</span>
              <Segmented
                label="Play as"
                value={side}
                options={[
                  { value: 'w', label: 'White' },
                  { value: 'b', label: 'Black' },
                ]}
                onChange={(value) => {
                  navigate(openingUrl(group.name, value))
                }}
              />
            </div>
            <p className="muted">
              {lines.length} {lines.length === 1 ? 'line' : 'lines'}
              {lineGroups.length !== lines.length && ` · ${lineGroups.length} cards`}
            </p>
            <div className="learn-cards learn-line-cards" aria-label="Opening lines">
              {lines.length === 0 && <p className="muted">No lines are available for this opening yet.</p>}
              {lineGroups.map((sameName) => {
                const line = sameName[0]!
                const openingMoves = line === baseLine
                const main = !openingMoves && curatedOpeningIds.has(line.id)
                const lineProgress = (item: OpeningLine) => {
                  const completed = progress.entries.some(
                    (entry) => entry.id === item.id && entry.side === side,
                  )
                  const entry = completion.entries.find(
                    (entry) => entry.id === item.id && entry.side === side,
                  )
                  return completed ? 100 : entry ? Math.round((entry.done / entry.total) * 100) : 0
                }
                const percent = lineProgress(line)
                return (
                  <article className="learn-card learn-line-card" key={line.id}>
                    <h2>{openingMoves ? 'Opening moves' : main ? 'Main line' : line.name}</h2>
                    {main && (
                      <>
                        <strong>{line.name}</strong>
                        <p className="muted">
                          A selected main-line variation; other variations have their own main lines.
                        </p>
                      </>
                    )}
                    <p className="learn-card-description">
                      {openingMoves
                        ? `These moves define the ${group.name}${
                            openingGame(line).moves.length > 2
                              ? '; other move orders may also be possible.'
                              : '.'
                          }`
                        : (curatedOpeningDescriptions.get(line.id) ??
                          'An explanation is not available for this line yet.')}
                    </p>
                    <p className="muted">
                      {line.eco}
                      {line.types.length > 0 && ` · ${line.types.join(', ')}`}
                    </p>
                    <LinePreview line={line} side={side} percent={percent} groupName={group.name} />
                    {sameName.length > 1 && (
                      <details className="learn-line-alternatives">
                        <summary>
                          {sameName.length - 1} more{' '}
                          {sameName.length === 2 ? 'continuation' : 'continuations'}
                        </summary>
                        {sameName.slice(1).map((alternative) => {
                          const alternativePercent = lineProgress(alternative)
                          return (
                            <div className="learn-line-alternative" key={alternative.id}>
                              <LinePreview
                                line={alternative}
                                side={side}
                                percent={alternativePercent}
                                groupName={group.name}
                                alternative
                              />
                            </div>
                          )
                        })}
                      </details>
                    )}
                  </article>
                )
              })}
            </div>
          </section>
        ) : allOpenings ? (
          <section aria-label="All openings catalogue">
            <label className="learn-all-search">
              Search all openings
              <input
                type="search"
                value={openingSearch}
                onChange={(event) => setOpeningSearch(event.target.value)}
                placeholder="Name, variation or ECO code"
              />
            </label>
            <p className="muted">Study levels are indicative recommendations, not player ratings.</p>
            <div className="learn-filters">
              <div>
                <span>Play as</span>
                <Segmented
                  label="Filter by side"
                  value={sideFilter}
                  options={[
                    { value: 'all', label: 'All' },
                    { value: 'w', label: 'White' },
                    { value: 'b', label: 'Black' },
                  ]}
                  onChange={setSideFilter}
                />
              </div>
              <label>
                Level
                <select value={level} onChange={(event) => setLevel(event.target.value as LevelFilter)}>
                  {LEVEL_OPTIONS.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                Style
                <select value={style} onChange={(event) => setStyle(event.target.value as StyleFilter)}>
                  {STYLE_OPTIONS.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="learn-all-toolbar">
              <p className="learn-filter-summary" role="status">
                Showing {allOpeningMatches.length} of {allOpeningCards.length} openings
              </p>
              <div className="learn-view-toggle" role="group" aria-label="Opening display mode">
                <button
                  type="button"
                  aria-label="Card view"
                  aria-pressed={openingDisplayMode === 'card'}
                  title="Card view"
                  onClick={() => setOpeningDisplayMode('card')}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                    <rect x="3" y="3" width="8" height="8" rx="1" />
                    <rect x="13" y="3" width="8" height="8" rx="1" />
                    <rect x="3" y="13" width="8" height="8" rx="1" />
                    <rect x="13" y="13" width="8" height="8" rx="1" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="List view"
                  aria-pressed={openingDisplayMode === 'list'}
                  title="List view"
                  onClick={() => setOpeningDisplayMode('list')}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
                    <path d="M9 5h12M9 12h12M9 19h12" />
                    <circle cx="4" cy="5" r="1" />
                    <circle cx="4" cy="12" r="1" />
                    <circle cx="4" cy="19" r="1" />
                  </svg>
                </button>
              </div>
            </div>
            {allOpeningMatches.length === 0 ? (
              <p className="learn-empty">No openings match the selected filters and search.</p>
            ) : openingDisplayMode === 'card' ? (
              <div className="learn-cards learn-all-opening-cards" aria-label="All openings">
                {allOpeningMatches.map((opening) => {
                  const { group: item, side: cardSide, profile, example } = opening
                  const line = item.lines[0]!
                  const count = item.displayLines.length
                  const saved = repertoire.saved.some((entry) =>
                    sameOpening(entry, { id: line.id, side: cardSide }),
                  )
                  return (
                    <article className="learn-card learn-opening-card" key={item.name}>
                      <span className="learn-card-heading">
                        <OpeningPieceIcon move={example.move.san} side={example.move.color} />
                        <strong>{item.name}</strong>
                        <RepertoireStar
                          name={item.name}
                          side={cardSide}
                          saved={saved}
                          disabled={!!repertoire.error}
                          onClick={() => toggleSaved(line.id, cardSide)}
                        />
                      </span>
                      <span className="learn-card-tags">
                        <OpeningMoveBadge line={line} side={cardSide} />
                        <span>{opening.level}</span>
                        <span>{opening.style}</span>
                        <span>
                          {count} {count === 1 ? 'line' : 'lines'}
                        </span>
                      </span>
                      <span className="learn-card-description">{profile.description}</span>
                      <button
                        type="button"
                        className="cta"
                        onClick={() => navigate(openingUrl(item.name, cardSide))}
                      >
                        Train
                      </button>
                    </article>
                  )
                })}
              </div>
            ) : (
              <ul className="learn-all-openings-list" aria-label="All openings">
                {allOpeningMatches.map(({ group: item, side: cardSide, level, style }) => {
                  return (
                    <li key={item.name}>
                      <a href={openingUrl(item.name, cardSide)}>
                        <span>{item.name}</span>
                        <small>
                          {level} · {style} · {item.lines.length} {item.lines.length === 1 ? 'line' : 'lines'}
                        </small>
                      </a>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        ) : !group && !practiceWithoutOpening ? (
          <>
            {repertoire.saved.length === 0 && (
              <section className="learn-starter" aria-labelledby="starter-title">
                <h2 id="starter-title">New to openings?</h2>
                <p className="muted">
                  Use our recommended starter repertoire: a setup for White and a defense against each common
                  first move.
                </p>
                <ul>
                  {STARTER_OPENINGS.map((opening) => (
                    <li key={opening.name}>
                      <strong>{opening.name}</strong>
                      <span>{opening.label}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  className="cta"
                  disabled={!!repertoire.error || missingStarter.length === 0}
                  onClick={() =>
                    saveRepertoire([
                      ...repertoire.saved,
                      ...missingStarter.map((opening) => ({
                        id: recommendations.find(
                          (item) => item.group.name === opening.name && item.side === opening.side,
                        )!.group.lines[0]!.id,
                        side: opening.side,
                      })),
                    ])
                  }
                >
                  {missingStarter.length === 0 ? 'Starter repertoire added' : 'Add starter repertoire'}
                </button>
              </section>
            )}
            <div className="learn-filters">
              <div>
                <span>Play as</span>
                <Segmented
                  label="Filter by side"
                  value={sideFilter}
                  options={[
                    { value: 'all', label: 'All' },
                    { value: 'w', label: 'White' },
                    { value: 'b', label: 'Black' },
                  ]}
                  onChange={setSideFilter}
                />
              </div>
              <label>
                Level
                <select value={level} onChange={(event) => setLevel(event.target.value as LevelFilter)}>
                  {LEVEL_OPTIONS.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label>
                Style
                <select value={style} onChange={(event) => setStyle(event.target.value as StyleFilter)}>
                  {STYLE_OPTIONS.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="learn-list-heading">
              <h2>
                {sideFilter === 'all'
                  ? 'All openings'
                  : `Openings for ${sideFilter === 'w' ? 'White' : 'Black'}`}
              </h2>
              <div className="learn-list-actions">
                <a className="secondary" href="/openings/all-openings">
                  Browse all openings
                </a>
                <button type="button" className="cta" onClick={() => navigate(practiceUrl('w'))}>
                  Practice without opening
                </button>
              </div>
            </div>
            <div className="learn-filter-summary">
              <span>
                Showing {matches.length} of {recommendations.length}
              </span>
              {hasFilters && (
                <>
                  <span className="learn-active-filters" role="group" aria-label="Active filters">
                    {sideFilter !== 'all' && (
                      <span className="pill">Side: {sideFilter === 'w' ? 'White' : 'Black'}</span>
                    )}
                    {level !== 'Any level' && <span className="pill">Level: {level}</span>}
                    {style !== 'Any style' && <span className="pill">Style: {style}</span>}
                  </span>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setSideFilter('all')
                      setLevel('Any level')
                      setStyle('Any style')
                    }}
                  >
                    × Reset
                  </button>
                </>
              )}
            </div>
            <div className="learn-cards" aria-label="Openings">
              {matches.length === 0 && (
                <p className="learn-empty" role="status">
                  No openings for the selected filters. Try changing or resetting them.
                </p>
              )}
              {matches.map(({ group: item, side: cardSide }) => {
                const count = item.displayLines.length
                const profile = openingProfiles[item.name]!
                const example = firstOpeningPiece(item.name, cardSide)
                const line = item.lines[0]!
                const cardSaved = repertoire.saved.some((entry) =>
                  sameOpening(entry, { id: line.id, side: cardSide }),
                )
                return (
                  <article className="learn-card learn-opening-card" key={`${cardSide}|${item.name}`}>
                    <span className="learn-card-heading">
                      <OpeningPieceIcon move={example.move.san} side={cardSide} />
                      <strong>{item.name}</strong>
                      <RepertoireStar
                        name={item.name}
                        side={cardSide}
                        saved={cardSaved}
                        disabled={!!repertoire.error}
                        onClick={() => toggleSaved(line.id, cardSide)}
                      />
                    </span>
                    <span className="learn-card-tags">
                      <OpeningMoveBadge line={line} side={cardSide} />
                      <span>{profile.level}</span>
                      <span>{profile.style}</span>
                      <span>
                        {count} {count === 1 ? 'line' : 'lines'}
                      </span>
                    </span>
                    <span className="learn-card-description">{profile.description}</span>
                    <button
                      type="button"
                      className="cta"
                      onClick={() => {
                        navigate(openingUrl(item.name, cardSide))
                      }}
                    >
                      Train
                    </button>
                  </article>
                )
              })}
            </div>
          </>
        ) : null}
        {selected && !invalidRoute && (
          <section className="learn-details" aria-label="Selected opening">
            <p>
              {selected.eco}
              {selected.types.length > 0 && ` · ${selected.types.join(', ')}`}
            </p>
            <div className="learn-actions">
              <Segmented
                label="Play as"
                value={side}
                options={[
                  { value: 'w', label: 'White' },
                  { value: 'b', label: 'Black' },
                ]}
                onChange={(value) => {
                  if (group) navigate(openingUrl(group.name, value, selected))
                }}
              />
            </div>
            <OpeningBoard
              key={`${selected.id}|${side}`}
              line={selected}
              side={side}
              level={levels.entries.find((entry) => entry.id === selected.id && entry.side === side)}
              levelError={!!levels.error}
              onLevelChange={recordLevel}
              onComplete={recordPractice}
              onAdvance={recordCompletion}
            />
          </section>
        )}
      </main>
    </>
  )
}

function LinePreview({
  line,
  side,
  percent,
  groupName,
  alternative = false,
}: {
  line: OpeningLine
  side: Side
  percent: number
  groupName: string
  alternative?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [ply, setPly] = useState<number | null>(null)
  const needsGame = visible || playing || ply !== null
  const game = useMemo(() => (needsGame ? openingGame(line) : null), [line, needsGame])
  const displayPly = ply ?? game?.moves.length ?? 0
  const squares = BOARDS[usePrefs().board]

  useEffect(() => {
    const element = ref.current!
    const observer = new IntersectionObserver(([entry]) => setVisible(entry!.isIntersecting), {
      rootMargin: '300px',
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!playing || !game || ply === null) return
    const timer = window.setTimeout(() => {
      if (ply + 1 === game.moves.length) setPlaying(false)
      setPly(ply + 1)
    }, PLAYBACK_DELAY)
    return () => window.clearTimeout(timer)
  }, [playing, game, ply])

  return (
    <>
      <p className="learn-line-moves">{line.pgn}</p>
      <div
        ref={ref}
        className="learn-line-preview board"
        role="img"
        aria-label={`${line.name} preview${game ? `, move ${displayPly} of ${game.moves.length}` : ''}`}
      >
        {visible && game && (
          <div aria-hidden="true">
            <VisibleChessboard
              active
              options={{
                position: game.fens[displayPly]!,
                boardOrientation: side === 'w' ? 'white' : 'black',
                pieces: NAMED_PIECES,
                allowDragging: false,
                animationDurationInMs: reducedMotion() ? 0 : 160,
                lightSquareStyle: { backgroundColor: squares.light },
                darkSquareStyle: { backgroundColor: squares.dark },
              }}
            />
          </div>
        )}
      </div>
      <p className="learn-card-progress">Progress · {percent}%</p>
      <progress
        max={100}
        value={percent}
        aria-label={`${line.name}${alternative ? `, ${line.pgn}` : ''} progress`}
      />
      <div className="learn-line-actions">
        <button
          type="button"
          className="secondary learn-watch"
          disabled={playing}
          onClick={() => {
            setPly(0)
            setPlaying(true)
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" strokeWidth="1.8" />
            <circle cx="12" cy="12" r="3" strokeWidth="1.8" />
          </svg>
          {ply !== null && ply > 0 && !playing ? 'Watch again' : 'Watch'}
        </button>
        <a className="cta" href={openingUrl(groupName, side, line)}>
          Train
        </a>
      </div>
    </>
  )
}

function OpeningMoveBadge({ line, side }: { line: OpeningLine; side: Side }) {
  const moves = openingGame(line).moves
  const firstMove =
    side === 'w' ? `1.${moves[0]!.san}${moves[1] ? ` ${moves[1].san}` : ''}` : `vs 1.${moves[0]!.san}`
  return (
    <span className="learn-move-badge">
      {side === 'w' ? 'White' : 'Black'} · {firstMove}
    </span>
  )
}

function RemoveOpeningDialog({
  opening,
  onClose,
  onConfirm,
}: {
  opening: Saved & { name: string }
  onClose: () => void
  onConfirm: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current!
    if (!dialog.open) dialog.showModal()
  }, [])

  return (
    <dialog ref={ref} className="engine-dialog" aria-labelledby="remove-opening-title" onClose={onClose}>
      <h2 id="remove-opening-title">Remove the {opening.name} from your repertoire?</h2>
      <p className="muted">Your practice progress will be kept; add it back anytime you want.</p>
      <div className="dialog-actions learn-remove-actions">
        <button type="button" className="secondary" autoFocus onClick={() => ref.current?.close()}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            onConfirm()
            ref.current?.close()
          }}
        >
          Remove
        </button>
      </div>
    </dialog>
  )
}

function ForgetLichessSessionDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void
  onConfirm: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current!
    if (!dialog.open) dialog.showModal()
  }, [])

  return (
    <dialog ref={ref} className="engine-dialog" aria-labelledby="forget-lichess-title" onClose={onClose}>
      <h2 id="forget-lichess-title">Forget the Lichess session on this tab?</h2>
      <p className="muted">chessreview will remove the Lichess access for this tab. You can connect again later.</p>
      <div className="dialog-actions learn-remove-actions">
        <button type="button" className="secondary" autoFocus onClick={() => ref.current?.close()}>
          Cancel
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => {
            onConfirm()
            ref.current?.close()
          }}
        >
          Forget session
        </button>
      </div>
    </dialog>
  )
}

function RepertoireStar({
  name,
  side,
  saved,
  disabled,
  onClick,
}: {
  name: string
  side: Side
  saved: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="icon learn-star"
      aria-label={`${name} as ${side === 'w' ? 'White' : 'Black'} in repertoire`}
      aria-pressed={saved}
      title={saved ? 'Remove from repertoire' : 'Add to repertoire'}
      disabled={disabled}
      onClick={onClick}
    >
      <svg
        viewBox="0 0 24 24"
        fill={saved ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m12 2.5 2.9 5.9 6.5 1-4.7 4.5 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.5 6.5-1L12 2.5Z" />
      </svg>
    </button>
  )
}

function OpeningPieceIcon({ move, side }: { move: string; side: Side }) {
  const piece = /^[KQRBN]/.test(move) ? move[0]! : 'P'
  return (
    <span
      className="learn-card-icon"
      role="img"
      aria-label={`First ${side === 'w' ? 'white' : 'black'} piece in an example: ${PIECE_NAMES[piece]} (${move})`}
    >
      <OpeningPiece piece={piece} />
    </span>
  )
}

function OpeningPiece({ piece }: { piece: string }) {
  const paths: Record<string, string> = {
    K: 'M12 2v5m-2.5-2.5h5M7 20h10l-1-3 2-6c.5-2-1-3.5-3-3.5-1.3 0-2.3.8-3 2-.7-1.2-1.7-2-3-2-2 0-3.5 1.5-3 3.5l2 6-1 3Zm-1 0h12v2H6z',
    Q: 'M5 19 3 8l5 4 4-7 4 7 5-4-2 11H5Zm-1 0h16v3H4z',
    R: 'M6 3v4h3V3h6v4h3V3h3v7l-2 2v7H5v-7l-2-2V3h3ZM4 19h16v3H4z',
    B: 'M12 3c-1.5 2-4 4.5-4 7a4 4 0 0 0 8 0c0-2.5-2.5-5-4-7Zm2 5-3 3m-1 3-2 5h8l-2-5M6 19h12v3H6z',
    N: 'M5 19c0-4 2-6 5-8L8 9l2-4 3 1 2-3 2 4c2 2 3 5 3 12H5Zm-1 0h17v3H4zM14 9h.01',
    P: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm-4 8c0 2-1.5 3.5-3 5.5V19h14v-2.5c-1.5-2-3-3.5-3-5.5H8Zm-3 10h14v2H5z',
  }
  const path = paths[piece]
  if (!path) throw new Error(`Unknown opening piece: ${piece}`)
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  )
}

function OpeningBoard({
  line,
  side,
  level: savedLevel,
  levelError,
  freePracticeOnly = false,
  onLevelChange,
  onComplete,
  onAdvance,
}: {
  line: OpeningLine
  side: Side
  level: LevelProgress | undefined
  levelError: boolean
  freePracticeOnly?: boolean
  onLevelChange: (
    id: string,
    side: Side,
    level: TrainingLevel,
    mastered: boolean,
    attemptErrors?: number,
    attemptCompleted?: boolean,
  ) => boolean
  onComplete: (id: string, side: Side, correct: number, total: number) => void
  onAdvance: (id: string, side: Side, done: number, total: number) => void
}) {
  const game = useMemo((): Pick<ReturnType<typeof openingGame>, 'moves' | 'fens'> => {
    if (freePracticeOnly) return { moves: [], fens: [START_POSITION_FEN] }
    const { moves, fens } = openingGame(line)
    return { moves, fens }
  }, [line, freePracticeOnly])
  const prefs = usePrefs()
  const squares = BOARDS[prefs.board]
  const level = savedLevel?.level ?? (freePracticeOnly ? 4 : 0)
  const [freeSettings, setFreeSettings] = useState(() => {
    const saved = readOpeningFreeSettings()
    return freePracticeOnly ? { ...saved, freeMode: true } : saved
  })
  const { freeRatings, showMoveBadges, showEvaluationBar, showBestMove } = freeSettings
  const freeMode = freeSettings.freeMode
  const [startedFromVariation, setStartedFromVariation] = useState(false)
  const [engineFallback, setEngineFallback] = useState(false)
  const [engineOpponent, setEngineOpponent] = useState(false)
  const [phase, setPhase] = useState<'ready' | 'playing' | 'result'>('ready')
  const [result, setResult] = useState('')
  const [ply, setPly] = useState(0)
  const [picked, setPicked] = useState<string | null>(null)
  const [marked, setMarked] = useState<{ fen: string; squares: string[] } | null>(null)
  const [wrong, setWrong] = useState<{ fen: string; uci: string; delay: number } | null>(null)
  const [pendingMove, setPendingMove] = useState<{ fen: string; uci: string } | null>(null)
  const [attempt, setAttempt] = useState<'wrong' | 'inaccurate' | null>(null)
  const [consecutiveErrors, setConsecutiveErrors] = useState(0)
  const [hintRevealed, setHintRevealed] = useState(false)
  const [engineHint, setEngineHint] = useState<string | undefined>()
  const [missedPlies, setMissedPlies] = useState<number[]>([])
  const [errors, setErrors] = useState<OpeningAttemptError[]>([])
  const [moveLabels, setMoveLabels] = useState<Record<number, Label>>({})
  const [extraMoves, setExtraMoves] = useState<OpeningMove[]>([])
  const [extraFens, setExtraFens] = useState<string[]>([])
  const [review, setReview] = useState<{
    moves: OpeningMove[]
    errors: OpeningAttemptError[]
    moveLabels: Array<{ ply: number; label: Label }>
    variation: string
  } | null>(null)
  const [auth, setAuth] = useState(() => {
    try {
      return { token: getLichessToken(), error: '' }
    } catch (error) {
      return {
        token: null,
        error: error instanceof Error ? error.message : 'Lichess session storage is unavailable.',
      }
    }
  })
  const [forgetLichessSession, setForgetLichessSession] = useState(false)
  const [lichessError, setLichessError] = useState('')
  const [engineError, setEngineError] = useState('')
  const [evaluating, setEvaluating] = useState(false)
  const [evaluatingBadge, setEvaluatingBadge] = useState(false)
  const [fetchingExplorer, setFetchingExplorer] = useState(false)
  const analysisRequest = useRef<AbortController | null>(null)
  const explorerRequest = useRef<AbortController | null>(null)
  const analysisId = useRef(0)
  const moveLabelsRef = useRef<Record<number, Label>>({})
  const allMoves = useMemo<OpeningMove[]>(() => [...game.moves, ...extraMoves], [game.moves, extraMoves])
  const allFens = useMemo(() => [...game.fens, ...extraFens], [game.fens, extraFens])
  const practiceBadges = useAsync(
    freeMode && showMoveBadges && phase === 'playing' && ply > (startedFromVariation ? game.moves.length : 0)
      ? `${line.id}|${prefs.preset}|${allMoves
          .slice(startedFromVariation ? game.moves.length : 0, ply)
          .map((move) => move.uci)
          .join(',')}`
      : null,
    (signal) =>
      evaluateOpeningMoveLabels(
        allMoves.slice(startedFromVariation ? game.moves.length : 0, ply),
        Object.entries(moveLabels).map(([ply, label]) => ({ ply: Number(ply), label })),
        prefs.preset,
        signal,
      ),
  )
  const practiceMoveEntries = useMemo<OpeningTrainingMoveEntry[]>(() => {
    const mistakes = errors.map((error, index) => {
      const position = error.fenBefore.split(' ')
      const color: OpeningTrainingMoveEntry['color'] = position[1] === 'b' ? 'b' : 'w'
      return {
        id: `mistake-${index}`,
        ply: error.ply + 1,
        number: Number(position[5] ?? 1),
        color,
        san: error.san,
        label: error.kind === 'Incorrect move' ? undefined : error.kind,
        mistake: true,
      }
    })
    const played = allMoves.slice(startedFromVariation ? game.moves.length : 0, ply).map((move) => ({
      id: `move-${move.ply}`,
      ply: move.ply,
      number: move.number,
      color: move.color,
      san: move.san,
      engine: move.engine,
      label:
        moveLabels[move.ply] ??
        (freeMode && showMoveBadges ? practiceBadges.value?.get(move.ply) : undefined),
    }))
    return [...mistakes, ...played]
  }, [
    allMoves,
    errors,
    practiceBadges.value,
    freeMode,
    game.moves.length,
    moveLabels,
    ply,
    showMoveBadges,
    startedFromVariation,
  ])
  const total = allMoves.filter((move) => move.color === side).length
  const extraPlayed = extraMoves.filter((move) => move.color === side).length
  const extraRequired = level >= 4 ? requiredOpeningMoves(level as ExplorerLevel) : 0
  const fen = wrong?.fen ?? pendingMove?.fen ?? allFens[ply]!
  const positionCheck = checkStatus(fen)
  const evaluationPaused = !!wrong || !!pendingMove || evaluating || evaluatingBadge || fetchingExplorer
  const variationMove = freeMode ? game.moves[ply]?.uci : undefined
  const showBoardEvaluation = (phase === 'result' && !review) || (freeMode && showEvaluationBar)
  const evaluationEnabled =
    (phase === 'result' && !review) ||
    (freeMode && phase !== 'result' && shouldEvaluateOpeningPosition(showEvaluationBar, showBestMove))
  const evaluation = useLiveEval(evaluationEnabled && !evaluationPaused ? fen : null)
  const liveEvaluation = evaluation.live ?? evaluation.last
  const currentLiveEvaluation = evaluation.live
  const sideToMove = fen.split(' ')[1] === 'b' ? 'b' : 'w'
  const finished = !freeMode && level < 4 && ply >= allMoves.length
  const usesExplorer = freeMode || level >= 4
  const canPractice = freeMode || level > 0
  const opponentTurn = phase === 'playing' && canPractice && !finished && sideToMove !== side
  const playerTurn = sideToMove === side
  const canPlay =
    (phase === 'playing' || phase === 'ready') &&
    canPractice &&
    !finished &&
    sideToMove === side &&
    !wrong &&
    !evaluating &&
    !evaluatingBadge &&
    !practiceBadges.loading &&
    (!usesExplorer || !!auth.token)
  const last = wrong?.uci ?? pendingMove?.uci ?? allMoves[ply - 1]?.uci
  const enginePlayedLast = !wrong && !pendingMove && allMoves[ply - 1]?.engine === true
  const wrongError = wrong && errors.at(-1)?.fenAfter === wrong.fen ? errors.at(-1) : undefined
  const pieceBadge =
    freeMode && showMoveBadges && !pendingMove && !enginePlayedLast
      ? wrong
        ? wrongError?.kind === 'Incorrect move'
          ? undefined
          : wrongError?.kind
        : (moveLabels[ply] ?? practiceBadges.value?.get(ply))
      : undefined
  const dots = canPlay && picked ? targets(fen, picked) : []
  const hint =
    canPlay && (hintRevealed || (!freeMode && level < 3)) ? (game.moves[ply]?.uci ?? engineHint) : undefined
  const bestMove =
    freeMode && showBestMove && playerTurn && !evaluationPaused && phase !== 'result'
      ? (variationMove ?? currentLiveEvaluation?.line[0])
      : undefined
  const engineLines =
    shouldShowOpeningEngineLines(showBoardEvaluation) && liveEvaluation
      ? sortEngineLines(
          liveEvaluation.lines ?? [{ eval: liveEvaluation.eval, pv: liveEvaluation.line }],
          sideToMove,
        ).slice(0, 2)
      : []
  const showSecondEngineLine =
    engineLines.length > 1 &&
    !(
      engineLines[0]?.eval.mate !== null &&
      engineLines[0]?.eval.mate !== undefined &&
      engineLines[1]?.eval.mate === null
    )
  const displayedEngineLines = showSecondEngineLine ? engineLines : engineLines.slice(0, 1)
  const arrows = [
    ...(hint && (level === 1 || hintRevealed) && !(variationMove && bestMove === hint)
      ? [{ startSquare: hint.slice(0, 2), endSquare: hint.slice(2, 4), color: '#2E8B62' }]
      : []),
    ...(variationMove && bestMove && (bestMove !== hint || variationMove)
      ? [
          {
            startSquare: bestMove.slice(0, 2),
            endSquare: bestMove.slice(2, 4),
            color: '#4C7FD6',
          },
        ]
      : showBestMove && playerTurn
        ? liveEngineArrows(currentLiveEvaluation, sideToMove, '#2E8B62', side)
        : []),
  ]

  const finishPractice = useCallback(
    (
      ending?: string,
      completedMoves: OpeningMove[] = allMoves,
      gaveUp = false,
      labels: Record<number, Label> = moveLabelsRef.current,
      lineWasSkipped = startedFromVariation,
      completedErrors = errors,
    ) => {
      if (freeMode) {
        setResult(
          ending === 'Free practice stopped.'
            ? ending
            : ending
              ? `${ending} Free practice complete.`
              : 'Free practice complete.',
        )
      } else {
        const completedTotal = completedMoves.filter((move) => move.color === side).length
        const missedCount = missedPlies.length
        if (!gaveUp && !lineWasSkipped)
          onComplete(line.id, side, completedTotal - missedCount, completedTotal)
        const { level: nextLevel, mastered } = advanceOpeningLevel(level, missedCount > 0)
        const unchanged = gaveUp && missedCount === 0
        const transition = gaveUp
          ? unchanged
            ? 'You gave up. Your level stays the same.'
            : 'You gave up. Your level dropped.'
          : mastered
            ? '🎉 GM Level completed! You can practice it again.'
            : missedCount > 0
              ? 'Level completed with mistakes.'
              : '🎉 Level completed.'
        const message = ending ? `${ending} ${transition}` : transition
        if (unchanged || onLevelChange(line.id, side, nextLevel, mastered, completedErrors.length, !gaveUp)) {
          setResult(message)
        } else {
          setResult('Your attempt finished, but the training level could not be saved.')
        }
      }
      setReview({
        moves: completedMoves,
        errors: completedErrors,
        moveLabels: Object.entries(labels).map(([ply, label]) => ({ ply: Number(ply), label })),
        variation: freePracticeOnly ? (findOpeningVariation(completedMoves)?.name ?? line.name) : line.name,
      })
      setPhase('result')
    },
    [
      allMoves,
      errors,
      freeMode,
      freePracticeOnly,
      level,
      line.id,
      line.name,
      missedPlies,
      onComplete,
      onLevelChange,
      side,
      startedFromVariation,
    ],
  )

  const finishIncomplete = useCallback(() => {
    if (freeMode) {
      finishPractice('The game ended.')
    } else {
      setResult('The game ended before you completed the required moves. Restart to try again.')
      setPhase('result')
    }
  }, [finishPractice, freeMode])

  useEffect(
    () => () => {
      analysisId.current++
      analysisRequest.current?.abort()
      explorerRequest.current?.abort()
      explorerRequest.current = null
    },
    [],
  )

  useEffect(() => {
    if (phase !== 'playing' || level !== 0 || freeMode || finished) return
    const timer = window.setTimeout(() => {
      if (ply + 1 === game.moves.length) {
        const saved = onLevelChange(line.id, side, 1, false)
        setResult(
          saved
            ? 'Line viewed! Continue to level 1.'
            : 'The line finished, but the training level could not be saved.',
        )
        setPhase('result')
      }
      setPly((current) => current + 1)
    }, PLAYBACK_DELAY)
    return () => window.clearTimeout(timer)
  }, [phase, level, freeMode, finished, ply, game.moves.length, onLevelChange, line.id, side])

  useEffect(() => {
    if (!opponentTurn || wrong || evaluating || fetchingExplorer || practiceBadges.loading) return
    const fixedMove = game.moves[ply]
    if (!fixedMove) return
    const timer = window.setTimeout(() => {
      if (ply + 1 === game.moves.length && level < 4 && !freeMode) finishPractice()
      else if (terminal(game.fens[ply + 1]!)) {
        if (level >= 4 && !freeMode) finishIncomplete()
        else finishPractice('The line ends here.', freeMode ? allMoves.slice(0, ply + 1) : allMoves)
      }
      setPly((current) => current + 1)
    }, OPPONENT_DELAY)
    return () => window.clearTimeout(timer)
  }, [
    opponentTurn,
    wrong,
    evaluating,
    fetchingExplorer,
    practiceBadges.loading,
    allMoves,
    game,
    ply,
    level,
    freeMode,
    finishPractice,
    finishIncomplete,
  ])

  useEffect(() => {
    if (!wrong) return
    const timer = window.setTimeout(() => setWrong(null), wrong.delay)
    return () => window.clearTimeout(timer)
  }, [wrong])

  const playExplorerMove = async (
    position: string,
    playedMoves: OpeningMove[],
    lineWasSkipped = startedFromVariation,
    initialReply = false,
  ) => {
    if (!auth.token && !engineOpponent) {
      setLichessError('Connect to Lichess to continue this training mode.')
      return
    }
    const controller = new AbortController()
    explorerRequest.current?.abort()
    explorerRequest.current = controller
    setFetchingExplorer(true)
    setEngineFallback(false)
    setLichessError('')
    setEngineError('')
    const ratings = freeMode
      ? freeRatings.length > 0
        ? freeRatings
        : OPENING_RATINGS
      : [ratingGroupForLevel(level as ExplorerLevel)]
    const ratingNames = ratings.map(openingRatingGroupName).join(', ')
    const started = performance.now()
    let failureSource: 'lichess' | 'engine' | 'badges' = 'lichess'

    try {
      let moveUci: string | undefined
      if (engineOpponent) {
        failureSource = 'engine'
        setEngineFallback(true)
      } else {
        const move = await fetchOpeningMove(position, ratings, auth.token!, controller.signal)
        if (controller.signal.aborted) return
        moveUci = move?.uci
        if (!moveUci) {
          failureSource = 'engine'
          setEngineFallback(true)
          setEngineOpponent(true)
        }
      }

      if (failureSource === 'engine') {
        const analysis = getLiveAnalysis()
        const evaluation = await analysis.analyse(position, PRESETS[prefs.preset], controller.signal)
        if (controller.signal.aborted) return
        moveUci = evaluation.line[0]
        if (!moveUci) {
          setEngineError(
            `No rapid games in rating groups ${ratingNames} continue this position, and Stockfish did not return a move.`,
          )
          return
        }
      }
      if (!moveUci) {
        setEngineError('Stockfish did not return a move for this position.')
        return
      }
      const engineMove = failureSource === 'engine'

      const next = play(explore(position), moveUci.slice(0, 2), moveUci.slice(2, 4), moveUci[4])
      if (!next) {
        if (failureSource === 'engine') {
          setEngineError('Stockfish returned a move that is illegal in this position.')
        } else {
          setLichessError('Lichess returned a move that is illegal in this position.')
        }
        return
      }
      const nextFen = fenOf(next)
      const newMove: OpeningMove = {
        ply: playedMoves.length + 1,
        color: position.split(' ')[1] === 'b' ? 'b' : 'w',
        number: Number(position.split(' ')[5] ?? 1),
        san: sanOf(position, moveUci),
        uci: moveUci,
        promotion: moveUci.length === 5,
        fenBefore: position,
        fenAfter: nextFen,
        clockMs: null,
        ...(engineMove ? { engine: true } : {}),
      }

      let moveLabel: Label | undefined
      if (freeMode && showMoveBadges) {
        failureSource = 'badges'
        setEvaluatingBadge(true)
        const analysis = getLiveAnalysis()
        const before = await analysis.analyse(position, PRESETS[prefs.preset], controller.signal)
        const after = await analysis.analyse(nextFen, PRESETS[prefs.preset], controller.signal)
        if (controller.signal.aborted) return
        moveLabel = openingAttemptLabel(
          newMove,
          before,
          after,
          await loadBook(),
          settingsFor(prefs.preset, ENGINE_ID),
        )
      }

      if (
        !(await waitForDelay(
          Math.max(0, OPPONENT_DELAY - (performance.now() - started)),
          controller.signal,
        )) ||
        controller.signal.aborted
      )
        return

      const completedMoves = [...playedMoves, newMove]
      const nextLabels = moveLabel
        ? { ...moveLabelsRef.current, [newMove.ply]: moveLabel }
        : moveLabelsRef.current
      if (moveLabel) {
        moveLabelsRef.current = nextLabels
        setMoveLabels(nextLabels)
      }
      setExtraMoves((current) => [...current, newMove])
      setExtraFens((current) => [...current, nextFen])
      setPly((current) => current + 1)

      if (terminal(nextFen)) {
        if (freeMode)
          finishPractice(
            'The game ended.',
            completedMoves,
            false,
            nextLabels,
            lineWasSkipped,
            initialReply ? [] : errors,
          )
        else finishIncomplete()
      }
    } catch (error) {
      if (controller.signal.aborted) return
      if (
        failureSource === 'lichess' &&
        error instanceof LichessExplorerError &&
        error.kind === 'unauthorized'
      ) {
        clearLichessToken()
        setAuth({ token: null, error: '' })
      }
      const message = error instanceof Error ? error.message : 'Unknown error.'
      if (failureSource === 'engine') {
        setEngineError(`Stockfish could not choose a reply: ${message}`)
      } else if (failureSource === 'badges') {
        setEngineError(`Stockfish could not evaluate the move badge: ${message}`)
      } else {
        setLichessError(message)
      }
    } finally {
      if (explorerRequest.current === controller) {
        explorerRequest.current = null
        setFetchingExplorer(false)
        setEngineFallback(false)
        setEvaluatingBadge(false)
      }
    }
  }

  const tryMove = (from: string, to: string) => {
    if (!canPlay) return false
    const expected = game.moves[ply]
    const promotion = expected?.uci.slice(0, 4) === from + to ? expected.uci[4] : undefined
    const next = play(explore(fen), from, to, promotion)
    if (!next) return false
    const uci = next.moves[0]!
    if (phase === 'ready') setPhase('playing')
    setPicked(null)
    setLichessError('')
    setEngineError('')

    if (expected) {
      if (uci === expected.uci) {
        setAttempt(null)
        setConsecutiveErrors(0)
        setHintRevealed(false)
        setEngineHint(undefined)
        const done = game.moves.slice(0, ply + 1).filter((move) => move.color === side).length
        if (!freeMode) onAdvance(line.id, side, done, game.moves.filter((move) => move.color === side).length)
        if (level < 4 && !freeMode && ply + 1 === game.moves.length) finishPractice()
        else if (terminal(fenOf(next))) {
          if (level >= 4 && !freeMode) finishIncomplete()
          else finishPractice('The line ends here.', allMoves.slice(0, ply + 1))
        }
        setPly(ply + 1)
        if (
          usesExplorer &&
          ply + 1 === game.moves.length &&
          !terminal(fenOf(next)) &&
          fenOf(next).split(' ')[1] !== side
        )
          void playExplorerMove(fenOf(next), allMoves)
      } else {
        setAttempt('wrong')
        setConsecutiveErrors((count) => count + 1)
        if (level < 4 || freeMode) {
          if (!freeMode) setMissedPlies((missed) => (missed.includes(ply) ? missed : [...missed, ply]))
          setErrors((current) => [
            ...current,
            { ply, uci, san: sanOf(fen, uci), fenBefore: fen, fenAfter: fenOf(next), kind: 'Incorrect move' },
          ])
        }
        setWrong({ fen: fenOf(next), uci, delay: WRONG_MOVE_DELAY })
      }
      return true
    }

    if (level < 4 && !freeMode) return false
    const controller = new AbortController()
    analysisRequest.current?.abort()
    analysisRequest.current = controller
    const id = ++analysisId.current
    const limits = PRESETS[prefs.preset]
    const nextFen = fenOf(next)
    setPendingMove({ fen: nextFen, uci })
    setEvaluating(true)
    void (async () => {
      try {
        const analysis = getLiveAnalysis()
        const before = await analysis.analyse(fen, limits, controller.signal)
        const after = await analysis.analyse(nextFen, limits, controller.signal)
        if (controller.signal.aborted || analysisId.current !== id) return
        const mover: (typeof game.moves)[number]['color'] = sideToMove
        const loss = openingMoveLoss(before.eval.cp, after.eval.cp, mover)
        const decision = openingMoveDecision(loss, before.line[0] === uci)
        const newMove: OpeningMove = {
          ply: allMoves.length + 1,
          color: mover,
          number: Number(fen.split(' ')[5] ?? 1),
          san: sanOf(fen, uci),
          uci,
          promotion: uci.length === 5,
          fenBefore: fen,
          fenAfter: nextFen,
          clockMs: null,
        }
        let moveLabel: Label | undefined
        if ((freeMode && showMoveBadges) || decision !== 'accept') {
          const previousMove = allMoves[ply - 1]
          const previous = previousMove
            ? {
                move: previousMove,
                evaluation: await analysis.analyse(previousMove.fenBefore, limits, controller.signal),
              }
            : undefined
          const book = await loadBook()
          if (controller.signal.aborted || analysisId.current !== id) return
          moveLabel = openingAttemptLabel(
            newMove,
            before,
            after,
            book,
            settingsFor(prefs.preset, ENGINE_ID),
            previous,
          )
        }
        if (decision !== 'accept') {
          const kind = moveLabel!
          setAttempt(decision === 'inaccuracy' ? 'inaccurate' : 'wrong')
          setConsecutiveErrors((count) => count + 1)
          setEngineHint(before.line[0])
          if (!freeMode) setMissedPlies((missed) => (missed.includes(ply) ? missed : [...missed, ply]))
          setErrors((current) => [
            ...current,
            {
              ply,
              uci,
              san: sanOf(fen, uci),
              fenBefore: fen,
              fenAfter: nextFen,
              kind,
            },
          ])
          setWrong({ fen: nextFen, uci, delay: ENGINE_WRONG_MOVE_DELAY })
          return
        }

        const completedMoves = [...allMoves, newMove]
        const nextLabels = moveLabel
          ? { ...moveLabelsRef.current, [newMove.ply]: moveLabel }
          : moveLabelsRef.current
        if (moveLabel) {
          moveLabelsRef.current = nextLabels
          setMoveLabels(nextLabels)
        }
        setExtraMoves((current) => [...current, newMove])
        setExtraFens((current) => [...current, nextFen])
        setAttempt(null)
        setConsecutiveErrors(0)
        setHintRevealed(false)
        setEngineHint(undefined)
        setPly(ply + 1)
        if (terminal(nextFen)) {
          if (freeMode) finishPractice('The game ended.', completedMoves, false, nextLabels)
          else finishIncomplete()
        } else if (!freeMode && extraPlayed + 1 >= extraRequired) {
          finishPractice(undefined, completedMoves)
        } else {
          void playExplorerMove(nextFen, completedMoves)
        }
      } catch (error) {
        if (!controller.signal.aborted && analysisId.current === id) {
          setEngineError(error instanceof Error ? error.message : 'Stockfish could not evaluate this move.')
        }
      } finally {
        controller.abort()
        if (analysisId.current === id) {
          setPendingMove(null)
          setEvaluating(false)
          analysisRequest.current = null
        }
      }
    })()
    return true
  }

  const levelName = openingLevelName(level)
  const rating = level >= 4 ? ratingGroupForLevel(level as ExplorerLevel) : null
  const ratingDescription = rating === null ? '' : `Lichess Rapid ratings ${openingRatingGroupName(rating)}.`

  const resetPractice = () => {
    analysisId.current++
    analysisRequest.current?.abort()
    analysisRequest.current = null
    explorerRequest.current?.abort()
    explorerRequest.current = null
    setPly(0)
    setStartedFromVariation(false)
    setExtraMoves([])
    setExtraFens([])
    setPicked(null)
    setMarked(null)
    setWrong(null)
    setPendingMove(null)
    setAttempt(null)
    setConsecutiveErrors(0)
    setHintRevealed(false)
    setEngineHint(undefined)
    setMissedPlies([])
    setErrors([])
    moveLabelsRef.current = {}
    setMoveLabels({})
    setReview(null)
    setLichessError('')
    setEngineError('')
    setEvaluating(false)
    setEvaluatingBadge(false)
    setFetchingExplorer(false)
    setEngineFallback(false)
    setEngineOpponent(false)
    setResult('')
    setPhase('ready')
  }

  const startPractice = () => {
    resetPractice()
    setPhase('playing')
    if (usesExplorer && game.moves.length === 0 && side === 'b') {
      void playExplorerMove(game.fens[0]!, [], false, true)
    }
  }

  const startFromVariation = () => {
    resetPractice()
    setStartedFromVariation(true)
    setPly(game.moves.length)
    setPhase('playing')
    const position = game.fens[game.moves.length]!
    if (terminal(position)) {
      if (freeMode) finishPractice('The line ends here.', game.moves, false, {}, true, [])
      else finishIncomplete()
    } else if (position.split(' ')[1] !== side) {
      void playExplorerMove(position, game.moves, true, true)
    }
  }

  const updateFreeSettings = (patch: Partial<OpeningFreeSettings>) => {
    const next = { ...freeSettings, ...patch }
    setFreeSettings(next)
    writeOpeningFreeSettings(next)
  }

  const changeFreeMode = (enabled: boolean) => {
    updateFreeSettings({ freeMode: enabled })
    if (phase !== 'ready') resetPractice()
  }

  const connectLichess = () => {
    void beginLichessLogin().catch((error: unknown) =>
      setAuth({
        token: null,
        error: error instanceof Error ? error.message : 'Could not start Lichess login.',
      }),
    )
  }
  const needsLichess = (freeMode || level >= 4) && !auth.token

  return (
    <>
      <div className="learn-level" aria-label={freeMode ? 'Free mode options' : 'Training level'}>
        <label className="learn-switch learn-free-toggle">
          <input
            type="checkbox"
            role="switch"
            checked={freeMode}
            onChange={(event) => changeFreeMode(event.currentTarget.checked)}
          />
          <span>Free mode</span>
        </label>
        {freeMode ? (
          <div className="learn-free-settings">
            <fieldset className="learn-free-ratings">
              <legend>Opponent response ratings</legend>
              {OPENING_RATINGS.map((ratingGroup) => {
                const checked = freeRatings.includes(ratingGroup)
                return (
                  <label key={ratingGroup}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        updateFreeSettings({
                          freeRatings: freeRatings.includes(ratingGroup)
                            ? freeRatings.filter((rating) => rating !== ratingGroup)
                            : [...freeRatings, ratingGroup].sort((a, b) => a - b),
                        })
                      }
                    />
                    <span>{openingRatingGroupName(ratingGroup)}</span>
                  </label>
                )
              })}
              {phase === 'playing' && freeRatings.length === 0 && (
                <p className="muted learn-free-ratings-note">No ratings selected: using all rating levels</p>
              )}
            </fieldset>
            <label className="learn-switch">
              <input
                type="checkbox"
                role="switch"
                checked={showMoveBadges}
                onChange={(event) => updateFreeSettings({ showMoveBadges: event.currentTarget.checked })}
              />
              <span>Show move badges during practice</span>
            </label>
            <label className="learn-switch">
              <input
                type="checkbox"
                role="switch"
                checked={showEvaluationBar}
                onChange={(event) => updateFreeSettings({ showEvaluationBar: event.currentTarget.checked })}
              />
              <span>Show evaluation bar during practice</span>
            </label>
            <label className="learn-switch">
              <input
                type="checkbox"
                role="switch"
                checked={showBestMove}
                onChange={(event) => updateFreeSettings({ showBestMove: event.currentTarget.checked })}
              />
              <span>Show best move</span>
            </label>
          </div>
        ) : (
          <>
            <div>
              <strong
                className={`pill learn-level-badge ${
                  level <= 4
                    ? 'beginner'
                    : level <= 7
                      ? 'club'
                      : level <= 10
                        ? 'expert'
                        : level === 11
                          ? 'im'
                          : 'gm'
                }`}
              >
                {levelName}
              </strong>
              <span>
                {level <= 3
                  ? [
                      'View the line',
                      'Practice with arrows',
                      'Practice with piece hints',
                      'Play independently',
                    ][level]
                  : ratingDescription}
              </span>
            </div>
            {savedLevel?.mastered && <span className="pill">Mastered</span>}
            {level <= 4 && (
              <label>
                Training level{' '}
                <select
                  aria-label="Training level"
                  value={level}
                  disabled={levelError}
                  onChange={(event) => {
                    const nextLevel = Number(event.currentTarget.value) as TrainingLevel
                    if (onLevelChange(line.id, side, nextLevel, false)) resetPractice()
                  }}
                >
                  {([0, 1, 2, 3, 4] as const).map((option) => (
                    <option key={option} value={option}>
                      {openingLevelName(option)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
      </div>
      {(level >= 4 || freeMode) && (
        <div className="learn-lichess">
          {auth.error && <p role="alert">{auth.error}</p>}
          {lichessError && (
            <p className="error" role="alert">
              {lichessError}
            </p>
          )}
          {engineError && (
            <p className="error" role="alert">
              Stockfish could not evaluate the move: {engineError}
            </p>
          )}
          {!!practiceBadges.error && (
            <p className="error" role="alert">
              Stockfish could not evaluate practice badges:{' '}
              {practiceBadges.error instanceof Error ? practiceBadges.error.message : 'Unknown engine error.'}
            </p>
          )}
          {!auth.token && (
            <button
              type="button"
              className="secondary"
              disabled={phase === 'playing' && !opponentTurn}
              onClick={connectLichess}
            >
              Connect Lichess
            </button>
          )}
          {opponentTurn && lichessError && (
            <button type="button" className="secondary" onClick={() => void playExplorerMove(fen, allMoves)}>
              Retry Lichess
            </button>
          )}
        </div>
      )}
      {phase === 'result' && review ? (
        <OpeningTrainingReview
          initialFen={game.fens[startedFromVariation ? game.moves.length : 0]!}
          moves={review.moves.slice(startedFromVariation ? game.moves.length : 0)}
          pgn={openingTrainingPgn(review.moves, side)}
          errors={review.errors.map((error) => ({
            ...error,
            ply: error.ply - (startedFromVariation ? game.moves.length : 0),
          }))}
          side={side}
          variation={review.variation}
          result={result}
          moveLabels={review.moveLabels}
          nextLevel={freeMode ? 'Free mode' : levelName}
          startDisabled={!freeMode && levelError}
          needsLichess={needsLichess}
          onStart={needsLichess ? connectLichess : startPractice}
          onStartFromVariation={
            game.moves.length > 0 && (freeMode || level >= 4) && !needsLichess
              ? startFromVariation
              : undefined
          }
        />
      ) : (
        <div className="stage train-stage">
          <section className="boardcol" aria-label="Opening board">
            {showBoardEvaluation && (
              <div className="engine-lines" aria-label="Engine lines">
                {displayedEngineLines.map((line, index) =>
                  line.pv.length > 0 ? (
                    <div className="engine-line" key={index}>
                      <span className={`engine-line-score ${line.eval.cp >= 0 ? 'white' : 'black'}`}>
                        {evalText(line.eval)}
                      </span>
                      <span className="engine-line-pv">
                        {lineMoves(fen, line.pv.slice(0, 8))
                          .map((move) => move.text)
                          .join(' ')}
                      </span>
                    </div>
                  ) : null,
                )}
              </div>
            )}
            <div className={showBoardEvaluation ? 'board-row' : undefined}>
              {showBoardEvaluation && (
                <EvalBar
                  win={
                    !evaluationPaused && liveEvaluation && !evaluation.error
                      ? winPercent(liveEvaluation.eval.cp)
                      : 50
                  }
                  evalLabel={
                    evaluation.error
                      ? 'unavailable'
                      : evaluationPaused || (evaluation.thinking && !liveEvaluation)
                        ? '…'
                        : liveEvaluation
                          ? evalText(liveEvaluation.eval)
                          : '…'
                  }
                  orientation={side === 'w' ? 'white' : 'black'}
                />
              )}
              <div
                className="board"
                role="group"
                aria-label={`Board, ${fen.split(' ')[1] === 'w' ? 'White' : 'Black'} to move`}
              >
                <div>
                  <VisibleChessboard
                    active
                    options={{
                      position: fen,
                      boardOrientation: side === 'w' ? 'white' : 'black',
                      pieces: NAMED_PIECES,
                      allowDragging: canPlay,
                      dropSquareStyle: { boxShadow: 'none' },
                      animationDurationInMs: reducedMotion() ? 0 : 160,
                      lightSquareStyle: { backgroundColor: squares.light },
                      darkSquareStyle: { backgroundColor: squares.dark },
                      onPieceDrag: ({ piece, square }) =>
                        setPicked(piece.pieceType[0] === side ? square : null),
                      onPieceDragCancel: () => setPicked(null),
                      onPieceDrop: ({ sourceSquare, targetSquare }) =>
                        targetSquare !== null && tryMove(sourceSquare, targetSquare),
                      onSquareClick: ({ piece, square }) => {
                        if (!canPlay) return
                        if (picked && dots.includes(square) && tryMove(picked, square)) return
                        setPicked(piece?.pieceType[0] === side && square !== picked ? square : null)
                      },
                      onSquareRightClick: ({ square }) => {
                        setMarked((current) => {
                          const markedSquares = current?.fen === fen ? current.squares : []
                          return {
                            fen,
                            squares: markedSquares.includes(square)
                              ? markedSquares.filter((s) => s !== square)
                              : [...markedSquares, square],
                          }
                        })
                      },
                      allowDrawingArrows: true,
                      clearArrowsOnClick: true,
                      clearArrowsOnPositionChange: true,
                      arrows,
                      squareRenderer: ({ piece, square, children }) => {
                        const highlighted =
                          last?.slice(0, 2) === square || last?.slice(2, 4) === square || picked === square
                        const target = dots.includes(square)
                        const mark = marked?.fen === fen && marked.squares.includes(square)
                        const kingCheck =
                          piece?.pieceType[1] === 'K' && piece.pieceType[0] === sideToMove
                            ? positionCheck
                            : null
                        return (
                          <div
                            data-mark={mark || undefined}
                            data-king-check={kingCheck ?? undefined}
                            style={{
                              width: '100%',
                              height: '100%',
                              position: 'relative',
                              backgroundColor: mark
                                ? SQUARE_MARK_COLOR
                                : highlighted
                                  ? isLight(square)
                                    ? squares.hlLight
                                    : squares.hlDark
                                  : undefined,
                            }}
                          >
                            {children}
                            {kingCheck === 'mate' && (
                              <span className="checkmate-marker" role="img" aria-label="Checkmate">
                                #
                              </span>
                            )}
                            {hint?.slice(0, 2) === square && level === 2 && !hintRevealed && (
                              <span className="learn-piece-hint" aria-hidden="true" />
                            )}
                            {target && (
                              <LegalMoveMarker
                                capture={!!piece && piece.pieceType[0] !== side}
                                hovered={false}
                              />
                            )}
                            {enginePlayedLast && last?.slice(2, 4) === square && <StockfishMoveBadge />}
                            {pieceBadge && last?.slice(2, 4) === square && (
                              <PieceMoveBadge label={pieceBadge} />
                            )}
                            {wrong?.uci.slice(2, 4) === square && !pieceBadge && (
                              <span className="wrong-move-marker" role="img" aria-label="Incorrect move">
                                ×
                              </span>
                            )}
                          </div>
                        )
                      },
                    }}
                  />
                </div>
              </div>
            </div>
            {engineOpponent && phase === 'playing' && (
              <p className="muted" role="status">
                You are now playing against Stockfish.
              </p>
            )}
            {evaluationEnabled && !!evaluation.error && (
              <p className="error" role="alert">
                {phase !== 'result' && showBestMove && !variationMove
                  ? 'Stockfish could not find the best move: '
                  : 'Stockfish could not evaluate this position: '}
                {evaluation.error instanceof Error ? evaluation.error.message : 'Unknown engine error.'}
              </p>
            )}
          </section>
          <div className="stage-side train-panel">
            {level === 0 && !freeMode ? (
              <>
                <h3>View the line</h3>
                <p className="muted">
                  Watch the moves play automatically, or step through them before starting.
                </p>
                <div className="learn-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={phase === 'playing' || ply === 0}
                    onClick={() => setPly(ply - 1)}
                  >
                    Previous move
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={phase === 'playing' || finished}
                    onClick={() => setPly(ply + 1)}
                  >
                    Next move
                  </button>
                </div>
                <div className="learn-moves" aria-label="Opening moves">
                  {game.moves.map((move, index) => (
                    <button
                      key={move.ply}
                      type="button"
                      disabled={phase === 'playing'}
                      aria-current={ply === index + 1 ? 'step' : undefined}
                      onClick={() => setPly(index + 1)}
                    >
                      {move.color === 'w' ? `${move.number}. ` : ''}
                      {move.san}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <h3>Practice as {side === 'w' ? 'White' : 'Black'}</h3>
                {phase === 'playing' && (
                  <p role="status">
                    {evaluating
                      ? 'Stockfish is evaluating your move…'
                      : evaluatingBadge || practiceBadges.loading
                        ? 'Stockfish is evaluating the response badge…'
                        : fetchingExplorer
                          ? engineFallback
                            ? 'No rapid games in these rating groups; Stockfish is choosing a move…'
                            : 'Looking up a Lichess reply…'
                          : wrong
                            ? attempt === 'inaccurate'
                              ? 'Inaccuracy. Taking your move back…'
                              : 'Incorrect move. Taking it back…'
                            : opponentTurn
                              ? 'Opponent plays…'
                              : attempt === 'wrong'
                                ? level >= 4 && ply >= game.moves.length
                                  ? 'Stockfish rejected that move. Try again.'
                                  : 'Incorrect move. Try again.'
                                : attempt === 'inaccurate'
                                  ? freeMode
                                    ? 'Inaccuracy taken back. Try again.'
                                    : 'Inaccuracy taken back. Try again; your level will drop after this run.'
                                  : 'Your move.'}
                  </p>
                )}
                {hint && (
                  <p className="muted">
                    {level === 1 || hintRevealed
                      ? `Hint: ${hint.slice(0, 2)} to ${hint.slice(2, 4)}.`
                      : `Hint: move the piece on ${hint.slice(0, 2)}.`}
                  </p>
                )}
                {!freeMode &&
                  (level >= 4 ? (
                    <>
                      {ply >= game.moves.length ? (
                        <>
                          <p className="muted">Variation complete ✓</p>
                          <div>
                            <p className="muted">
                              After the variation: {extraPlayed} of {extraRequired} good moves
                            </p>
                            <progress
                              max={extraRequired}
                              value={extraPlayed}
                              aria-label="Progress after the variation"
                            />
                          </div>
                        </>
                      ) : (
                        <div>
                          <p className="muted">
                            Variation: {ply} of {game.moves.length} moves played
                          </p>
                          <progress max={game.moves.length} value={ply} aria-label="Variation progress" />
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="muted">
                        {ply} of {allMoves.length} moves played
                      </p>
                      <progress max={allMoves.length || 1} value={ply} aria-label="Practice progress" />
                    </>
                  ))}
                {total === 0 && !freeMode && (
                  <p role="status">
                    This line has no moves for {side === 'w' ? 'White' : 'Black'}. Choose another side or
                    line.
                  </p>
                )}
                {(freeMode || level >= 4) && phase === 'playing' && practiceMoveEntries.length > 0 && (
                  <>
                    <OpeningTrainingMoveTable
                      entries={practiceMoveEntries}
                      showMoveBadges={freeMode && showMoveBadges}
                      currentEntryId={practiceMoveEntries.filter((entry) => !entry.mistake).at(-1)?.id}
                    />
                    <CopyOpeningPgn pgn={openingTrainingPgn(allMoves.slice(0, ply), side)} />
                  </>
                )}
                {phase === 'playing' && consecutiveErrors >= 2 && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={!canPlay}
                    onClick={() => {
                      if (game.moves[ply]?.uci || engineHint) setHintRevealed(true)
                      else setEngineError('Stockfish did not return a best move for this position.')
                    }}
                  >
                    Show hint
                  </button>
                )}
              </>
            )}
            {phase === 'result' && <p role="status">{result}</p>}
            {phase !== 'playing' ? (
              <div className="learn-actions">
                <button
                  type="button"
                  className="cta"
                  disabled={!freeMode && (levelError || (level > 0 && total === 0))}
                  onClick={needsLichess ? connectLichess : startPractice}
                >
                  {needsLichess
                    ? 'Connect Lichess to continue'
                    : freeMode
                      ? 'Start Free mode'
                      : level === 0
                        ? 'Start playback'
                        : `Start ${levelName}`}
                </button>
                {game.moves.length > 0 && (freeMode || level >= 4) && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={needsLichess || (!freeMode && levelError)}
                    onClick={startFromVariation}
                  >
                    Start from variation
                  </button>
                )}
              </div>
            ) : freeMode ? (
              <button
                type="button"
                className="secondary"
                disabled={!!wrong || evaluating || evaluatingBadge || fetchingExplorer}
                onClick={() => finishPractice('Free practice stopped.', allMoves.slice(0, ply))}
              >
                Finish free practice
              </button>
            ) : level > 0 && consecutiveErrors >= 3 ? (
              <button
                type="button"
                className="secondary"
                disabled={!!wrong || evaluating || fetchingExplorer}
                onClick={() => finishPractice(undefined, allMoves.slice(0, ply), true)}
              >
                Give up
              </button>
            ) : level > 0 ? (
              <button type="button" className="secondary" onClick={resetPractice}>
                Restart
              </button>
            ) : null}
          </div>
        </div>
      )}
      {!freeMode && !freePracticeOnly && (
        <section className="learn-statistics" aria-label="Training statistics">
          <h3>Training statistics</h3>
          <p className="muted">For this variation and side, since statistics tracking began.</p>
          <div className="tiles learn-stat-tiles">
            <div className="tile">
              <span className="tile-label">Highest level reached</span>
              <b className="tile-num">{openingLevelName(savedLevel?.stats?.highestLevel ?? level)}</b>
            </div>
            <div className="tile">
              <span className="tile-label">Completed attempts</span>
              <b className="tile-num">{savedLevel?.stats?.attempts ?? 0}</b>
            </div>
            <div className="tile">
              <span className="tile-label">Errors</span>
              <b className="tile-num">{savedLevel?.stats?.errors ?? 0}</b>
            </div>
          </div>
        </section>
      )}
      {auth.token && (
        <div className="learn-lichess learn-lichess-session">
          <button
            type="button"
            className="secondary"
            disabled={phase === 'playing'}
            onClick={() => setForgetLichessSession(true)}
          >
            Forget Lichess session on this tab
          </button>
          <a href="https://lichess.org/account/security" target="_blank" rel="noreferrer">
            Revoke access on Lichess
          </a>
        </div>
      )}
      {forgetLichessSession && (
        <ForgetLichessSessionDialog
          onClose={() => setForgetLichessSession(false)}
          onConfirm={() => {
            clearLichessToken()
            setAuth({ token: null, error: '' })
          }}
        />
      )}
    </>
  )
}
