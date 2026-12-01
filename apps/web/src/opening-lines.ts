import { parseGame, type Color } from '@chessreview/core'
import source from '../../../data/openings.tsv?raw'
import { curatedOpenings } from './curated-openings'

export type OpeningLine = { id: string; eco: string; name: string; pgn: string; types: string[] }

function openingTypes(name: string, pgn: string): string[] {
  const types: string[] = []
  if (/\bgambit\b/i.test(name)) types.push('Gambit')
  if (/\battack\b/i.test(name)) types.push('Aggressive')
  if (
    /\bsolid\b/i.test(name) ||
    /^(Caro-Kann Defense|Slav Defense|Queen's Gambit Declined|London System)$/.test(name)
  )
    types.push('Solid')
  if (/\bpositional\b/i.test(name) || /^(English Opening|Catalan Opening|London System)$/.test(name))
    types.push('Positional')
  if (/\b(trap|tactical)\b/i.test(name)) types.push('Tactical')
  if (/\b(hypermodern|réti|reti|grünfeld|grunfeld|nimzo-indian|king's indian)\b/i.test(name))
    types.push('Hypermodern')
  if (/^1\. e4 e5(?:\s|$)/.test(pgn)) types.push('Open')
  if (/^1\. d4 d5(?:\s|$)/.test(pgn)) types.push('Closed')
  return types
}

export const openingLines: OpeningLine[] = source
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((row) => {
    const [eco, name, pgn] = row.split('\t')
    if (!eco || !name || !pgn) throw new Error('Invalid opening data')
    return { id: `${eco}\t${name}\t${pgn}`, eco, name, pgn, types: openingTypes(name, pgn) }
  })

export const curatedOpeningIds = new Set<string>()
export const curatedOpeningDescriptions = new Map<string, string>()
for (const item of curatedOpenings) {
  const id = `${item.eco}\t${item.name}\t${item.pgn}`
  if ('added' in item && item.added) {
    if (openingLines.some((line) => line.id === id)) throw new Error(`Duplicate curated line: ${item.name}`)
    openingLines.push({
      id,
      eco: item.eco,
      name: item.name,
      pgn: item.pgn,
      types: openingTypes(item.name, item.pgn),
    })
  } else if (!openingLines.some((line) => line.id === id)) {
    throw new Error(`Curated opening not found in the opening data: ${item.name}`)
  }
  if (item.name.split(/[:,]/, 1)[0] !== item.group) throw new Error(`Incorrect opening group: ${item.name}`)
  curatedOpeningIds.add(id)
  curatedOpeningDescriptions.set(id, item.description)
}

const groups = new Map<string, OpeningLine[]>()
for (const line of openingLines) {
  const name = line.name.split(/[:,]/, 1)[0]!.trim()
  const lines = groups.get(name)
  if (lines) lines.push(line)
  else groups.set(name, [line])
}

export function displayOpeningLines(lines: OpeningLine[], groupName: string): OpeningLine[] {
  const moveCount = (line: OpeningLine) =>
    line.pgn.split(/\s+/).filter((token) => !/^\d+\.$/.test(token)).length
  const base = lines
    .filter((line) => line.name === groupName)
    .reduce<OpeningLine | undefined>(
      (shortest, line) => (!shortest || moveCount(line) < moveCount(shortest) ? line : shortest),
      undefined,
    )
  const variations = lines.filter(
    (line) =>
      line !== base &&
      !lines.some(
        (other) =>
          other !== base &&
          other.id !== line.id &&
          other.name === line.name &&
          other.pgn.startsWith(`${line.pgn} `),
      ),
  )
  return base ? [base, ...variations] : variations
}

export const openingGroups = [...groups]
  .map(([name, lines]) => {
    lines.sort((a, b) => Number(curatedOpeningIds.has(b.id)) - Number(curatedOpeningIds.has(a.id)))
    return { name, lines, displayLines: displayOpeningLines(lines, name) }
  })
  .sort((a, b) => a.name.localeCompare(b.name))

function openingSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function searchOpeningGroups(query: string) {
  const terms = openingSearchText(query).split(/\s+/).filter(Boolean)
  if (terms.length === 0) return openingGroups
  return openingGroups.filter(({ name, lines }) => {
    const searchable = openingSearchText([name, ...lines.flatMap((line) => [line.name, line.eco])].join(' '))
    return terms.every((term) => searchable.includes(term))
  })
}

export function groupLinesByName(lines: OpeningLine[]): OpeningLine[][] {
  const grouped = new Map<string, OpeningLine[]>()
  for (const line of lines) {
    const sameName = grouped.get(line.name)
    if (sameName) sameName.push(line)
    else grouped.set(line.name, [line])
  }
  return [...grouped.values()]
}

export function openingSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

export function openingLineSlug(line: OpeningLine): string {
  let hash = 2166136261
  for (const character of line.id) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  }
  return `${openingSlug(line.name)}-${(hash >>> 0).toString(36)}`
}

for (const group of openingGroups) {
  if (new Set(group.lines.map(openingLineSlug)).size !== group.lines.length)
    throw new Error(`Opening line URL collision in ${group.name}`)
}
if (new Set(openingGroups.map((group) => openingSlug(group.name))).size !== openingGroups.length)
  throw new Error('Opening group URL collision')

export const recommendedGroups = {
  w: [
    'Italian Game',
    'Ruy Lopez',
    'Ponziani Opening',
    'Scotch Game',
    'English Opening',
    'London System',
    "Queen's Gambit",
    'Réti Opening',
  ],
  b: [
    'Scandinavian Defense',
    'Caro-Kann Defense',
    'Sicilian Defense',
    'French Defense',
    "King's Indian Defense",
    "Queen's Gambit Declined",
    'Slav Defense',
    'Nimzo-Indian Defense',
  ],
} as const

type OpeningProfile = {
  level: 'Beginner' | 'Club' | 'Expert'
  style: 'Solid' | 'Aggressive'
  description: string
}

const curatedOpeningProfiles: Record<string, OpeningProfile> = {
  'Italian Game': {
    level: 'Beginner',
    style: 'Aggressive',
    description: 'Develop the bishop towards f7 and look for chances in the centre.',
  },
  'Ruy Lopez': {
    level: 'Club',
    style: 'Solid',
    description: 'Put pressure on the knight defending e5 and develop with long-term plans.',
  },
  'Ponziani Opening': {
    level: 'Club',
    style: 'Aggressive',
    description: 'Prepare an early d4 and challenge Black for the centre.',
  },
  'Scotch Game': {
    level: 'Beginner',
    style: 'Aggressive',
    description: 'Open the centre early with d4 and develop actively.',
  },
  'English Opening': {
    level: 'Expert',
    style: 'Solid',
    description: 'Influence the centre from the flank with an early c4.',
  },
  'London System': {
    level: 'Beginner',
    style: 'Solid',
    description: 'Develop the bishop outside the pawn chain and build a dependable setup.',
  },
  "Queen's Gambit": {
    level: 'Club',
    style: 'Solid',
    description: 'Challenge the d5 pawn with c4 and fight for central space.',
  },
  'Réti Opening': {
    level: 'Expert',
    style: 'Solid',
    description: 'Start with Nf3 and keep the central pawn structure flexible.',
  },
  'Scandinavian Defense': {
    level: 'Beginner',
    style: 'Solid',
    description: 'Challenge the e4 pawn immediately with d5.',
  },
  'Caro-Kann Defense': {
    level: 'Beginner',
    style: 'Solid',
    description: 'Prepare d5 with c6 while keeping the light-squared bishop available.',
  },
  'Sicilian Defense': {
    level: 'Expert',
    style: 'Aggressive',
    description: 'Answer e4 with c5 and create an unbalanced fight for the centre.',
  },
  'French Defense': {
    level: 'Club',
    style: 'Solid',
    description: 'Build a central pawn chain and challenge White’s centre with c5.',
  },
  "King's Indian Defense": {
    level: 'Expert',
    style: 'Aggressive',
    description: 'Allow White central space and prepare a counterattack.',
  },
  "Queen's Gambit Declined": {
    level: 'Club',
    style: 'Solid',
    description: 'Support d5 with e6 and develop behind a strong centre.',
  },
  'Slav Defense': {
    level: 'Club',
    style: 'Solid',
    description: 'Defend d5 with c6 without blocking the light-squared bishop.',
  },
  'Nimzo-Indian Defense': {
    level: 'Expert',
    style: 'Solid',
    description: 'Pin the c3 knight and contest control of e4.',
  },
}

const BEGINNER_OPENINGS = new Set([
  "Bishop's Opening",
  'Center Game',
  'Four Knights Game',
  'Italian Game',
  "King's Pawn Game",
  "King's Pawn Opening",
  'London System',
  "Queen's Pawn",
  "Queen's Pawn Game",
  'Scotch Game',
  'Scandinavian Defense',
  'Three Knights Opening',
  'Vienna Game',
])

const EXPERT_OPENING_FAMILIES = [
  /^Benko Gambit/,
  /^Benoni Defense/,
  /^Catalan Opening/,
  /^Grünfeld Defense/,
  /^King's Indian (?:Attack|Defense)/,
  /^Nimzo-Indian Defense/,
  /^Semi-Slav Defense/,
  /^Sicilian Defense/,
]

function openingLevel(name: string): OpeningProfile['level'] {
  if (BEGINNER_OPENINGS.has(name)) return 'Beginner'
  if (EXPERT_OPENING_FAMILIES.some((family) => family.test(name))) return 'Expert'
  return 'Club'
}

const openingPlanDescriptions: Record<string, string> = {
  'Alekhine Defense': 'Black invites White to occupy the centre, then attacks the advanced pawns.',
  'Amar Opening': 'White develops flexibly and keeps the central pawns back for a later break.',
  'Amazon Attack': 'White brings the queen into the attack early and builds pressure against the centre.',
  'Amsterdam Attack': 'White builds a broad pawn centre and prepares to attack on the kingside.',
  "Anderssen's Opening": 'White prepares queenside expansion while keeping the central structure flexible.',
  'Australian Defense': 'Black develops from the flank and looks to undermine White’s central pawns.',
  'Barnes Defense': 'Black disrupts White’s centre early, accepting a weakened kingside for counterplay.',
  'Barnes Opening': 'White keeps the centre flexible and prepares an unusual kingside setup.',
  'Basque Opening': 'White fianchettoes a bishop to build long-range pressure against the centre.',
  'Benko Gambit': 'Black offers a pawn for lasting queenside pressure and active piece play.',
  'Benko Gambit Accepted':
    'White takes the offered pawn, while Black seeks open files and queenside pressure.',
  'Benko Gambit Declined':
    'White declines the pawn offer and develops solidly while keeping the centre compact.',
  'Benoni Defense':
    'Black gives White central space in exchange for an asymmetrical position and counterplay.',
  'Bird Opening': 'White builds a kingside attack around a forward pawn chain.',
  "Bishop's Opening": 'White develops the bishop actively and targets the kingside before the centre closes.',
  'Blackmar-Diemer Gambit':
    'White sacrifices a central pawn for rapid development, open lines and attacking chances.',
  'Blackmar-Diemer Gambit Accepted':
    'Black accepts the pawn offer and tries to hold the material against quick development.',
  'Blackmar-Diemer Gambit Declined':
    'Black refuses the pawn and challenges White’s attempt to seize the initiative.',
  'Blumenfeld Countergambit': 'Black offers a wing pawn to build a strong centre and active piece play.',
  'Blumenfeld Countergambit Accepted':
    'White accepts the wing-pawn offer, while Black aims to use the central space.',
  'Bogo-Indian Defense': 'Black uses an early pin to disrupt White’s development and pressure the centre.',
  'Bongcloud Attack':
    'An intentionally unorthodox setup that moves the king early for an unpredictable game.',
  'Borg Defense':
    'Black launches an early kingside attack, accepting structural weaknesses for surprise chances.',
  'Canard Opening': 'White builds an aggressive central formation and looks for a direct kingside attack.',
  'Carr Defense': 'Black provokes a kingside weakness and aims to undermine White’s central pawns.',
  'Catalan Opening': 'White fianchettoes a bishop and pressures Black’s queenside and central pawns.',
  'Center Game': 'White challenges the centre early and opens lines for rapid development.',
  'Center Game Accepted': 'Black accepts the central challenge, opening the position for active piece play.',
  'Clemenz Opening': 'White delays central commitments and prepares a flexible kingside setup.',
  'Colle System': 'White builds a compact centre, develops behind it and prepares a timely pawn break.',
  'Creepy Crawly Formation':
    'White builds a compact pawn formation and waits for the right moment to counterattack.',
  'Czech Defense': 'Black keeps a compact centre and prepares to undermine White’s pawn chain.',
  'Danish Gambit': 'White offers central pawns for quick development and open lines toward Black’s king.',
  'Danish Gambit Accepted':
    'Black takes the offered pawns and tries to withstand White’s lead in development.',
  'Danish Gambit Declined':
    'Black refuses the pawn offer and builds a sturdy centre against White’s initiative.',
  'Döry Defense':
    'Black uses an unusual piece outpost to disrupt White’s development and create central pressure.',
  'Dresden Opening': 'White gives up material for active pieces and immediate tactical chances.',
  'Duras Gambit': 'Black counterattacks immediately, trading king safety for sharp and open play.',
  'Dutch Defense': 'Black seeks kingside attacking chances with an ambitious, less secure pawn structure.',
  'East Indian Defense':
    'Black fianchettoes a bishop and keeps the position flexible before counterattacking.',
  'Elephant Gambit': 'Black strikes at the centre immediately and opens lines for active piece play.',
  'English Defense':
    'Black develops flexibly on the queenside and challenges White’s centre from a distance.',
  'English Orangutan': 'White expands on the queenside and uses the flank pawns to pressure the centre.',
  'Englund Gambit': 'Black offers a pawn to lure White into unfamiliar lines and create tactical chances.',
  'Englund Gambit Declined':
    'White declines the pawn offer and uses the extra space to build a central grip.',
  Formation: 'White builds a compact, fianchettoed setup and waits for a chance to counterattack.',
  'Four Knights Game': 'Both sides develop naturally and contest the centre in a balanced, open position.',
  'Fried Fox Defense': 'Black takes extreme risks with the king to disrupt White’s plans from the start.',
  'Global Opening': 'White uses a quiet flank setup and keeps several central plans available.',
  'Goldsmith Defense': 'Black chooses an offbeat setup to avoid main-line theory and provoke weaknesses.',
  'Grob Opening':
    'White launches an early kingside pawn storm to provoke weaknesses and create surprise chances.',
  'Grünfeld Defense': 'Black allows White a broad centre, then attacks it with pieces and pawn breaks.',
  'Gunderam Defense': 'Black supports the centre with the queen and prepares coordinated piece development.',
  'Hippopotamus Defense':
    'Black develops both bishops on long diagonals, inviting White forward before counterattacking.',
  'Horwitz Defense': 'Black builds a sturdy central pawn chain and keeps options open for counterplay.',
  'Hungarian Opening': 'White fianchettoes a bishop and influences the centre from a distance.',
  'Indian Defense':
    'Black yields central space temporarily and prepares to counterattack with active pieces.',
  'Irish Gambit': 'White sacrifices material early to seize the initiative before Black consolidates.',
  'Kádas Opening': 'White uses a flank-pawn advance to unsettle the opponent and keep the centre flexible.',
  'Kangaroo Defense': 'Black uses an early pin and flexible development to put pressure on White’s centre.',
  "King's Gambit": 'White offers a kingside pawn for rapid development and an open attack.',
  "King's Gambit Accepted": 'Black takes the pawn, accepting an open position and a race to develop.',
  "King's Gambit Declined": 'Black refuses the pawn and aims to keep a firm hold on the centre.',
  "King's Indian Attack":
    'White builds a kingside fianchetto and compact centre before launching a pawn attack.',
  "King's Knight Opening":
    'White develops quickly and contests the centre before choosing a fixed pawn structure.',
  "King's Pawn Game": 'White claims the centre and opens lines for rapid piece development.',
  "King's Pawn Opening": 'White develops actively and keeps the central structure flexible.',
  'Lasker Simul Special': 'White chooses an unusual fianchetto setup for a flexible, low-theory position.',
  'Latvian Gambit': 'Black counterattacks in the open game, trading solidity for sharp tactical chances.',
  'Latvian Gambit Accepted':
    'White accepts the gambit and aims to convert the extra material while meeting Black’s attack.',
  'Lemming Defense':
    'Black develops unconventionally and keeps the position flexible to sidestep main-line theory.',
  'Lion Defense': 'Black builds a compact centre and prepares a kingside counterattack with active pieces.',
  'Marienbad System': 'Black fianchettoes a bishop and uses long-range pressure to challenge White’s centre.',
  'Mexican Defense':
    'Black develops actively and prepares a central counterthrust before White consolidates.',
  'Mieses Opening': 'White keeps the central pawns flexible and develops before committing to a plan.',
  'Mikenas Defense': 'Black develops actively to challenge the centre and invite structural tension.',
  'Modern Defense':
    'Black allows White space, then undermines the centre with piece pressure and pawn breaks.',
  'Montevideo Defense': 'Black regroups to sidestep central pressure and prepares a later counterattack.',
  'Neo-Grünfeld Defense': 'Black allows a broad centre, then attacks it with long-range bishop pressure.',
  'Nimzo-Larsen Attack':
    'White fianchettoes a bishop to pressure the centre and keep the pawn structure flexible.',
  'Nimzowitsch Defense': 'Black challenges the centre from the flank and tempts White to overextend.',
  'Old Indian Defense':
    'Black builds a compact pawn centre and develops behind it before choosing a counterbreak.',
  'Owen Defense': 'Black fianchettoes a bishop to pressure White’s central pawns along the long diagonal.',
  'Paleface Attack': 'White builds a broad centre and gains space for an aggressive kingside setup.',
  "Petrov's Defense":
    'Black mirrors White’s central development and seeks an early, balanced exchange of tension.',
  'Philidor Defense': 'Black keeps a compact central structure and prepares to challenge White’s space.',
  'Pirc Defense': 'Black allows White space, fianchettoes a bishop and later strikes at the centre.',
  'Polish Defense': 'Black creates asymmetrical queenside play and challenges White’s centre from the flank.',
  'Polish Opening': 'White expands on the queenside and creates an unbalanced game from the flank.',
  'Portuguese Opening':
    'White develops the bishop actively and creates kingside pressure before the centre settles.',
  "Pseudo Queen's Indian Defense":
    'Black fianchettoes a bishop and controls central squares from the long diagonal.',
  'Pterodactyl Defense': 'Black fianchettoes a bishop and challenges the centre from the flank.',
  "Queen's Gambit Accepted":
    'Black takes the offered pawn, then aims to return it while developing actively.',
  "Queen's Indian Accelerated":
    'Black fianchettoes quickly and pressures the centre before White consolidates.',
  "Queen's Indian Defense":
    'Black fianchettoes the queenside bishop and controls central squares from a distance.',
  "Queen's Pawn": 'White builds a strong central presence while keeping development flexible.',
  "Queen's Pawn Game": 'White claims central space and develops behind a solid pawn structure.',
  'Rapport-Jobava System':
    'White develops the knights actively and builds quick pressure on the centre and kingside.',
  'Rat Defense': 'Black chooses a flexible setup and waits for a chance to challenge the centre.',
  'Richter-Veresov Attack':
    'White develops actively and pins a knight to create pressure against the central pawns.',
  'Robatsch Defense': 'Black fianchettoes a bishop and prepares to undermine White’s central space.',
  'Rubinstein Opening':
    'White builds a compact centre and develops the pieces behind it before opening the position.',
  'Saragossa Opening':
    'White supports the centre from the flank and preserves options for a later pawn break.',
  'Semi-Slav Defense': 'Black builds a strong centre while freeing the bishop, then prepares a timely break.',
  'Semi-Slav Defense Accepted':
    'Black accepts the central tension and seeks active piece play against White’s setup.',
  'Slav Indian': 'Black builds a solid pawn chain and seeks queenside expansion with active counterplay.',
  'Sodium Attack': 'White develops a knight unconventionally and keeps the central pawns flexible.',
  'St. George Defense': 'Black challenges the centre from the flank and aims for an imbalanced position.',
  'Tarrasch Defense': 'Black challenges the centre actively, accepting an isolated pawn for piece activity.',
  'Three Knights Opening':
    'Both sides develop quickly and contest the centre before choosing an open or closed game.',
  'Torre Attack': 'White pins a knight and builds pressure on the centre from a solid setup.',
  'Trompowsky Attack': 'White uses an early pin or exchange to disrupt Black’s central development.',
  'Valencia Opening': 'White builds a compact centre and develops flexibly before committing to an attack.',
  'Van Geet Opening': 'White develops a knight actively and keeps the central pawn structure flexible.',
  "Van't Kruijs Opening": 'White keeps the centre flexible and develops before choosing a pawn break.',
  'Vienna Gambit': 'White offers a pawn to open lines and build a quick kingside attack.',
  'Vienna Game': 'White develops actively and keeps both central expansion and a kingside attack available.',
  'Vulture Defense':
    'Black establishes an active piece outpost to disrupt White’s centre and create counterplay.',
  'Wade Defense': 'Black pins a knight early and puts pressure on White’s central development.',
  'Ware Defense': 'Black chooses an offbeat flank setup to avoid theory and keep the centre flexible.',
  'Ware Opening': 'White chooses an unusual flank setup and keeps the central structure flexible.',
  'Yusupov-Rubinstein System':
    'White develops behind a compact centre and prepares a well-timed central break.',
  'Zaire Defense': 'Black regroups with a flexible setup and prepares to counterattack White’s centre.',
  'Zukertort Defense': 'Black fianchettoes a bishop and challenges White’s central space from the flank.',
  'Zukertort Opening':
    'White develops flexibly and delays central commitments while keeping several pawn breaks available.',
}

function fallbackOpeningDescription(groupName: string): string {
  const description = openingPlanDescriptions[groupName]
  if (!description) throw new Error(`Opening plan description not found: ${groupName}`)
  return description
}

export const openingProfiles: Record<string, OpeningProfile> = Object.fromEntries(
  openingGroups.map((group) => [
    group.name,
    curatedOpeningProfiles[group.name] ?? {
      level: openingLevel(group.name),
      style: /\b(gambit|attack|countergambit)\b/i.test(group.name) ? 'Aggressive' : 'Solid',
      description: fallbackOpeningDescription(group.name),
    },
  ]),
)

for (const names of Object.values(recommendedGroups)) {
  for (const name of names) {
    if (!groups.has(name)) throw new Error(`Recommended opening not found: ${name}`)
    if (!openingProfiles[name]) throw new Error(`Recommended opening profile not found: ${name}`)
  }
}

export function openingGame(line: OpeningLine) {
  return parseGame(line.pgn)
}

const openingMoveSequences = openingLines.map((line) => ({
  line,
  moves: line.pgn.split(/\s+/).filter((token) => !/^\d+\.(?:\.\.)?$/.test(token)),
}))

export function findOpeningVariation(moves: readonly { san: string }[]): OpeningLine | undefined {
  let match: OpeningLine | undefined
  let matchLength = 0
  for (const candidate of openingMoveSequences) {
    if (
      candidate.moves.length > matchLength &&
      candidate.moves.length <= moves.length &&
      candidate.moves.every((san, index) => san === moves[index]!.san)
    ) {
      match = candidate.line
      matchLength = candidate.moves.length
    }
  }
  return match
}

function openingPieceCandidates(name: string): OpeningLine[] {
  const group = openingGroups.find((item) => item.name === name)
  if (!group) throw new Error(`Opening not found: ${name}`)
  const prefix = `${group.lines[0]!.pgn} `
  const continuations = openingLines.filter((line) => line.pgn.startsWith(prefix))
  return [...group.lines, ...continuations.filter((line) => curatedOpeningIds.has(line.id)), ...continuations]
}

function findOpeningPiece(candidates: OpeningLine[], side: Color) {
  for (const line of candidates) {
    if (!/(?:^|\s)[KQRBN][a-h1-8x]/.test(line.pgn)) continue
    const move = openingGame(line).moves.find((item) => item.color === side && /^[KQRBN]/.test(item.san))
    if (move) return { line, move }
  }
  return undefined
}

export function firstOpeningPiece(name: string, side: Color) {
  const example = findOpeningPiece(openingPieceCandidates(name), side)
  if (example) return example
  throw new Error(`No example ${side === 'w' ? 'white' : 'black'} piece move found for opening: ${name}`)
}

export function firstOpeningPieceExample(name: string, side: Color) {
  const candidates = openingPieceCandidates(name)
  const example = findOpeningPiece(candidates, side) ?? findOpeningPiece(candidates, side === 'w' ? 'b' : 'w')
  if (example) return example
  const line = candidates[0]
  if (!line) throw new Error(`No lines found for opening: ${name}`)
  const moves = openingGame(line).moves
  const move = moves.find((item) => item.color === side) ?? moves[0]
  if (!move) throw new Error(`No moves found for opening: ${name}`)
  return { line, move }
}
