import {
  canBeat,
  dealCards,
  discardThrees,
  evaluateCombination,
  findSmallestPlayableIds,
  hasBomb,
  hasPlayableCards,
  makeDeck,
  nextPlayer,
  shuffle,
  type Card,
  type Combination,
  type InheritanceResult,
  type PlayRecord,
  type RoomListItem,
  type PlayerSnapshot,
  type PrivateRoomState,
  type PublicRoomState,
  type RoomSettings,
  type RoundSnapshot
} from '@pokeran/game'
import { LeaderboardStore } from './leaderboard.ts'

const BOMB_WINDOW_DURATION_MS = 10000

type RoomSocket = {
  send(message: string): unknown
  close(): unknown
}

interface Player {
  playerId: string
  seatCode: string
  displayName: string
  reconnectToken: string
  online: boolean
  afk: boolean
  socket?: RoomSocket
  hand: Card[]
  roundStatus: PlayerSnapshot['roundStatus']
}

interface InternalRound extends RoundSnapshot {
  hands: Map<string, Card[]>
  initialHands: Map<string, Card[]>
  playersOrder: string[]
  inheritanceSubmissions: Map<string, { cards: Card[]; combination: Combination; playedAt: number }>
  inheritancePassedIds: string[]
  pausedTurnRemainingMs?: number | null
  pausedInheritanceRemainingMs?: number | null
  pausedBombRemainingMs?: number | null
  pausedBombSourcePlayerId?: string | null
}

export interface ClientMessage {
  type: string
  requestId?: string
  payload?: Record<string, unknown>
}

export class RoomJoinError extends Error {
  constructor(readonly code: 'ROOM_FULL' | 'ROOM_UNAVAILABLE' | 'SESSION_INVALID', message: string) {
    super(message)
  }
}

export class Room {
  readonly id: string
  readonly joinCode: string
  private displayName: string
  private hostPlayerId: string
  private readonly players = new Map<string, Player>()
  private readonly timers = new Set<ReturnType<typeof setTimeout>>()
  private turnTimer: ReturnType<typeof setTimeout> | null = null
  private inheritanceTimer: ReturnType<typeof setTimeout> | null = null
  private bombWindowTimer: ReturnType<typeof setTimeout> | null = null
  private round: InternalRound | null = null
  private status: PublicRoomState['status'] = 'lobby'
  private roundNumber = 0
  private readonly settings: RoomSettings
  private lastActivityAt: number
  private allOfflineSince: number | null = null

  constructor(
    id: string,
    joinCode: string,
    hostPlayerId: string,
    displayName: string,
    settings: RoomSettings,
    private readonly leaderboard: LeaderboardStore,
    private readonly now: () => number = Date.now
  ) {
    this.id = id
    this.joinCode = joinCode
    this.hostPlayerId = hostPlayerId
    this.displayName = displayName
    this.settings = settings
    this.lastActivityAt = this.now()
  }

  private touchActivity(): void {
    this.lastActivityAt = this.now()
  }

  private hasOnlinePlayers(): boolean {
    for (const player of this.players.values()) {
      if (player.online) return true
    }
    return false
  }

  private syncOfflineState(): void {
    if (this.isClosed()) {
      this.allOfflineSince = null
      return
    }
    if (this.hasOnlinePlayers()) {
      this.allOfflineSince = null
    } else if (this.allOfflineSince === null) {
      this.allOfflineSince = this.now()
    }
  }

  isExpired(currentTime: number, emptyRoomTtlMs: number, inactiveRoomTtlMs: number): boolean {
    if (this.isClosed()) return true
    if (this.allOfflineSince !== null && currentTime - this.allOfflineSince >= emptyRoomTtlMs) {
      return true
    }
    if (currentTime - this.lastActivityAt >= inactiveRoomTtlMs) {
      return true
    }
    return false
  }

  closeForInactivity(): void {
    if (this.isClosed()) return
    this.status = 'closed'
    this.allOfflineSince = null
    this.clearTimers()
    this.broadcastEvent({
      type: 'roomClosed',
      payload: { joinCode: this.joinCode, reason: 'inactive', leaderboard: this.getLeaderboard() }
    })
    for (const player of this.players.values()) {
      player.online = false
      player.socket = undefined
    }
  }

  addHost(displayName: string): { playerId: string; seatCode: string; reconnectToken: string } {
    return this.addPlayer(this.hostPlayerId, displayName, '01')
  }

  addPlayer(playerId: string, displayName: string, requestedSeat?: string): { playerId: string; seatCode: string; reconnectToken: string } {
    if (this.isClosed()) throw new RoomJoinError('ROOM_UNAVAILABLE', 'Room is no longer available')
    const trimmedName = displayName.trim() || 'Player'
    const normalizedName = trimmedName.toLowerCase()
    const requested = requestedSeat?.trim()
    const seatNumber = requested ? Number(requested) : Number.NaN
    const requestedCode = requested ? String(seatNumber).padStart(2, '0') : undefined
    if (requested && (!Number.isInteger(seatNumber) || seatNumber < 1 || seatNumber > this.settings.seatCount)) {
      throw new Error('Invalid seat')
    }
    const offlineMatch = [...this.players.values()].find(
      (player) => !player.online && player.displayName.trim().toLowerCase() === normalizedName
    )
    if (offlineMatch && (!requestedCode || offlineMatch.seatCode === requestedCode)) {
      const reconnectToken = crypto.randomUUID()
      offlineMatch.displayName = trimmedName
      offlineMatch.reconnectToken = reconnectToken
      this.leaderboard.registerPlayers(this.id, [{ playerId: offlineMatch.playerId, displayName: trimmedName }])
      this.touchActivity()
      this.syncOfflineState()
      return { playerId: offlineMatch.playerId, seatCode: offlineMatch.seatCode, reconnectToken }
    }
    if (this.players.size >= this.settings.seatCount) throw new RoomJoinError('ROOM_FULL', 'Room is full')
    const seatCode = requestedCode ?? this.findOpenSeat()
    if (this.playersForSeat(seatCode)) throw new Error('Seat is occupied')
    const reconnectToken = crypto.randomUUID()
    this.players.set(playerId, {
      playerId, seatCode, displayName: trimmedName, reconnectToken, online: true, afk: false, hand: [], roundStatus: 'waiting'
    })
    this.leaderboard.registerPlayers(this.id, [{ playerId, displayName: trimmedName }])
    this.touchActivity()
    this.syncOfflineState()
    return { playerId, seatCode, reconnectToken }
  }

