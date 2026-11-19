import {
  canBeat,
  dealCards,
  discardThrees,
  evaluateCombination,
  hasPlayableCards,
  makeDeck,
  nextPlayer,
  shuffle,
  type Card,
  type Combination,
  type RoomListItem,
  type PlayerSnapshot,
  type PrivateRoomState,
  type PublicRoomState,
  type RoomSettings,
  type RoundSnapshot
} from '@pokeran/game'
import { LeaderboardStore } from './leaderboard.ts'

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
  socket?: RoomSocket
  hand: Card[]
  roundStatus: PlayerSnapshot['roundStatus']
}

interface InternalRound extends RoundSnapshot {
  hands: Map<string, Card[]>
  playersOrder: string[]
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
  private round: InternalRound | null = null
  private status: PublicRoomState['status'] = 'lobby'
  private roundNumber = 0
  private readonly settings: RoomSettings

  constructor(
    id: string,
    joinCode: string,
    hostPlayerId: string,
    displayName: string,
    settings: RoomSettings,
    private readonly leaderboard: LeaderboardStore
  ) {
    this.id = id
    this.joinCode = joinCode
    this.hostPlayerId = hostPlayerId
    this.displayName = displayName
    this.settings = settings
  }

  addHost(displayName: string): { playerId: string; seatCode: string; reconnectToken: string } {
    return this.addPlayer(this.hostPlayerId, displayName, '01')
  }

  addPlayer(playerId: string, displayName: string, requestedSeat?: string): { playerId: string; seatCode: string; reconnectToken: string } {
    if (this.isClosed()) throw new RoomJoinError('ROOM_UNAVAILABLE', 'Room is no longer available')
    if (this.players.size >= this.settings.seatCount) throw new RoomJoinError('ROOM_FULL', 'Room is full')
    const requested = requestedSeat?.trim()
    const seatNumber = requested ? Number(requested) : Number.NaN
    const seatCode = requested ? String(seatNumber).padStart(2, '0') : this.findOpenSeat()
    if (requested && (!Number.isInteger(seatNumber) || seatNumber < 1 || seatNumber > this.settings.seatCount)) throw new Error('Invalid seat')
    if (this.playersForSeat(seatCode)) throw new Error('Seat is occupied')
    const reconnectToken = crypto.randomUUID()
    this.players.set(playerId, {
      playerId, seatCode, displayName, reconnectToken, online: true, hand: [], roundStatus: 'waiting'
    })
    this.leaderboard.registerPlayers(this.id, [{ playerId, displayName }])
    return { playerId, seatCode, reconnectToken }
  }

  attach(playerId: string, token: string, socket: RoomSocket): void {
    const player = this.requirePlayer(playerId)
    if (player.reconnectToken !== token) throw new RoomJoinError('SESSION_INVALID', 'Saved player session is invalid')
    player.online = true
    player.socket = socket
    this.broadcast()
  }

  detach(playerId: string): void {
    const player = this.requirePlayer(playerId)
    player.online = false
    player.socket = undefined
    if (playerId === this.hostPlayerId) this.transferHost()
    if (this.round?.activePlayerId === playerId) {
      this.skipCurrentPlayer()
      this.scheduleTurn()
      this.finishIfNeeded()
    }
    this.broadcast()
  }

  rename(playerId: string, name: string): void {
    this.requireHost(playerId)
    if (!name.trim()) throw new Error('Room name cannot be empty')
    this.displayName = name.trim().slice(0, 40)
    this.broadcast()
  }

  startRound(playerId: string): void {
    if (this.status === 'inRound') throw new Error('Round already running')
    if (this.roundNumber > 0 && playerId !== this.hostPlayerId && playerId !== this.round?.loserPlayerId) {
      throw new Error('Only the loser or host can start the next round')
    }
    const eligible = [...this.players.values()].filter((player) => player.online)
    if (eligible.length < 2) throw new Error('At least two online players are required')
    this.roundNumber += 1
    const cards = shuffle(makeDeck(this.settings.deckCount))
    const hands = dealCards(cards, eligible.map((player) => player.playerId))
    const { discarded, threeSpadeOwnerId } = discardThrees(hands)
    const eligibleIds = new Set(eligible.map((player) => player.playerId))
    for (const player of this.players.values()) {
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
      finishedOrder: [],
      autoWinnerIds,
      loserPlayerId: null,
      passedPlayerIds: [],
      discardedCards: [],
      turnDeadline: null,
      inheritanceDeadline: null,
      winnerReason: autoWinnerIds.length ? 'three-card-auto-win' : null,
      hands,
      playersOrder
    }
    this.status = 'inRound'
    this.finishIfNeeded()
    this.scheduleTurn()
    this.broadcast()
  }

