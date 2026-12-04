export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const
export type Suit = (typeof SUITS)[number]

export const RANKS = ['2', 'A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3'] as const
export type Rank = (typeof RANKS)[number]

export type CombinationType = 'single' | 'double' | 'triple' | 'four' | 'run' | 'bomb'

export interface Card {
  id: string
  deckIndex: number
  rank: Rank
  suit: Suit
  playable?: boolean
}

export interface Combination {
  type: CombinationType
  cards: Card[]
  highRank: Rank
  length: number
  isBomb: boolean
}

export interface PlayRecord {
  playerId: string
  cards: Card[]
  combination: Combination
  playedAt: number
  autoContinue?: boolean
  autoPlayed?: boolean
  bombedPlayerId?: string
}

export interface RoomSettings {
  deckCount: number
  seatCount: number
  idleTimeoutSeconds: number
  loseOnLastCardTwo: boolean
}

export interface RoomListItem {
  roomId: string
  joinCode: string
  displayName: string
  status: 'lobby' | 'inRound' | 'betweenRounds'
  onlinePlayers: number
  seatCount: number
  availableSeats: number
  deckCount: number
}

export interface PlayerSnapshot {
  playerId: string
  seatCode: string
  displayName: string
  online: boolean
  afk?: boolean
  roundStatus: 'waiting' | 'active' | 'finished' | 'lost' | 'spectator' | 'skipped' | 'autoWinner'
  cardCount: number
  isHost: boolean
}

export interface RoundSnapshot {
  roundNumber: number
  phase: 'dealing' | 'playing' | 'inheritance' | 'bombWindow' | 'complete'
  activePlayerId: string | null
  openingPlayerId: string | null
  leadPlayerId: string | null
  turnMode: 'lead' | 'respond' | null
  lastPlay: PlayRecord | null
  playHistory: PlayRecord[]
  finishedOrder: string[]
  autoWinnerIds: string[]
  loserPlayerId: string | null
  passedPlayerIds: string[]
  discardedCards: Card[]
  turnDeadline: number | null
  inheritanceDeadline: number | null
  inheritanceSubmittedIds?: string[]
  inheritancePassedIds?: string[]
  bombWindowDeadline: number | null
  winnerReason: string | null
  paused?: boolean
}

export interface PublicRoomState {
  roomId: string
  joinCode: string
  displayName: string
  status: 'lobby' | 'inRound' | 'betweenRounds' | 'closed'
  settings: RoomSettings
  hostPlayerId: string
  players: PlayerSnapshot[]
  round: RoundSnapshot | null
}

export interface PrivateRoomState {
  public: PublicRoomState
  playerId: string
  seatCode: string
  hand: Card[]
  submittedInheritanceCards?: Card[]
  reconnectToken: string
}