  attach(playerId: string, token: string, socket: RoomSocket): void {
    if (this.isClosed()) throw new RoomJoinError('ROOM_UNAVAILABLE', 'Room is no longer available')
    const player = this.requirePlayer(playerId)
    if (player.reconnectToken !== token) throw new RoomJoinError('SESSION_INVALID', 'Saved player session is invalid')
    player.online = true
    player.afk = false
    player.socket = socket
    this.syncOfflineState()
    if (this.status === 'inRound' && this.round && this.round.phase === 'playing') {
      const activePlayer = this.round.activePlayerId ? this.players.get(this.round.activePlayerId) : undefined
      if (!activePlayer || !activePlayer.online || activePlayer.roundStatus !== 'active' || !hasPlayableCards(activePlayer.hand)) {
        if (this.round.turnMode === 'respond' && this.round.lastPlay) {
          const canSelfRespond = player.roundStatus === 'active'
            && hasPlayableCards(player.hand)
            && playerId !== this.round.leadPlayerId
            && !this.round.passedPlayerIds.includes(playerId)
          const nextResponder = canSelfRespond ? playerId : this.nextRespondEligible(this.round.leadPlayerId ?? playerId)
          if (nextResponder) {
            this.round.activePlayerId = nextResponder
          } else {
            this.resetTrickToLead(this.round.leadPlayerId ?? playerId)
          }
        } else {
          this.round.activePlayerId = player.roundStatus === 'active' && hasPlayableCards(player.hand)
            ? playerId
            : this.firstOnlineActive(this.round.playersOrder)
        }
        this.scheduleTurn()
      }
    }
    if (this.status === 'betweenRounds') {
      this.sendTo(playerId, { type: 'roomLeaderboard', payload: this.getLeaderboard() })
    }
    this.broadcast()
  }

  detach(playerId: string, socket?: RoomSocket): void {
    const player = this.requirePlayer(playerId)
    if (socket && player.socket && player.socket !== socket) return
    player.online = false
    player.socket = undefined
    this.syncOfflineState()
    if (playerId === this.hostPlayerId) this.transferHost()
    if (this.status === 'inRound' && this.round) {
      if (this.round.phase === 'playing') {
        if (this.round.activePlayerId === playerId) {
          this.skipCurrentPlayer()
          this.finishIfNeeded()
          if (this.status === 'inRound') this.scheduleTurn()
        } else if (
          this.round.turnMode === 'respond'
          && this.round.lastPlay
          && this.round.leadPlayerId !== playerId
          && this.onlineRespondersRemaining().length === 0
        ) {
          this.resetTrickToLead(this.round.leadPlayerId)
          this.finishIfNeeded()
          if (this.status === 'inRound') this.scheduleTurn()
        }
      } else if (this.round.phase === 'inheritance' && this.allInheritancePlayersResponded()) {
        this.resolveInheritance()
        return
      }
    }
    this.broadcast()
  }

  rename(playerId: string, name: string): void {
    this.requireHost(playerId)
    if (!name.trim()) throw new Error('Room name cannot be empty')
    this.displayName = name.trim().slice(0, 40)
    this.broadcast()
  }

  renamePlayer(playerId: string, name: string): void {
    const player = this.requirePlayer(playerId)
    const nextName = name.trim().slice(0, 24)
    if (!nextName) throw new Error('Player name cannot be empty')
    if (player.displayName === nextName) return
    player.displayName = nextName
    this.leaderboard.renamePlayer(this.id, playerId, nextName)
    this.broadcast({ type: 'roomLeaderboard', payload: this.getLeaderboard() })
  }

  kickPlayer(playerId: string, targetPlayerId: string): void {
    this.requireHost(playerId)
    if (!targetPlayerId || targetPlayerId === playerId) throw new Error('Cannot kick the room host')
    const target = this.requirePlayer(targetPlayerId)
    this.sendTo(targetPlayerId, {
      type: 'playerKicked',
      payload: { playerId: targetPlayerId, displayName: target.displayName }
    })
    this.removePlayer(target)
  }

  leave(playerId: string): void {
    const target = this.requirePlayer(playerId)
    this.sendTo(playerId, {
      type: 'roomLeft',
      payload: { playerId, joinCode: this.joinCode }
    })
    if (this.players.size <= 1) {
      target.online = false
      target.socket = undefined
      this.players.delete(playerId)
      this.round = null
      this.status = 'closed'
      this.allOfflineSince = null
      this.clearTimers()
      return
    }
    this.removePlayer(target)
  }

  private removePlayer(target: Player): void {
    const targetPlayerId = target.playerId
    const wasHost = targetPlayerId === this.hostPlayerId
    const round = this.round
    const wasActiveTurn = Boolean(this.status === 'inRound' && round?.activePlayerId === targetPlayerId)
    const wasBombWindowLeader = Boolean(this.status === 'inRound' && round?.phase === 'bombWindow' && round.leadPlayerId === targetPlayerId)
    if (this.status === 'inRound' && round && this.players.size > 2) {
      if (round.phase === 'playing' && wasActiveTurn) {
        this.skipCurrentPlayer()
      } else if (round.phase === 'playing' && round.turnMode === 'respond' && round.lastPlay && round.leadPlayerId !== targetPlayerId) {
        const respondersLeft = this.playersInRound().filter((p) => p.playerId !== round.leadPlayerId && p.playerId !== targetPlayerId)
        const passedLeft = respondersLeft.filter((p) => round.passedPlayerIds.includes(p.playerId))
        if (respondersLeft.length > 0 && passedLeft.length >= respondersLeft.length) {
          const leadPlayerId = round.leadPlayerId
          round.lastPlay = null
          round.passedPlayerIds = []
          const leadPlayer = leadPlayerId ? this.players.get(leadPlayerId) : undefined
          round.activePlayerId = leadPlayer && leadPlayer.roundStatus === 'active' && hasPlayableCards(leadPlayer.hand)
            ? leadPlayerId
            : leadPlayerId ? this.nextEligible(leadPlayerId) : this.firstActive(round.playersOrder)
          round.turnMode = 'lead'
        }
      }
    }

    target.socket = undefined
    this.players.delete(targetPlayerId)
    this.syncOfflineState()

    if (wasHost) {
      const remainingPlayers = [...this.players.values()]
      const onlinePlayers = remainingPlayers.filter((player) => player.online)
      const nextHostPool = onlinePlayers.length > 0 ? onlinePlayers : remainingPlayers
      if (nextHostPool.length > 0) {
        this.hostPlayerId = nextHostPool[Math.floor(Math.random() * nextHostPool.length)].playerId
        this.broadcastEvent({ type: 'hostChanged', payload: { playerId: this.hostPlayerId } })
      }
    }

    if (round) {
      round.hands.delete(targetPlayerId)
      round.initialHands.delete(targetPlayerId)
      round.inheritanceSubmissions.delete(targetPlayerId)
      round.playersOrder = round.playersOrder.filter((id) => id !== targetPlayerId)
      round.passedPlayerIds = round.passedPlayerIds.filter((id) => id !== targetPlayerId)
      round.inheritancePassedIds = round.inheritancePassedIds.filter((id) => id !== targetPlayerId)
      round.finishedOrder = round.finishedOrder.filter((id) => id !== targetPlayerId)
      round.autoWinnerIds = round.autoWinnerIds.filter((id) => id !== targetPlayerId)
      if (round.leadPlayerId === targetPlayerId) round.leadPlayerId = null
      if (round.loserPlayerId === targetPlayerId) round.loserPlayerId = null
      if (round.pausedBombSourcePlayerId === targetPlayerId) round.pausedBombSourcePlayerId = null
    }

    if (this.status === 'inRound') {
      if (this.players.size < 2) {
        this.clearTimers()
        this.round = null
        this.status = 'lobby'
        for (const remaining of this.players.values()) {
          remaining.hand = []
          remaining.roundStatus = 'waiting'
        }
      } else {
        if (round && wasBombWindowLeader && round.phase === 'bombWindow') {
          if (this.bombWindowTimer) {
            clearTimeout(this.bombWindowTimer)
            this.bombWindowTimer = null
          }
          round.phase = 'playing'
          round.bombWindowDeadline = null
          round.pausedBombRemainingMs = null
          round.lastPlay = null
          round.turnMode = 'lead'
          round.activePlayerId = this.firstOnlineActive(round.playersOrder) ?? this.firstActive(round.playersOrder)
        }
        this.finishIfNeeded()
        if (this.status === 'inRound' && round) {
          if (round.phase === 'inheritance' && !round.paused && this.allInheritancePlayersResponded()) {
            this.resolveInheritance()
            return
          }
          if (round.phase === 'playing' && (!round.activePlayerId || !this.players.has(round.activePlayerId))) {
            round.activePlayerId = this.firstOnlineActive(round.playersOrder) ?? this.firstActive(round.playersOrder)
            round.turnMode = 'lead'
          }
          if (!round.paused && (wasActiveTurn || wasBombWindowLeader || (round.phase === 'playing' && round.activePlayerId))) {
            this.scheduleTurn()
          }
        }
      }
    }

    this.broadcast({ type: 'playerRemoved', payload: { playerId: targetPlayerId, displayName: target.displayName } })
  }

