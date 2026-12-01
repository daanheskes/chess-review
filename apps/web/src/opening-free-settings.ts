import { OPENING_RATING_GROUPS } from './services'

export interface OpeningFreeSettings {
  freeMode: boolean
  freeRatings: number[]
  showMoveBadges: boolean
  showEvaluationBar: boolean
  showBestMove: boolean
}

const KEY = 'chessreview.opening-free-settings'
const ALLOWED_RATINGS: readonly number[] = Object.values(OPENING_RATING_GROUPS)

export const DEFAULT_OPENING_FREE_SETTINGS: OpeningFreeSettings = {
  freeMode: false,
  freeRatings: [],
  showMoveBadges: false,
  showEvaluationBar: false,
  showBestMove: false,
}

type SettingsStorage = Pick<Storage, 'getItem' | 'setItem'>

export function readOpeningFreeSettings(storage?: SettingsStorage): OpeningFreeSettings {
  try {
    const raw: unknown = JSON.parse((storage ?? localStorage).getItem(KEY) ?? '{}')
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return DEFAULT_OPENING_FREE_SETTINGS
    }

    const values = raw as Record<string, unknown>
    return {
      freeMode: typeof values.freeMode === 'boolean' ? values.freeMode : false,
      freeRatings: Array.isArray(values.freeRatings)
        ? [
            ...new Set(
              values.freeRatings.filter(
                (rating): rating is number => typeof rating === 'number' && ALLOWED_RATINGS.includes(rating),
              ),
            ),
          ].sort((a, b) => a - b)
        : [],
      showMoveBadges: typeof values.showMoveBadges === 'boolean' ? values.showMoveBadges : false,
      showEvaluationBar: typeof values.showEvaluationBar === 'boolean' ? values.showEvaluationBar : false,
      showBestMove: typeof values.showBestMove === 'boolean' ? values.showBestMove : false,
    }
  } catch {
    return DEFAULT_OPENING_FREE_SETTINGS
  }
}

export function writeOpeningFreeSettings(settings: OpeningFreeSettings, storage?: SettingsStorage): void {
  try {
    const target = storage ?? localStorage
    target.setItem(KEY, JSON.stringify(settings))
  } catch {
    // Keep the settings available for this tab when browser storage is unavailable.
  }
}