  play(playerId: string, cardIds: string[]): void {
    const round = this.requireRound()
    if (round.activePlayerId !== playerId) throw new Error('Not your turn')
    const player = this.requirePlayer(playerId)
    const cards = cardIds.map((id) => player.hand.find((card) => card.id === id)).filter((card): card is Card => Boolean(card))
    if (cards.length !== cardIds.length) throw new Error('Card does not belong to player')
    if (cards.some((card) => card.playable === false)) throw new Error('Card is locked')
    const combination = evaluateCombination(cards)
    if (!combination || !canBeat(round.lastPlay?.combination ?? null, combination)) throw new Error('Invalid or weaker combination')
    if (round.phase === 'inheritance') {
      round.phase = 'playing'
      round.inheritanceDeadline = null
      if (this.inheritanceTimer) {
        clearTimeout(this.inheritanceTimer)
        this.inheritanceTimer = null
      }
    }
    player.hand = player.hand.filter((card) => !cardIds.includes(card.id))
    round.hands.set(playerId, player.hand)
    round.lastPlay = { playerId, cards, combination, playedAt: Date.now() }
    round.leadPlayerId = playerId
    round.turnMode = 'respond'
    round.passedPlayerIds = []
    if (!hasPlayableCards(player.hand)) {
      player.roundStatus = 'finished'
      if (combination.type === 'single' && combination.highRank === '2' && this.settings.loseOnLastCardTwo) {
        player.roundStatus = 'lost'
        round.loserPlayerId = playerId
      } else {
        round.finishedOrder.push(playerId)
      }
      round.phase = 'inheritance'
      round.inheritanceDeadline = Date.now() + 5000
      this.scheduleInheritance()
    }
    round.activePlayerId = this.nextEligible(playerId)
    this.scheduleTurn()
    this.finishIfNeeded()
    this.broadcast()
  }

  pass(playerId: string): void {
    const round = this.requireRound()
    if (round.activePlayerId !== playerId) throw new Error('Not your turn')
    if (!round.lastPlay) throw new Error('Cannot pass before the first play')
    this.passCurrentPlayer(playerId)
    this.scheduleTurn()
    this.finishIfNeeded()
    this.broadcast()
  }

  private passCurrentPlayer(playerId: string): void {
    const round = this.requireRound()
    if (round.passedPlayerIds.includes(playerId)) return
    round.passedPlayerIds.push(playerId)
    const responders = this.playersInRound().filter((player) => player.playerId !== round.leadPlayerId)
    const passedResponders = responders.filter((player) => round.passedPlayerIds.includes(player.playerId))
    if (passedResponders.length >= responders.length) {
      const leadPlayerId = round.leadPlayerId
      round.lastPlay = null
      round.passedPlayerIds = []
      if (leadPlayerId && this.requirePlayer(leadPlayerId).roundStatus === 'active' && hasPlayableCards(this.requirePlayer(leadPlayerId).hand)) {
        round.activePlayerId = leadPlayerId
        round.turnMode = 'lead'
      } else {
        round.activePlayerId = leadPlayerId ? this.nextEligible(leadPlayerId) : this.firstActive(round.playersOrder)
        round.turnMode = 'lead'
      }
      return
    }
    round.activePlayerId = this.nextEligible(playerId)
    round.turnMode = 'respond'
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
    this.clearTimers()
    this.broadcast({ type: 'roomEnded', payload: { leaderboard: this.getLeaderboard(), round: this.round ? this.toRoundSnapshot() : null } })
    for (const player of this.players.values()) player.socket?.close()
  }

  handle(playerId: string, message: ClientMessage): void {
    const payload = message.payload ?? {}
    switch (message.type) {
      case 'renameRoom': this.rename(playerId, String(payload.name ?? '')); break
      case 'startRound': this.startRound(playerId); break
      case 'playCards': this.play(playerId, Array.isArray(payload.cardIds) ? payload.cardIds.map(String) : []); break
      case 'pass': this.pass(playerId); break
      case 'getRoomLeaderboard': this.sendTo(playerId, { type: 'roomLeaderboard', payload: this.getLeaderboard() }); break
      case 'closeRoom': this.close(playerId); break
      default: throw new Error(`Unknown action: ${message.type}`)
    }
  }