  startRound(playerId: string): void {
    if (this.status === 'inRound') throw new Error('Round already running')
    if (this.roundNumber > 0 && playerId !== this.hostPlayerId && playerId !== this.round?.loserPlayerId) {
      throw new Error('Only the loser or host can start the next round')
    }
    this.beginRound()
  }

  restartRound(playerId: string): void {
    this.requireHost(playerId)
    const eligible = [...this.players.values()].filter((player) => player.online)
    if (eligible.length < 2) throw new Error('At least two online players are required')
    this.clearTimers()
    this.beginRound()
  }

  private beginRound(): void {
    if (this.roundNumber > 0) {
      const shuffledPlayers = shuffle([...this.players.values()])
      this.players.clear()
      shuffledPlayers.forEach((player, index) => {
        player.seatCode = String(index + 1).padStart(2, '0')
        this.players.set(player.playerId, player)
      })
    }
    const eligible = [...this.players.values()].filter((player) => player.online)
    if (eligible.length < 2) throw new Error('At least two online players are required')
    this.roundNumber += 1
    const cards = shuffle(makeDeck(this.settings.deckCount))
    const hands = dealCards(cards, eligible.map((player) => player.playerId))
    const { discarded, threeSpadeOwnerId } = discardThrees(hands)
    const initialHands = new Map<string, Card[]>()
    for (const [id, dealt] of hands.entries()) {
      initialHands.set(id, dealt.map((card) => ({ ...card })))
    }
    const eligibleIds = new Set(eligible.map((player) => player.playerId))
    for (const player of this.players.values()) {
      player.afk = false
      player.hand = hands.get(player.playerId) ?? []
      player.roundStatus = !eligibleIds.has(player.playerId)
        ? 'skipped'
        : hasPlayableCards(player.hand) ? 'active' : 'autoWinner'
    }
    const playersOrder = [...this.players.values()].map((player) => player.playerId)
    const autoWinnerIds = [...this.players.values()].filter((player) => eligibleIds.has(player.playerId) && !hasPlayableCards(player.hand)).map((player) => player.playerId)
    this.round = {
      roundNumber: this.roundNumber,
      phase: 'playing',
      activePlayerId: threeSpadeOwnerId && this.players.get(threeSpadeOwnerId) && hasPlayableCards(this.players.get(threeSpadeOwnerId)!.hand) ? threeSpadeOwnerId : this.firstActive(playersOrder),
      openingPlayerId: threeSpadeOwnerId,
      leadPlayerId: null,
      turnMode: 'lead',
      lastPlay: null,
      playHistory: [],
      finishedOrder: [],
      autoWinnerIds,
      loserPlayerId: null,
      passedPlayerIds: [],
      discardedCards: [],
      turnDeadline: null,
      inheritanceDeadline: null,
      bombWindowDeadline: null,
      winnerReason: autoWinnerIds.length ? 'three-card-auto-win' : null,
      hands,
      initialHands,
      playersOrder,
      inheritanceSubmissions: new Map(),
      inheritancePassedIds: []
    }
    this.status = 'inRound'
    this.finishIfNeeded()
    this.scheduleTurn()
    this.broadcast()
  }

