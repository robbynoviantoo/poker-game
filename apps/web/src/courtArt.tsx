import type { Rank, Suit } from '@pokeran/game'

export type CourtRank = 'J' | 'Q' | 'K'
export type PipRank = Exclude<Rank, CourtRank>

const INK = '#1d2b2c'
const GOLD = '#c89b3c'
const CRIMSON = '#b74f4b'
const SKIN = '#faf5ea'

function HalfJack({ isRed }: { isRed: boolean }) {
  const robe = isRed ? CRIMSON : INK
  const accent = isRed ? INK : CRIMSON

  return (
    <g>
      {/* Left halberd (mirrors to bottom-right) */}
      <line x1="13" y1="12" x2="13" y2="78" stroke={GOLD} strokeWidth="2.1" strokeLinecap="round" />
      <path d="M13 8 L15.5 16 L10.5 16 Z" fill={INK} />
      <path d="M13 17 C20 17 22 22 21 29 C17 27 14 27 13 28 Z" fill={INK} stroke={GOLD} strokeWidth="0.8" />
      <path d="M13 19 L9 22 L13 25 Z" fill={GOLD} />

      {/* Feathered royal beret */}
      <path d="M24 22 C24 12 42 9 57 14 C62 16 61 23 54 24 L27 24 Z" fill={robe} stroke={INK} strokeWidth="1.2" />
      <path d="M28 15 C22 10 18 10 17 15 C21 15 24 17 27 20" fill={accent} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
      <rect x="27" y="21.5" width="27" height="3.2" rx="1.5" fill={GOLD} stroke={INK} strokeWidth="0.9" />

      {/* Hair & classical face */}
      <path d="M28 25 C25 31 25 39 29 44 L53 44 C57 38 56 30 52 25 Z" fill={GOLD} stroke={INK} strokeWidth="1.1" />
      <path d="M31 25 L50 25 L49 38 C48 43 44 45 40 45 C35 45 32 42 31 37 Z" fill={SKIN} stroke={INK} strokeWidth="1.1" />
      <path d="M34 31 Q36.5 29.5 39 31 M42 31 Q44.5 29.5 47 31" stroke={INK} strokeWidth="1.1" fill="none" strokeLinecap="round" />
      <circle cx="36.5" cy="32.5" r="1" fill={INK} />
      <circle cx="44.5" cy="32.5" r="1" fill={INK} />
      <path d="M40 31.5 L39 37 L41 37.5" stroke={INK} strokeWidth="1" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M37.5 40.5 Q40 41.5 43 40.5" stroke={INK} strokeWidth="1" fill="none" strokeLinecap="round" />

      {/* Patterned royal tunic */}
      <path d="M18 79 L21 51 C24 46 31 44 40 44 C50 44 58 47 62 53 L65 79 Z" fill={robe} stroke={INK} strokeWidth="1.2" />
      <path d="M31 44 L40 59 L49 44" fill={GOLD} stroke={INK} strokeWidth="1" strokeLinejoin="round" />
      <path d="M35 44 L40 53 L45 44 Z" fill={SKIN} stroke={INK} strokeWidth="0.9" />
      <path d="M27 52 L29 78 M53 52 L51 78" stroke={GOLD} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M36 59 L44 59 L46 78 L34 78 Z" fill={accent} stroke={GOLD} strokeWidth="1" />
      <polygon points="40,63 43,68 40,73 37,68" fill={GOLD} />

      {/* Gloved hand on halberd */}
      <circle cx="14.5" cy="55" r="3.6" fill={SKIN} stroke={INK} strokeWidth="1.1" />
      <path d="M18 55 L23 53" stroke={GOLD} strokeWidth="2.4" strokeLinecap="round" />
    </g>
  )
}

