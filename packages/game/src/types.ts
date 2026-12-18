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
  inheritanceWin?: boolean
}

export interface InheritanceContenderSummary {
  playerId: string
  displayName: string
  cardCount: number
  isWinner: boolean
}

export interface InheritanceResult {
  id: string
  roundNumber: number
  resolvedAt: number
  fromPlayerId: string | null
  fromDisplayName: string
  inheritedCards: Card[]
  winnerPlayerId: string | null
  winnerDisplayName: string
  wonBySubmission: boolean
  winningCards: Card[]
  contenders: InheritanceContenderSummary[]
}

export interface RoomChatMessage {
  id: string
  playerId: string
  displayName: string
  text: string
  sentAt: number
  spectatorOnly?: boolean
  roundNumber?: number | null
}

export interface RoomSettings {
  deckCount: number
  seatCount: number
  idleTimeoutSeconds: number
  loseOnLastCardTwo: boolean
}

export interface RoomSettingsPatch {
  deckCount: number
  idleTimeoutSeconds: number
}

export interface RoomListItem {
  roomId: string
  joinCode: string
  displayName: string
  status: 'lobby' | 'shuffling' | 'inRound' | 'betweenRounds'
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
  spectatorOnly?: boolean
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
  dealtHands?: Record<string, Card[]>
  remainingHands?: Record<string, Card[]>
  lastInheritanceResult?: InheritanceResult | null
}

export interface PublicRoomState {
  roomId: string
  joinCode: string
  displayName: string
  status: 'lobby' | 'shuffling' | 'inRound' | 'betweenRounds' | 'closed'
  settings: RoomSettings
  pendingSettings?: RoomSettingsPatch | null
  hostPlayerId: string
  shufflerPlayerId?: string | null
  shuffleStartedAt?: number | null
  topLeaderPlayerId?: string | null
  lastLoserPlayerId?: string | null
  players: PlayerSnapshot[]
  round: RoundSnapshot | null
}

export interface PrivateRoomState {
  public: PublicRoomState
  playerId: string
  seatCode: string
  hand: Card[]
  submittedInheritanceCards?: Card[]
  spectatorHands?: Record<string, Card[]>
  reconnectToken: string
}