  play(playerId: string, cardIds: string[], autoPlayed = false): void {
    const round = this.requireRound()
    if (round.paused) throw new Error('Game sedang dijeda oleh host')
    const player = this.requirePlayer(playerId)
    const inBombWindow = round.phase === 'bombWindow'
    const inInheritance = round.phase === 'inheritance'
    if (inBombWindow) {
      if (playerId === round.leadPlayerId || !player.online || player.roundStatus !== 'active' || !hasPlayableCards(player.hand)) {
        throw new Error('Not your turn')
      }
    } else if (inInheritance) {
      if (playerId === round.leadPlayerId || !player.online || player.roundStatus !== 'active' || !hasPlayableCards(player.hand)) {
        throw new Error('Not eligible for warisan')
      }
      if (round.inheritanceSubmissions.has(playerId)) {
        throw new Error('Anda sudah setor kartu untuk warisan')
      }
    } else if (round.activePlayerId !== playerId) {
      throw new Error('Not your turn')
    }
    const cards = cardIds.map((id) => player.hand.find((card) => card.id === id)).filter((card): card is Card => Boolean(card))
    if (cards.length !== cardIds.length) throw new Error('Card does not belong to player')
    if (cards.some((card) => card.playable === false)) throw new Error('Card is locked')
    const combination = evaluateCombination(cards, round.lastPlay?.combination ?? null)
    if (!combination || !canBeat(round.lastPlay?.combination ?? null, combination)) throw new Error('Invalid or weaker combination')
    if (inBombWindow && !combination.isBomb) throw new Error('Only a bomb can beat 2')

    if (inInheritance) {
      if (combination.isBomb) throw new Error('Invalid or weaker combination')
      player.afk = false
      round.inheritanceSubmissions.set(playerId, { cards, combination, playedAt: Date.now() })
      round.inheritancePassedIds = round.inheritancePassedIds.filter((id) => id !== playerId)
      if (this.allInheritancePlayersResponded()) {
        this.resolveInheritance()
      } else {
        this.broadcast()
      }
      return
    }
    if (!autoPlayed) player.afk = false
    player.hand = player.hand.filter((card) => !cardIds.includes(card.id))
    round.hands.set(playerId, player.hand)

    if (combination.isBomb) {
      const bombedPlayerId = round.leadPlayerId ?? round.lastPlay?.playerId ?? null
      const playRecord: PlayRecord = {
        playerId,
        cards,
        combination,
        playedAt: Date.now(),
        bombedPlayerId: bombedPlayerId ?? undefined
      }
      round.playHistory.push(playRecord)
      round.lastPlay = playRecord
      round.passedPlayerIds = []

      if (bombedPlayerId) {
        round.finishedOrder = round.finishedOrder.filter((id) => id !== bombedPlayerId)
        const bombedPlayer = this.players.get(bombedPlayerId)
        if (bombedPlayer) bombedPlayer.roundStatus = 'lost'
        round.loserPlayerId = bombedPlayerId
      }

      if (playerId !== bombedPlayerId && player.roundStatus === 'active') {
        player.roundStatus = 'finished'
        if (!round.finishedOrder.includes(playerId)) round.finishedOrder.push(playerId)
      }
      for (const other of this.players.values()) {
        if (other.playerId !== bombedPlayerId && other.roundStatus === 'active') {
          other.roundStatus = 'finished'
          if (!round.finishedOrder.includes(other.playerId)) round.finishedOrder.push(other.playerId)
        }
      }

      round.winnerReason = 'bombed'
      this.completeRound()
      return
    }

    const playedAllTwos = cards.every((card) => card.rank === '2')
    const lostOnLastTwo = !hasPlayableCards(player.hand) && playedAllTwos && this.settings.loseOnLastCardTwo
    if (!hasPlayableCards(player.hand)) {
      if (lostOnLastTwo) {
        player.roundStatus = 'lost'
        round.loserPlayerId = playerId
        round.winnerReason = 'last-card-two'
      } else {
        player.roundStatus = 'finished'
        round.finishedOrder.push(playerId)
      }
    }

    const opensBombWindow = combination.type === 'single' && combination.highRank === '2' && !lostOnLastTwo
    const autoContinue = !lostOnLastTwo && combination.highRank === '2' && !opensBombWindow
    const playRecord: PlayRecord = {
      playerId,
      cards,
      combination,
      playedAt: Date.now(),
      autoContinue,
      ...(autoPlayed ? { autoPlayed: true } : {})
    }
    round.playHistory.push(playRecord)

    if (lostOnLastTwo) {
      round.lastPlay = playRecord
      round.leadPlayerId = null
      round.passedPlayerIds = []
      this.finishIfNeeded()
      return
    }

    if (opensBombWindow) {
      // Hold single 2 for a fixed 10s bomb window regardless of whether opponents hold a bomb (prevents leaking hand info)
      round.lastPlay = playRecord
      round.leadPlayerId = playerId
      round.turnMode = 'respond'
      round.passedPlayerIds = []
      round.phase = 'bombWindow'
      round.activePlayerId = null
      round.turnDeadline = null
      round.inheritanceDeadline = null
      if (this.turnTimer) {
        clearTimeout(this.turnTimer)
        this.turnTimer = null
      }
      round.bombWindowDeadline = Date.now() + BOMB_WINDOW_DURATION_MS
      this.scheduleBombWindow(playerId)
      this.broadcast()
      return
    }

    if (autoContinue) {
      // Double/triple 2 or last-card-2 loss: cannot be bombed, so continue immediately in lead mode
      round.lastPlay = null
      round.leadPlayerId = null
      round.turnMode = 'lead'
      round.passedPlayerIds = []
      round.phase = 'playing'
      round.inheritanceDeadline = null
      round.bombWindowDeadline = null
      round.activePlayerId = player.online && player.roundStatus === 'active' && hasPlayableCards(player.hand)
        ? playerId
        : this.nextEligible(playerId) ?? this.firstOnlineActive(round.playersOrder)
    } else {
      round.lastPlay = playRecord
      round.leadPlayerId = playerId
      round.turnMode = 'respond'
      round.passedPlayerIds = []
      if (!hasPlayableCards(player.hand) && this.activePlayers().length > 1) {
        round.phase = 'inheritance'
        round.activePlayerId = null
        round.turnDeadline = null
        if (this.turnTimer) {
          clearTimeout(this.turnTimer)
          this.turnTimer = null
        }
        round.inheritanceSubmissions.clear()
        round.inheritancePassedIds = []
        round.inheritanceDeadline = Date.now() + 10000
        this.scheduleInheritance()
      } else {
        const nextResponder = this.nextRespondEligible(playerId)
        if (nextResponder) {
          round.activePlayerId = nextResponder
        } else {
          this.resetTrickToLead(playerId)
        }
      }
    }

    this.finishIfNeeded()
    if (this.status === 'inRound') this.scheduleTurn()
    this.broadcast()
  }

  claimBomb(playerId: string): void {
    const round = this.requireRound()
    if (round.paused) throw new Error('Game sedang dijeda oleh host')
    if (round.phase !== 'bombWindow') throw new Error('Bomb window is closed')
    const player = this.requirePlayer(playerId)
    if (playerId === round.leadPlayerId || !player.online || player.roundStatus !== 'active' || !hasPlayableCards(player.hand)) {
      throw new Error('Not eligible to bomb')
    }
    if (!hasBomb(player.hand)) throw new Error('You do not have a bomb')
    player.afk = false

    if (this.bombWindowTimer) {
      clearTimeout(this.bombWindowTimer)
      this.bombWindowTimer = null
    }
    round.phase = 'playing'
    round.bombWindowDeadline = null
    round.activePlayerId = playerId
    round.turnMode = 'respond'
    this.scheduleTurn(10)
    this.broadcast()
  }

  pass(playerId: string): void {
    const round = this.requireRound()
    if (round.paused) throw new Error('Game sedang dijeda oleh host')
    if (round.phase === 'bombWindow') throw new Error('Waiting for bomb window')
    if (round.phase === 'inheritance') {
      const player = this.requirePlayer(playerId)
      if (playerId === round.leadPlayerId || !player.online || player.roundStatus !== 'active' || !hasPlayableCards(player.hand)) {
        throw new Error('Not eligible for warisan')
      }
      if (round.inheritanceSubmissions.has(playerId)) {
        throw new Error('Anda sudah setor kartu untuk warisan')
      }
      if (!round.inheritancePassedIds.includes(playerId)) {
        round.inheritancePassedIds.push(playerId)
      }
      if (this.allInheritancePlayersResponded()) {
        this.resolveInheritance()
      } else {
        this.broadcast()
      }
      return
    }
    if (round.activePlayerId !== playerId) throw new Error('Not your turn')
    if (!round.lastPlay) throw new Error('Cannot pass before the first play')
    this.requirePlayer(playerId).afk = false
    this.passCurrentPlayer(playerId)
    this.finishIfNeeded()
    if (this.status === 'inRound') this.scheduleTurn()
    this.broadcast()
  }

  private passCurrentPlayer(playerId: string): void {
    const round = this.requireRound()
    if (!round.passedPlayerIds.includes(playerId)) {
      round.passedPlayerIds.push(playerId)
    }
    if (round.lastPlay?.combination.highRank === '2') {
      this.resetTrickToLead(round.leadPlayerId)
      return
    }
    const nextResponder = this.nextRespondEligible(playerId)
    if (!nextResponder) {
      this.resetTrickToLead(round.leadPlayerId)
      return
    }
    round.activePlayerId = nextResponder
    round.turnMode = 'respond'
  }