function HalfQueen({ isRed }: { isRed: boolean }) {
  const gown = isRed ? CRIMSON : INK
  const accent = isRed ? INK : CRIMSON

  return (
    <g>
      {/* Left Tudor rose emblem (mirrors to bottom-right) */}
      <path d="M15 32 L15 76" stroke={INK} strokeWidth="1.4" strokeLinecap="round" />
      <path d="M15 44 C10 42 9 38 13 38 C14.5 38 15 41 15 44 Z" fill={GOLD} stroke={INK} strokeWidth="0.9" />
      <circle cx="15" cy="25" r="6" fill={CRIMSON} stroke={INK} strokeWidth="1.1" />
      <circle cx="15" cy="25" r="3" fill={GOLD} stroke={INK} strokeWidth="0.9" />
      <circle cx="15" cy="25" r="1.2" fill={CRIMSON} />

      {/* Regal coronet & veil */}
      <path
        d="M27 23 L25 12 L32 17 L36 10 L40 16 L44 10 L48 17 L55 12 L53 23 Z"
        fill={GOLD}
        stroke={INK}
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <circle cx="40" cy="19.5" r="1.7" fill={CRIMSON} />
      <circle cx="32" cy="20" r="1.2" fill={INK} />
      <circle cx="48" cy="20" r="1.2" fill={INK} />

      {/* Crown veil & hair curls */}
      <path d="M26 23 C22 30 22 41 26 47 L54 47 C58 41 58 30 54 23 Z" fill={GOLD} stroke={INK} strokeWidth="1.1" />
      <path d="M25 25 C21 31 21 42 25 47" stroke={accent} strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M55 25 C59 31 59 42 55 47" stroke={accent} strokeWidth="2" fill="none" strokeLinecap="round" />

      {/* Face */}
      <path d="M31 24 L49 24 L48.5 37 C47.5 42.5 44 45 40 45 C36 45 32.5 42.5 31.5 37 Z" fill={SKIN} stroke={INK} strokeWidth="1.1" />
      <path d="M34 30.5 Q36.5 29 38.5 30.5 M41.5 30.5 Q43.5 29 46 30.5" stroke={INK} strokeWidth="1" fill="none" strokeLinecap="round" />
      <circle cx="36.3" cy="32" r="0.95" fill={INK} />
      <circle cx="43.7" cy="32" r="0.95" fill={INK} />
      <path d="M40 31.5 L39.2 36.5 L40.8 37" stroke={INK} strokeWidth="0.95" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M37.8 40.2 Q40 41.5 42.2 40.2" stroke={CRIMSON} strokeWidth="1.2" fill="none" strokeLinecap="round" />

      {/* Royal gown & collar */}
      <path d="M19 79 L22 52 C25 46.5 32 45 40 45 C48 45 55 46.5 58 52 L61 79 Z" fill={gown} stroke={INK} strokeWidth="1.2" />
      <path d="M30 45 L40 57 L50 45" fill={SKIN} stroke={GOLD} strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M31 56 L49 56 L51 78 L29 78 Z" fill={accent} stroke={GOLD} strokeWidth="1.1" />
      <path d="M40 57 L45 66 L40 75 L35 66 Z" fill={GOLD} />
      <circle cx="40" cy="66" r="2" fill={CRIMSON} />

      {/* Hand holding rose */}
      <circle cx="15.5" cy="56" r="3.4" fill={SKIN} stroke={INK} strokeWidth="1.1" />
      <path d="M18.5 56 L23 55" stroke={GOLD} strokeWidth="2.2" strokeLinecap="round" />
    </g>
  )
}

function HalfKing({ isRed }: { isRed: boolean }) {
  const mantle = isRed ? CRIMSON : INK
  const lining = isRed ? INK : CRIMSON

  return (
    <g>
      {/* Left sovereign sword (mirrors to bottom-right) */}
      <path d="M13 9 L16 16 L15.5 50 L10.5 50 L10 16 Z" fill={SKIN} stroke={INK} strokeWidth="1.1" strokeLinejoin="round" />
      <line x1="13" y1="13" x2="13" y2="48" stroke={INK} strokeWidth="0.85" />
      <path d="M7.5 50 L18.5 50" stroke={GOLD} strokeWidth="2.8" strokeLinecap="round" />
      <line x1="13" y1="51" x2="13" y2="62" stroke={GOLD} strokeWidth="2.2" />
      <circle cx="13" cy="63.5" r="2.2" fill={GOLD} stroke={INK} strokeWidth="0.9" />

      {/* Imperial jeweled crown */}
      <path d="M39.5 6.5 L40.5 6.5 M40 5 L40 9" stroke={GOLD} strokeWidth="1.5" strokeLinecap="round" />
      <path d="M25 22 C24 13 31 9 40 9 C49 9 56 13 55 22 Z" fill={CRIMSON} stroke={INK} strokeWidth="1.1" />
      <path
        d="M25 22 L24 14 L32 18 L40 10 L48 18 L56 14 L55 22 Z"
        fill={GOLD}
        stroke={INK}
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <rect x="25.5" y="21" width="29" height="3.6" rx="1.2" fill={GOLD} stroke={INK} strokeWidth="1" />
      <circle cx="40" cy="22.8" r="1.4" fill={CRIMSON} />
      <circle cx="32" cy="22.8" r="1.1" fill={INK} />
      <circle cx="48" cy="22.8" r="1.1" fill={INK} />

      {/* Hair, face & full king beard */}
      <path d="M26 24 C23 30 23 40 27 45 L53 45 C57 40 57 30 54 24 Z" fill={GOLD} stroke={INK} strokeWidth="1.1" />
      <path d="M30.5 25 L49.5 25 L48.5 39 C47.5 43.5 44 45.5 40 45.5 C36 45.5 32.5 43.5 31.5 39 Z" fill={SKIN} stroke={INK} strokeWidth="1.1" />
      <path d="M33.5 30 Q36 28.5 38.5 30 M41.5 30 Q44 28.5 46.5 30" stroke={INK} strokeWidth="1.15" fill="none" strokeLinecap="round" />
      <circle cx="36" cy="31.8" r="1" fill={INK} />
      <circle cx="44" cy="31.8" r="1" fill={INK} />
      <path d="M40 31 L39.2 36 L40.8 36.5" stroke={INK} strokeWidth="1" fill="none" strokeLinecap="round" />
      {/* Royal mustache & beard */}
      <path d="M30.5 37 C32 45.5 36 48 40 48 C44 48 48 45.5 49.5 37 C46.5 39 44 39.5 40 38.5 C36 39.5 33.5 39 30.5 37 Z" fill={GOLD} stroke={INK} strokeWidth="1" />
      <path d="M34 38.5 Q37 36.5 40 38.5 Q43 36.5 46 38.5" stroke={INK} strokeWidth="1.1" fill="none" strokeLinecap="round" />

      {/* Sovereign robe & ermine mantle */}
      <path d="M17 79 L20 51 C23 46.5 31 45 40 45 C49 45 57 46.5 60 51 L63 79 Z" fill={mantle} stroke={INK} strokeWidth="1.2" />
      <path d="M29 45.5 L35 78 L45 78 L51 45.5 Z" fill={lining} stroke={GOLD} strokeWidth="1.3" />
      <path d="M34 45.5 L40 53 L46 45.5 Z" fill={SKIN} stroke={INK} strokeWidth="0.9" />
      <path d="M24 52 L27 78 M56 52 L53 78" stroke={GOLD} strokeWidth="2.8" strokeLinecap="round" />
      <rect x="37.5" y="55" width="5" height="19" rx="1.5" fill={GOLD} />
      <circle cx="40" cy="64.5" r="2" fill={CRIMSON} />

      {/* Hand gripping sword hilt */}
      <circle cx="14.5" cy="56" r="3.6" fill={SKIN} stroke={INK} strokeWidth="1.1" />
      <path d="M18 56 L22.5 54" stroke={GOLD} strokeWidth="2.4" strokeLinecap="round" />
    </g>
  )
}

