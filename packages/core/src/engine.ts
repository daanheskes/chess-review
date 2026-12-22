import type { Eval } from './types'

export interface AnalyseRequest {
  fen: string
  depth: number
  nodes: number
  /** Full position history to send to the engine; moves are from position.fen. */
  position?: { fen: string; moves: string[] }
  /** Request this many root principal variations where the engine supports them. */
  multiPv?: number
  /** Restrict the root search to these moves (UCI). Used to find the best alternative to the played move. */
  searchMoves?: string[]
}

export interface AnalyseResult {
  /** Score from White's point of view, whoever is to move. */
  eval: Eval
  best: string | null
  /** Principal variation in UCI, starting with `best`; empty when there is no legal move. */
  pv: string[]
  /** Additional root PV scores and lines, ordered from strongest to weakest. */
  pvLines?: Array<{ eval: Eval; pv: string[] }>
  depth: number
  nodes: number
}

/**
 * The only thing the review needs from a chess engine. Implementations live in
 * @chessreview/engine (Web Worker, Node process, pool); tests can pass a fake.
 */
export interface Engine {
  analyse(req: AnalyseRequest, signal?: AbortSignal): Promise<AnalyseResult>
}

export class AnalysisAborted extends Error {
  override name = 'AnalysisAborted'
  constructor() {
    super('Analysis was cancelled.')
  }
}