  private resetTrickToLead(preferredLeaderId: string | null): void {
    const round = this.round
    if (!round) return
    if (round.phase === 'inheritance') {
      round.phase = 'playing'
      round.inheritanceDeadline = null
      if (this.inheritanceTimer) {
        clearTimeout(this.inheritanceTimer)
        this.inheritanceTimer = null
      }
    }
    round.lastPlay = null
    round.leadPlayerId = null
    round.passedPlayerIds = []
    round.turnMode = 'lead'
    const preferred = preferredLeaderId ? this.players.get(preferredLeaderId) : undefined
    if (preferred?.online && preferred.roundStatus === 'active' && hasPlayableCards(preferred.hand)) {
      round.activePlayerId = preferred.playerId
    } else if (preferredLeaderId) {
      round.activePlayerId = this.nextEligible(preferredLeaderId) ?? this.firstOnlineActive(round.playersOrder)
    } else {
      round.activePlayerId = this.firstOnlineActive(round.playersOrder)
    }
  }

  private playersInRound(): Player[] {
    return [...this.players.values()].filter((player) =>
      player.roundStatus === 'active' && hasPlayableCards(player.hand)
      || player.playerId === this.round?.leadPlayerId && (player.roundStatus === 'finished' || player.roundStatus === 'lost')
    )
  }

  private skipCurrentPlayer(): void {
    const round = this.round
    const playerId = round?.activePlayerId
    if (!round || !playerId) return
    if (round.lastPlay && round.turnMode === 'respond') {
      this.passCurrentPlayer(playerId)
      return
    }
    round.activePlayerId = this.nextEligible(playerId)
    round.turnMode = 'lead'
  }

  getLeaderboard(): unknown[] {
    return this.leaderboard.get(this.id)
  }

  isClosed(): boolean {
    return this.status === 'closed'
  }

  getListItem(): RoomListItem {
    const onlinePlayers = [...this.players.values()].filter((player) => player.online).length
    return {
      roomId: this.id,
      joinCode: this.joinCode,
      displayName: this.displayName,
      status: this.status === 'closed' ? 'lobby' : this.status,
      onlinePlayers,
      seatCount: this.settings.seatCount,
      availableSeats: this.settings.seatCount - this.players.size,
      deckCount: this.settings.deckCount
    }
  }

  close(playerId: string): void {
    this.requireHost(playerId)
    this.status = 'closed'
    this.allOfflineSince = null
    this.clearTimers()
    this.broadcastEvent({ type: 'roomClosed', payload: { joinCode: this.joinCode, leaderboard: this.getLeaderboard() } })
    for (const player of this.players.values()) {
      player.online = false
      player.socket = undefined
    }
  }

  pauseGame(playerId: string): void {
    this.requireHost(playerId)
    const round = this.requireRound()
    if (round.paused) return
    const now = Date.now()
    round.pausedTurnRemainingMs = round.phase === 'playing' && round.turnDeadline
      ? Math.max(1000, round.turnDeadline - now)
      : null
    round.pausedInheritanceRemainingMs = round.phase === 'inheritance' && round.inheritanceDeadline
      ? Math.max(1000, round.inheritanceDeadline - now)
      : null
    round.pausedBombRemainingMs = round.phase === 'bombWindow' && round.bombWindowDeadline
      ? Math.max(1000, round.bombWindowDeadline - now)
      : null
    round.pausedBombSourcePlayerId = round.phase === 'bombWindow' ? round.leadPlayerId : null
    this.clearTimers()
    round.turnDeadline = null
    round.inheritanceDeadline = null
    round.bombWindowDeadline = null
    round.paused = true
    this.broadcast()
  }

  resumeGame(playerId: string): void {
    this.requireHost(playerId)
    const round = this.requireRound()
    if (!round.paused) return
    round.paused = false
    const now = Date.now()
    if (round.phase === 'playing') {
      const remainingMs = round.pausedTurnRemainingMs ?? Math.max(1, this.settings.idleTimeoutSeconds) * 1000
      round.pausedTurnRemainingMs = null
      this.scheduleTurnMs(remainingMs)
    } else if (round.phase === 'inheritance') {
      const remainingMs = round.pausedInheritanceRemainingMs ?? 10000
      round.pausedInheritanceRemainingMs = null
      round.inheritanceDeadline = now + remainingMs
      this.scheduleInheritance(remainingMs)
    } else if (round.phase === 'bombWindow') {
      const remainingMs = round.pausedBombRemainingMs ?? BOMB_WINDOW_DURATION_MS
      const sourceId = round.pausedBombSourcePlayerId ?? round.leadPlayerId ?? ''
      round.pausedBombRemainingMs = null
      round.pausedBombSourcePlayerId = null
      round.bombWindowDeadline = now + remainingMs
      this.scheduleBombWindow(sourceId, remainingMs)
    }
    this.broadcast()
  }

  cancelAfk(playerId: string): void {
    const player = this.requirePlayer(playerId)
    if (!player.afk) return
    player.afk = false
    if (this.status === 'inRound' && this.round && !this.round.paused && this.round.phase === 'playing' && this.round.activePlayerId === playerId) {
      this.scheduleTurn()
    }
    this.broadcast()
  }

  handle(playerId: string, message: ClientMessage): void {
    if (this.isClosed()) throw new RoomJoinError('ROOM_UNAVAILABLE', 'Room is no longer available')
    if (message.type !== 'getRoomLeaderboard' && this.players.has(playerId)) {
      this.touchActivity()
    }
    const payload = message.payload ?? {}
    switch (message.type) {
      case 'renameRoom': this.rename(playerId, String(payload.name ?? '')); break
      case 'renamePlayer': this.renamePlayer(playerId, String(payload.name ?? '')); break
      case 'startRound': this.startRound(playerId); break
      case 'restartRound': this.restartRound(playerId); break
      case 'pauseGame': this.pauseGame(playerId); break
      case 'resumeGame': this.resumeGame(playerId); break
      case 'cancelAfk': this.cancelAfk(playerId); break
      case 'playCards': this.play(playerId, Array.isArray(payload.cardIds) ? payload.cardIds.map(String) : []); break
      case 'claimBomb': this.claimBomb(playerId); break
      case 'pass': this.pass(playerId); break
      case 'getRoomLeaderboard': this.sendTo(playerId, { type: 'roomLeaderboard', payload: this.getLeaderboard() }); break
      case 'sendEmote': this.sendEmote(playerId, String(payload.emote ?? '')); break
      case 'playSoundboard': this.playSoundboard(playerId, String(payload.clipId ?? ''), String(payload.clipName ?? '')); break
      case 'kickPlayer': this.kickPlayer(playerId, String(payload.targetPlayerId ?? '')); break
      case 'leaveRoom': this.leave(playerId); break
      case 'closeRoom': this.close(playerId); break
      default: throw new Error(`Unknown action: ${message.type}`)
    }
  }