export function CourtCardArt({ rank, suit }: { rank: CourtRank; suit: Suit }) {
  const isRed = suit === 'hearts' || suit === 'diamonds'

  function renderHalf() {
    if (rank === 'J') return <HalfJack isRed={isRed} />
    if (rank === 'Q') return <HalfQueen isRed={isRed} />
    return <HalfKing isRed={isRed} />
  }

  return (
    <svg className="card-court-svg" viewBox="0 0 80 160" aria-hidden="true">
      {/* Subtle ivory-gold court backdrop */}
      <rect x="2" y="2" width="76" height="156" rx="3" fill="rgba(200, 155, 60, 0.05)" stroke={INK} strokeWidth="1.4" />
      <rect x="4.5" y="4.5" width="71" height="151" rx="1.8" fill="none" stroke={GOLD} strokeWidth="1.2" />

      {/* Top upright royal bust */}
      <g>{renderHalf()}</g>

      {/* Bottom 180-degree rotated symmetrical royal bust */}
      <g transform="rotate(180 40 80)">{renderHalf()}</g>

      {/* Ornamental midline sash */}
      <path d="M5 78.5 L40 81.5 L75 78.5" stroke={GOLD} strokeWidth="2" fill="none" />
      <path d="M5 81.5 L40 78.5 L75 81.5" stroke={INK} strokeWidth="1.2" fill="none" />
      <polygon points="40,75 45,80 40,85 35,80" fill={isRed ? CRIMSON : INK} stroke={GOLD} strokeWidth="1.2" />
    </svg>
  )
}