  private finishIfNeeded(): void {
    const round = this.round
    if (!round) return
    const active = this.activePlayers()
    if (round.phase === 'inheritance') return
    if (active.length <= 1) {
      const loser = active[0]
      if (loser) {
        loser.roundStatus = 'lost'
        round.loserPlayerId = loser.playerId
      }
      round.phase = 'complete'
      this.status = 'betweenRounds'
      round.turnDeadline = null
      round.inheritanceDeadline = null
      round.turnMode = null
      this.leaderboard.recordRound(this.id, this.toRoundSnapshot(), [...this.players.values()])
      this.broadcast()
    }
  }

  private scheduleInheritance(): void {
    if (this.inheritanceTimer) clearTimeout(this.inheritanceTimer)
    const sourcePlayerId = this.round?.lastPlay?.playerId
    this.inheritanceTimer = setTimeout(() => {
      this.inheritanceTimer = null
      if (!this.round || this.round.phase !== 'inheritance') return
      this.round.phase = 'playing'
      this.round.inheritanceDeadline = null
      this.round.lastPlay = null
      this.round.turnMode = 'lead'
      this.round.activePlayerId = this.nextEligible(sourcePlayerId ?? this.round.playersOrder[0])
      if (!this.round.activePlayerId && this.activePlayers().length) this.round.activePlayerId = this.firstActive(this.round.playersOrder)
      this.finishIfNeeded()
      this.scheduleTurn()
      this.broadcast()
    }, 5000)
  }

  private scheduleTurn(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer)
    if (!this.round || !this.round.activePlayerId || this.round.phase !== 'playing') return
    this.round.turnDeadline = Date.now() + this.settings.idleTimeoutSeconds * 1000
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null
      if (!this.round || !this.round.activePlayerId || this.round.phase !== 'playing') return
      this.skipCurrentPlayer()
      this.broadcast({ type: 'turnTimeout' })
      this.finishIfNeeded()
      this.scheduleTurn()
    }, this.settings.idleTimeoutSeconds * 1000)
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
    const { hands: _hands, playersOrder: _playersOrder, ...snapshot } = this.round as InternalRound
    return snapshot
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
        roundStatus: player.roundStatus,
        cardCount: player.hand.length,
        isHost: player.playerId === this.hostPlayerId
      })),
      round: this.round ? this.toRoundSnapshot() : null
    }
  }

  private toPrivate(playerId: string): PrivateRoomState {
    const player = this.requirePlayer(playerId)
    return { public: this.toPublic(), playerId, seatCode: player.seatCode, hand: player.hand, reconnectToken: player.reconnectToken }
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
    this.turnTimer = null
    this.inheritanceTimer = null
  }
}

export class RoomManager {
  private readonly roomsByCode = new Map<string, Room>()
  private readonly leaderboard = new LeaderboardStore()

  createRoom(hostName: string, settings: RoomSettings): { room: Room; player: ReturnType<Room['addHost']> } {
    if (settings.seatCount < 2 || settings.seatCount > 50) throw new Error('seatCount must be between 2 and 50')
    if (settings.deckCount < 1 || settings.deckCount > 60) throw new Error('deckCount must be between 1 and 60')
    const id = crypto.randomUUID()
    const joinCode = Math.floor(100000 + Math.random() * 900000).toString()
    let displayName = `pokeran-${Math.floor(100 + Math.random() * 900)}`
    while ([...this.roomsByCode.values()].some((room) => !room.isClosed() && room.getListItem().displayName === displayName)) {
      displayName = `pokeran-${Math.floor(100 + Math.random() * 900)}`
    }
    const hostId = crypto.randomUUID()
    const room = new Room(id, joinCode, hostId, displayName, settings, this.leaderboard)
    const player = room.addHost(hostName)
    this.roomsByCode.set(joinCode, room)
    return { room, player }
  }

  get(joinCode: string): Room {
    const room = this.roomsByCode.get(joinCode)
    if (!room || room.isClosed()) throw new RoomJoinError('ROOM_UNAVAILABLE', 'Room is no longer available')
    return room
  }

  listRooms(): RoomListItem[] {
    return [...this.roomsByCode.values()]
      .filter((room) => !room.isClosed())
      .map((room) => room.getListItem())
      .filter((room) => room.availableSeats > 0)
  }
}