  private finishIfNeeded(): void {
    const round = this.round
    if (!round) return
    const active = this.activePlayers()
    if (round.phase === 'bombWindow' || (round.phase === 'inheritance' && active.length > 1 && !round.loserPlayerId)) return
    if (round.loserPlayerId) {
      for (const remaining of active) {
        remaining.roundStatus = 'finished'
        if (!round.finishedOrder.includes(remaining.playerId)) {
          round.finishedOrder.push(remaining.playerId)
        }
      }
      this.completeRound()
      return
    }
    if (active.length <= 1) {
      const remaining = active[0]
      if (remaining) {
        remaining.roundStatus = 'lost'
        round.loserPlayerId = remaining.playerId
      }
      this.completeRound()
    }
  }

  private completeRound(): void {
    const round = this.round
    if (!round) return
    this.clearTimers()
    round.phase = 'complete'
    this.status = 'betweenRounds'
    round.activePlayerId = null
    round.turnDeadline = null
    round.inheritanceDeadline = null
    round.bombWindowDeadline = null
    round.turnMode = null
    this.leaderboard.recordRound(this.id, this.toRoundSnapshot(), [...this.players.values()])
    this.broadcast({ type: 'roomLeaderboard', payload: this.getLeaderboard() })
  }

  private scheduleBombWindow(sourcePlayerId: string, durationMs = BOMB_WINDOW_DURATION_MS): void {
    if (this.bombWindowTimer) clearTimeout(this.bombWindowTimer)
    this.bombWindowTimer = setTimeout(() => {
      this.bombWindowTimer = null
      const round = this.round
      if (!round || round.paused || round.phase !== 'bombWindow') return
      round.phase = 'playing'
      round.bombWindowDeadline = null
      round.lastPlay = null
      round.leadPlayerId = null
      round.passedPlayerIds = []
      round.turnMode = 'lead'
      const source = this.players.get(sourcePlayerId)
      round.activePlayerId =
        source?.online && source.roundStatus === 'active' && hasPlayableCards(source.hand)
          ? sourcePlayerId
          : this.nextEligible(sourcePlayerId) ?? this.firstOnlineActive(round.playersOrder)
      this.finishIfNeeded()
      if (this.status === 'inRound') {
        this.scheduleTurn()
        this.broadcast()
      }
    }, Math.max(50, durationMs))
  }

  private eligibleInheritancePlayers(): Player[] {
    const round = this.round
    if (!round) return []
    return [...this.players.values()].filter((player) =>
      player.online && player.roundStatus === 'active' && hasPlayableCards(player.hand) && player.playerId !== round.leadPlayerId
    )
  }

  private allInheritancePlayersResponded(): boolean {
    const round = this.round
    if (!round) return false
    const eligible = this.eligibleInheritancePlayers()
    return eligible.every((player) =>
      round.inheritanceSubmissions.has(player.playerId) || round.inheritancePassedIds.includes(player.playerId)
    )
  }

  private resolveInheritance(): void {
    if (this.inheritanceTimer) {
      clearTimeout(this.inheritanceTimer)
      this.inheritanceTimer = null
    }
    const round = this.round
    if (!round || round.phase !== 'inheritance') return

    const leadSourceId = round.leadPlayerId ?? round.lastPlay?.playerId ?? round.playersOrder[0]
    const fromDisplayName = (leadSourceId ? this.players.get(leadSourceId)?.displayName : undefined) ?? 'Pemain'
    const inheritedCards = round.lastPlay?.cards ? round.lastPlay.cards.map((card) => ({ ...card })) : []
    const submissions = [...round.inheritanceSubmissions.entries()]
      .filter(([playerId]) => {
        const player = this.players.get(playerId)
        return Boolean(player && player.roundStatus === 'active' && hasPlayableCards(player.hand))
      })
      .map(([playerId, data]) => ({ playerId, ...data }))

    round.inheritanceSubmissions.clear()
    round.inheritancePassedIds = []
    round.inheritanceDeadline = null
    round.phase = 'playing'

    let resolution: InheritanceResult
    const now = Date.now()

    if (submissions.length > 0) {
      submissions.sort((left, right) => left.playedAt - right.playedAt)
      let winner = submissions[0]
      for (const candidate of submissions.slice(1)) {
        if (canBeat(winner.combination, candidate.combination)) {
          winner = candidate
        }
      }

      const winnerPlayer = this.requirePlayer(winner.playerId)
      const playedIds = new Set(winner.cards.map((card) => card.id))
      winnerPlayer.hand = winnerPlayer.hand.filter((card) => !playedIds.has(card.id))
      round.hands.set(winner.playerId, winnerPlayer.hand)

      const winRecord: PlayRecord = {
        playerId: winner.playerId,
        cards: winner.cards,
        combination: winner.combination,
        playedAt: now,
        inheritanceWin: true
      }
      round.playHistory.push(winRecord)

      if (!hasPlayableCards(winnerPlayer.hand)) {
        const lostOnLastTwo = winner.cards.every((card) => card.rank === '2') && this.settings.loseOnLastCardTwo
        if (lostOnLastTwo) {
          winnerPlayer.roundStatus = 'lost'
          round.loserPlayerId = winner.playerId
          round.winnerReason = 'last-card-two'
        } else {
          winnerPlayer.roundStatus = 'finished'
          round.finishedOrder.push(winner.playerId)
        }
      }

      round.lastPlay = null
      round.leadPlayerId = null
      round.passedPlayerIds = []
      round.turnMode = 'lead'
      round.activePlayerId = winnerPlayer.online && winnerPlayer.roundStatus === 'active' && hasPlayableCards(winnerPlayer.hand)
        ? winner.playerId
        : this.nextEligible(winner.playerId) ?? this.firstOnlineActive(round.playersOrder)

      resolution = {
        id: crypto.randomUUID(),
        roundNumber: round.roundNumber,
        resolvedAt: now,
        fromPlayerId: leadSourceId ?? null,
        fromDisplayName,
        inheritedCards,
        winnerPlayerId: winner.playerId,
        winnerDisplayName: winnerPlayer.displayName,
        wonBySubmission: true,
        winningCards: winner.cards.map((card) => ({ ...card })),
        contenders: submissions.map((sub) => ({
          playerId: sub.playerId,
          displayName: this.players.get(sub.playerId)?.displayName ?? 'Pemain',
          cardCount: sub.cards.length,
          isWinner: sub.playerId === winner.playerId
        }))
      }
    } else {
      round.lastPlay = null
      round.leadPlayerId = null
      round.passedPlayerIds = []
      round.turnMode = 'lead'
      const fallbackId = this.nextEligible(leadSourceId) ?? this.firstOnlineActive(round.playersOrder)
      round.activePlayerId = fallbackId
      const fallbackPlayer = fallbackId ? this.players.get(fallbackId) : undefined

      resolution = {
        id: crypto.randomUUID(),
        roundNumber: round.roundNumber,
        resolvedAt: now,
        fromPlayerId: leadSourceId ?? null,
        fromDisplayName,
        inheritedCards,
        winnerPlayerId: fallbackId ?? null,
        winnerDisplayName: fallbackPlayer?.displayName ?? 'Pemain',
        wonBySubmission: false,
        winningCards: [],
        contenders: []
      }
    }

    round.lastInheritanceResult = resolution
    this.broadcastEvent({ type: 'inheritanceResolved', payload: resolution })
    this.finishIfNeeded()
    if (this.status === 'inRound') {
      this.scheduleTurn()
      this.broadcast()
    }
  }