function SuitGlyph({ suit }: { suit: Suit }) {
  switch (suit) {
    case 'hearts':
      return (
        <path d="M0 8.5 C-2 6 -9.2 1.2 -9.2 -3.6 C-9.2 -6.8 -6.6 -9 -3.7 -9 C-1.7 -9 -0.4 -7.8 0 -6.4 C0.4 -7.8 1.7 -9 3.7 -9 C6.6 -9 9.2 -6.8 9.2 -3.6 C9.2 1.2 2 6 0 8.5 Z" />
      )
    case 'diamonds':
      return (
        <path d="M0 -9.5 C2.4 -4.5 4.8 -2 8.4 0 C4.8 2 2.4 4.5 0 9.5 C-2.4 4.5 -4.8 2 -8.4 0 C-4.8 -2 -2.4 -4.5 0 -9.5 Z" />
      )
    case 'spades':
      return (
        <path d="M0 -9.6 C2.5 -5.8 9 -1.2 9 3.1 C9 5.9 6.8 7.5 4.3 7.5 C2.7 7.5 1.5 6.7 1 5.6 C1.2 7.5 2.1 8.8 3.6 9.6 L-3.6 9.6 C-2.1 8.8 -1.2 7.5 -1 5.6 C-1.5 6.7 -2.7 7.5 -4.3 7.5 C-6.8 7.5 -9 5.9 -9 3.1 C-9 -1.2 -2.5 -5.8 0 -9.6 Z" />
      )
    case 'clubs':
      return (
        <path d="M0 -9.4 C2.7 -9.4 4.7 -7.5 4.7 -5 C4.7 -3.7 4.1 -2.6 3.2 -1.9 C3.8 -2.1 4.5 -2.2 5.2 -2.2 C7.6 -2.2 9.4 -0.3 9.4 2.1 C9.4 4.5 7.5 6.3 5.1 6.3 C3.4 6.3 1.9 5.3 1.2 3.9 C1.3 6.5 2.2 8.3 3.7 9.5 L-3.7 9.5 C-2.2 8.3 -1.3 6.5 -1.2 3.9 C-1.9 5.3 -3.4 6.3 -5.1 6.3 C-7.5 6.3 -9.4 4.5 -9.4 2.1 C-9.4 -0.3 -7.6 -2.2 -5.2 -2.2 C-4.5 -2.2 -3.8 -2.1 -3.2 -1.9 C-4.1 -2.6 -4.7 -3.7 -4.7 -5 C-4.7 -7.5 -2.7 -9.4 0 -9.4 Z" />
      )
  }
}

type PipSpot = readonly [x: number, y: number, inverted?: boolean, scale?: number]

const L = 22
const C = 40
const R = 58

const PIP_LAYOUTS: Record<PipRank, readonly PipSpot[]> = {
  A: [[C, 80, false, 2.9]],
  '2': [
    [C, 28, false, 1.56],
    [C, 132, true, 1.56]
  ],
  '3': [
    [C, 25, false, 1.5],
    [C, 80, false, 1.5],
    [C, 135, true, 1.5]
  ],
  '4': [
    [L, 28, false, 1.42],
    [R, 28, false, 1.42],
    [L, 132, true, 1.42],
    [R, 132, true, 1.42]
  ],
  '5': [
    [L, 25, false, 1.38],
    [R, 25, false, 1.38],
    [C, 80, false, 1.38],
    [L, 135, true, 1.38],
    [R, 135, true, 1.38]
  ],
  '6': [
    [L, 24, false, 1.38],
    [R, 24, false, 1.38],
    [L, 80, false, 1.38],
    [R, 80, false, 1.38],
    [L, 136, true, 1.38],
    [R, 136, true, 1.38]
  ],
  '7': [
    [L, 24, false, 1.34],
    [R, 24, false, 1.34],
    [C, 52, false, 1.34],
    [L, 80, false, 1.34],
    [R, 80, false, 1.34],
    [L, 136, true, 1.34],
    [R, 136, true, 1.34]
  ],
  '8': [
    [L, 24, false, 1.32],
    [R, 24, false, 1.32],
    [C, 52, false, 1.32],
    [L, 80, false, 1.32],
    [R, 80, false, 1.32],
    [C, 108, true, 1.32],
    [L, 136, true, 1.32],
    [R, 136, true, 1.32]
  ],
  '9': [
    [L, 20, false, 1.24],
    [R, 20, false, 1.24],
    [L, 60, false, 1.24],
    [R, 60, false, 1.24],
    [C, 80, false, 1.24],
    [L, 100, true, 1.24],
    [R, 100, true, 1.24],
    [L, 140, true, 1.24],
    [R, 140, true, 1.24]
  ],
  '10': [
    [L, 20, false, 1.2],
    [R, 20, false, 1.2],
    [C, 40, false, 1.2],
    [L, 60, false, 1.2],
    [R, 60, false, 1.2],
    [L, 100, true, 1.2],
    [R, 100, true, 1.2],
    [C, 120, true, 1.2],
    [L, 140, true, 1.2],
    [R, 140, true, 1.2]
  ]
}

/** Authentic playing-card center pip grid matching the exact numeric count and inverted bottom symmetry. */
export function PipCardArt({ rank, suit }: { rank: PipRank; suit: Suit }) {
  const spots = PIP_LAYOUTS[rank]
  return (
    <svg className="card-pips-svg" viewBox="0 0 80 160" aria-hidden="true">
      {spots.map(([x, y, inverted, scale = 1], index) => (
        <g
          key={index}
          transform={`translate(${x} ${y})${inverted ? ' rotate(180)' : ''}${scale !== 1 ? ` scale(${scale})` : ''}`}
          fill="currentColor"
        >
          <SuitGlyph suit={suit} />
        </g>
      ))}
    </svg>
  )
}