  private scheduleInheritance(durationMs = 10000): void {
    if (this.inheritanceTimer) clearTimeout(this.inheritanceTimer)
    this.inheritanceTimer = setTimeout(() => {
      this.inheritanceTimer = null
      if (this.round?.paused) return
      this.resolveInheritance()
    }, Math.max(50, durationMs))
  }

  private scheduleTurn(durationSeconds = this.settings.idleTimeoutSeconds): void {
    const activePlayer = this.round?.activePlayerId ? this.players.get(this.round.activePlayerId) : undefined
    const baseMs = Math.max(1, durationSeconds) * 1000
    const waitMs = activePlayer?.afk ? Math.min(2000, baseMs) : baseMs
    this.scheduleTurnMs(waitMs)
  }

  private scheduleTurnMs(durationMs: number): void {
    if (this.turnTimer) clearTimeout(this.turnTimer)
    if (!this.round || this.round.paused || !this.round.activePlayerId || this.round.phase !== 'playing') return
    const waitMs = Math.max(20, durationMs)
    this.round.turnDeadline = Date.now() + waitMs
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null
      if (!this.round || this.round.paused || !this.round.activePlayerId || this.round.phase !== 'playing') return
      const timedOutPlayerId = this.round.activePlayerId
      const timedOutPlayer = this.players.get(timedOutPlayerId)
      if (timedOutPlayer) timedOutPlayer.afk = true
      const autoCardIds = timedOutPlayer && timedOutPlayer.roundStatus === 'active' && hasPlayableCards(timedOutPlayer.hand)
        ? findSmallestPlayableIds(timedOutPlayer.hand, this.round.lastPlay?.combination ?? null)
        : null
      if (autoCardIds && autoCardIds.length > 0) {
        try {
          this.play(timedOutPlayerId, autoCardIds, true)
          return
        } catch {
          // fallback to skip if auto-play could not execute
        }
      }
      this.skipCurrentPlayer()
      this.finishIfNeeded()
      if (this.status === 'inRound') {
        this.scheduleTurn()
        this.broadcast({ type: 'turnTimeout' })
      }
    }, waitMs)
  }

  private nextRespondEligible(currentId: string): string | null {
    const round = this.round
    if (!round) return null
    return nextPlayer(round.playersOrder, currentId, (playerId) => {
      if (playerId === round.leadPlayerId || round.passedPlayerIds.includes(playerId)) return false
      const player = this.players.get(playerId)
      return Boolean(player?.online && player.roundStatus === 'active' && hasPlayableCards(player.hand))
    })
  }

  private onlineRespondersRemaining(): Player[] {
    const round = this.round
    if (!round) return []
    return [...this.players.values()].filter((player) =>
      player.online
      && player.roundStatus === 'active'
      && hasPlayableCards(player.hand)
      && player.playerId !== round.leadPlayerId
      && !round.passedPlayerIds.includes(player.playerId)
    )
  }

  private nextEligible(currentId: string): string | null {
    const next = nextPlayer(this.round?.playersOrder ?? [...this.players.keys()], currentId, (playerId) => {
      const player = this.players.get(playerId)
      return Boolean(player?.online && player.roundStatus === 'active' && hasPlayableCards(player.hand))
    })
    return next
  }

  private activePlayers(): Player[] {
    return [...this.players.values()].filter((player) => player.roundStatus === 'active' && hasPlayableCards(player.hand))
  }

  private firstActive(order: string[]): string | null {
    return order.find((playerId) => {
      const player = this.players.get(playerId)
      return player?.roundStatus === 'active' && hasPlayableCards(player.hand)
    }) ?? null
  }

  private firstOnlineActive(order: string[]): string | null {
    return order.find((playerId) => {
      const player = this.players.get(playerId)
      return Boolean(player?.online && player.roundStatus === 'active' && hasPlayableCards(player.hand))
    }) ?? null
  }

  reconnect(playerId: string, token: string, socket: RoomSocket): void {
    this.attach(playerId, token, socket)
  }

  private transferHost(): void {
    const online = [...this.players.values()].filter((player) => player.online)
    if (online.length) {
      this.hostPlayerId = online[Math.floor(Math.random() * online.length)].playerId
      this.broadcast({ type: 'hostChanged', payload: { playerId: this.hostPlayerId } })
    }
  }

  private findOpenSeat(): string {
    for (let index = 1; index <= this.settings.seatCount; index += 1) {
      const seat = String(index).padStart(2, '0')
      if (!this.playersForSeat(seat)) return seat
    }
    throw new Error('Room is full')
  }

  private playersForSeat(seatCode: string): Player | undefined {
    return [...this.players.values()].find((player) => player.seatCode === seatCode)
  }

  private requirePlayer(playerId: string): Player {
    const player = this.players.get(playerId)
    if (!player) throw new Error('Player not found')
    return player
  }

  private requireHost(playerId: string): void {
    if (playerId !== this.hostPlayerId) throw new Error('Host permission required')
  }

  private requireRound(): InternalRound {
    if (!this.round || this.status !== 'inRound') throw new Error('No active round')
    return this.round
  }

  private toRoundSnapshot(): RoundSnapshot {
    const {
      hands: _hands,
      initialHands,
      playersOrder: _playersOrder,
      inheritanceSubmissions,
      pausedTurnRemainingMs: _pausedTurnRemainingMs,
      pausedInheritanceRemainingMs: _pausedInheritanceRemainingMs,
      pausedBombRemainingMs: _pausedBombRemainingMs,
      pausedBombSourcePlayerId: _pausedBombSourcePlayerId,
      ...snapshot
    } = this.round as InternalRound
    const isComplete = snapshot.phase === 'complete'
    return {
      ...snapshot,
      inheritanceSubmittedIds: [...inheritanceSubmissions.keys()],
      ...(isComplete
        ? {
            dealtHands: Object.fromEntries([...initialHands.entries()].map(([id, cards]) => [id, [...cards]])),
            remainingHands: Object.fromEntries([...this.players.values()].map((p) => [p.playerId, [...p.hand]]))
          }
        : {})
    }
  }

  private toPublic(): PublicRoomState {
    return {
      roomId: this.id,
      joinCode: this.joinCode,
      displayName: this.displayName,
      status: this.status,
      settings: this.settings,
      hostPlayerId: this.hostPlayerId,
      players: [...this.players.values()].map((player) => ({
        playerId: player.playerId,
        seatCode: player.seatCode,
        displayName: player.displayName,
        online: player.online,
        afk: player.afk,
        roundStatus: player.roundStatus,
        cardCount: player.hand.length,
        isHost: player.playerId === this.hostPlayerId
      })),
      round: this.round ? this.toRoundSnapshot() : null
    }
  }

  private toPrivate(playerId: string): PrivateRoomState {
    const player = this.requirePlayer(playerId)
    const canSpectateOpponents = this.status === 'inRound'
      && Boolean(this.round)
      && (player.roundStatus === 'finished' || player.roundStatus === 'autoWinner')
    const spectatorHands = canSpectateOpponents
      ? Object.fromEntries(
          [...this.players.values()]
            .filter((other) => other.playerId !== playerId && other.roundStatus === 'active')
            .map((other) => [other.playerId, [...other.hand]])
        )
      : undefined
    return {
      public: this.toPublic(),
      playerId,
      seatCode: player.seatCode,
      hand: player.hand,
      submittedInheritanceCards: this.round?.inheritanceSubmissions.get(playerId)?.cards,
      spectatorHands,
      reconnectToken: player.reconnectToken
    }
  }

  sendEmote(playerId: string, rawEmote: string): void {
    const player = this.requirePlayer(playerId)
    const emote = rawEmote.trim().slice(0, 8)
    if (!emote) throw new Error('Emote is required')
    this.broadcastEvent({
      type: 'roomEmote',
      payload: {
        id: crypto.randomUUID(),
        playerId,
        displayName: player.displayName,
        emote,
        sentAt: Date.now()
      }
    })
  }

  playSoundboard(playerId: string, rawClipId: string, rawClipName: string): void {
    const player = this.requirePlayer(playerId)
    const clipId = rawClipId.trim().slice(0, 64)
    const clipName = rawClipName.trim().slice(0, 32)
    if (!clipId) throw new Error('Soundboard clip is required')
    this.broadcastEvent({
      type: 'roomSoundboard',
      payload: {
        id: crypto.randomUUID(),
        playerId,
        displayName: player.displayName,
        clipId,
        clipName: clipName || clipId,
        sentAt: Date.now()
      }
    })
  }

  private broadcastEvent(message: { type: string; payload?: unknown }): void {
    for (const player of this.players.values()) this.sendTo(player.playerId, message)
  }

  private broadcast(extra?: { type: string; payload?: unknown }): void {
    if (extra) for (const player of this.players.values()) this.sendTo(player.playerId, extra)
    for (const player of this.players.values()) this.sendTo(player.playerId, { type: 'roomSnapshot', payload: this.toPrivate(player.playerId) })
  }

  private sendTo(playerId: string, message: unknown): void {
    this.players.get(playerId)?.socket?.send(JSON.stringify(message))
  }

  private clearTimers(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    if (this.turnTimer) clearTimeout(this.turnTimer)
    if (this.inheritanceTimer) clearTimeout(this.inheritanceTimer)
    if (this.bombWindowTimer) clearTimeout(this.bombWindowTimer)
    this.turnTimer = null
    this.inheritanceTimer = null
    this.bombWindowTimer = null
  }
}

const DEFAULT_EMPTY_ROOM_TTL_MS = Number(process.env.EMPTY_ROOM_TTL_MS || 60_000)
const DEFAULT_INACTIVE_ROOM_TTL_MS = Number(process.env.INACTIVE_ROOM_TTL_MS || 10 * 60_000)
const DEFAULT_ROOM_SWEEP_INTERVAL_MS = Number(process.env.ROOM_SWEEP_INTERVAL_MS || 15_000)

export interface RoomManagerOptions {
  emptyRoomTtlMs?: number
  inactiveRoomTtlMs?: number
  sweepIntervalMs?: number
  now?: () => number
  onRoomsClosed?: (joinCodes: string[]) => void
}

export class RoomManager {
  private readonly roomsByCode = new Map<string, Room>()
  private readonly leaderboard = new LeaderboardStore()
  private readonly emptyRoomTtlMs: number
  private readonly inactiveRoomTtlMs: number
  private readonly now: () => number
  private readonly onRoomsClosed?: (joinCodes: string[]) => void
  private sweepTimer: ReturnType<typeof setInterval> | null = null

  constructor(options: RoomManagerOptions = {}) {
    this.emptyRoomTtlMs = options.emptyRoomTtlMs ?? DEFAULT_EMPTY_ROOM_TTL_MS
    this.inactiveRoomTtlMs = options.inactiveRoomTtlMs ?? DEFAULT_INACTIVE_ROOM_TTL_MS
    this.now = options.now ?? Date.now
    this.onRoomsClosed = options.onRoomsClosed
    const sweepIntervalMs = options.sweepIntervalMs ?? DEFAULT_ROOM_SWEEP_INTERVAL_MS
    if (sweepIntervalMs > 0) {
      this.sweepTimer = setInterval(() => {
        this.pruneInactiveRooms()
      }, sweepIntervalMs)
      this.sweepTimer.unref?.()
    }
  }

  dispose(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer)
      this.sweepTimer = null
    }
  }

  pruneInactiveRooms(currentTime = this.now()): string[] {
    const closedCodes: string[] = []
    for (const [code, room] of this.roomsByCode.entries()) {
      if (room.isClosed()) {
        this.roomsByCode.delete(code)
        continue
      }
      if (room.isExpired(currentTime, this.emptyRoomTtlMs, this.inactiveRoomTtlMs)) {
        room.closeForInactivity()
        this.roomsByCode.delete(code)
        closedCodes.push(code)
      }
    }
    if (closedCodes.length > 0) {
      this.onRoomsClosed?.(closedCodes)
    }
    return closedCodes
  }

  createRoom(hostName: string, settings: RoomSettings): { room: Room; player: ReturnType<Room['addHost']> } {
    this.pruneInactiveRooms()
    if (settings.seatCount < 2 || settings.seatCount > 50) throw new Error('seatCount must be between 2 and 50')
    if (settings.deckCount < 1 || settings.deckCount > 60) throw new Error('deckCount must be between 1 and 60')
    const id = crypto.randomUUID()
    const joinCode = Math.floor(100000 + Math.random() * 900000).toString()
    let displayName = `pokeran-${Math.floor(100 + Math.random() * 900)}`
    while ([...this.roomsByCode.values()].some((room) => !room.isClosed() && room.getListItem().displayName === displayName)) {
      displayName = `pokeran-${Math.floor(100 + Math.random() * 900)}`
    }
    const hostId = crypto.randomUUID()
    const room = new Room(id, joinCode, hostId, displayName, settings, this.leaderboard, this.now)
    const player = room.addHost(hostName)
    this.roomsByCode.set(joinCode, room)
    return { room, player }
  }

  get(joinCode: string): Room {
    this.pruneInactiveRooms()
    const room = this.roomsByCode.get(joinCode)
    if (!room || room.isClosed()) throw new RoomJoinError('ROOM_UNAVAILABLE', 'Room is no longer available')
    return room
  }

  listRooms(): RoomListItem[] {
    this.pruneInactiveRooms()
    return [...this.roomsByCode.values()]
      .filter((room) => !room.isClosed())
      .map((room) => room.getListItem())
      .filter((room) => room.onlinePlayers > 0 && room.availableSeats > 0)
  }
}
