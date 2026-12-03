import {
  canBeat,
  dealCards,
  discardThrees,
  evaluateCombination,
  hasBomb,
  hasPlayableCards,
  makeDeck,
  nextPlayer,
  shuffle,
  type Card,
  type Combination,
  type PlayRecord,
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
  inheritanceSubmissions: Map<string, { cards: Card[]; combination: Combination; playedAt: number }>
  inheritancePassedIds: string[]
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
    if (this.status === 'betweenRounds') {
      this.sendTo(playerId, { type: 'roomLeaderboard', payload: this.getLeaderboard() })
    }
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

  kickPlayer(playerId: string, targetPlayerId: string): void {
    this.requireHost(playerId)
    if (!targetPlayerId || targetPlayerId === playerId) throw new Error('Cannot kick the room host')
    const target = this.requirePlayer(targetPlayerId)
    this.sendTo(targetPlayerId, {
      type: 'playerKicked',
      payload: { playerId: targetPlayerId, displayName: target.displayName }
    })

    const round = this.round
    const wasActiveTurn = Boolean(this.status === 'inRound' && round?.activePlayerId === targetPlayerId)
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

    if (round) {
      round.hands.delete(targetPlayerId)
      round.inheritanceSubmissions.delete(targetPlayerId)
      round.playersOrder = round.playersOrder.filter((id) => id !== targetPlayerId)
      round.passedPlayerIds = round.passedPlayerIds.filter((id) => id !== targetPlayerId)
      round.inheritancePassedIds = round.inheritancePassedIds.filter((id) => id !== targetPlayerId)
      round.finishedOrder = round.finishedOrder.filter((id) => id !== targetPlayerId)
      round.autoWinnerIds = round.autoWinnerIds.filter((id) => id !== targetPlayerId)
      if (round.leadPlayerId === targetPlayerId) round.leadPlayerId = null
      if (round.loserPlayerId === targetPlayerId) round.loserPlayerId = null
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
        this.finishIfNeeded()
        if (this.status === 'inRound' && round) {
          if (round.phase === 'inheritance' && this.allInheritancePlayersResponded()) {
            this.resolveInheritance()
            return
          }
          if (round.phase === 'playing' && (!round.activePlayerId || !this.players.has(round.activePlayerId))) {
            round.activePlayerId = this.firstActive(round.playersOrder)
            round.turnMode = 'lead'
          }
          if (wasActiveTurn || (round.phase === 'playing' && round.activePlayerId)) {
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
      playersOrder,
      inheritanceSubmissions: new Map(),
      inheritancePassedIds: []
    }
    this.status = 'inRound'
    this.finishIfNeeded()
    this.scheduleTurn()
    this.broadcast()
  }

  play(playerId: string, cardIds: string[]): void {
    const round = this.requireRound()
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
      round.inheritanceSubmissions.set(playerId, { cards, combination, playedAt: Date.now() })
      round.inheritancePassedIds = round.inheritancePassedIds.filter((id) => id !== playerId)
      if (this.allInheritancePlayersResponded()) {
        this.resolveInheritance()
      } else {
        this.broadcast()
      }
      return
    }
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

    const lostOnLastTwo = !hasPlayableCards(player.hand) && combination.type === 'single' && combination.highRank === '2' && this.settings.loseOnLastCardTwo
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
    const autoContinue = combination.highRank === '2' && !opensBombWindow
    const playRecord: PlayRecord = {
      playerId,
      cards,
      combination,
      playedAt: Date.now(),
      autoContinue
    }
    round.playHistory.push(playRecord)

    if (opensBombWindow) {
      // Hold single 2 for a fixed 5s bomb window regardless of whether opponents hold a bomb (prevents leaking hand info)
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
      round.bombWindowDeadline = Date.now() + 5000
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
      round.activePlayerId = player.roundStatus === 'active' && hasPlayableCards(player.hand)
        ? playerId
        : this.nextEligible(playerId)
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
        round.activePlayerId = this.nextEligible(playerId)
      }
    }

    this.scheduleTurn()
    this.finishIfNeeded()
    this.broadcast()
  }

  claimBomb(playerId: string): void {
    const round = this.requireRound()
    if (round.phase !== 'bombWindow') throw new Error('Bomb window is closed')
    const player = this.requirePlayer(playerId)
    if (playerId === round.leadPlayerId || !player.online || player.roundStatus !== 'active' || !hasPlayableCards(player.hand)) {
      throw new Error('Not eligible to bomb')
    }
    if (!hasBomb(player.hand)) throw new Error('You do not have a bomb')

    if (this.bombWindowTimer) {
      clearTimeout(this.bombWindowTimer)
      this.bombWindowTimer = null
    }
    round.phase = 'playing'
    round.bombWindowDeadline = null
    round.activePlayerId = playerId
    round.turnMode = 'respond'
    this.scheduleTurn(20)
    this.broadcast()
  }

  pass(playerId: string): void {
    const round = this.requireRound()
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
    if (round.lastPlay?.combination.highRank === '2' || passedResponders.length >= responders.length) {
      if (round.phase === 'inheritance') {
        round.phase = 'playing'
        round.inheritanceDeadline = null
        if (this.inheritanceTimer) {
          clearTimeout(this.inheritanceTimer)
          this.inheritanceTimer = null
        }
      }
      const leadPlayerId = round.leadPlayerId
      round.lastPlay = null
      round.passedPlayerIds = []
      const leadPlayer = leadPlayerId ? this.players.get(leadPlayerId) : undefined
      if (leadPlayer && leadPlayer.roundStatus === 'active' && hasPlayableCards(leadPlayer.hand)) {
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
      case 'restartRound': this.restartRound(playerId); break
      case 'playCards': this.play(playerId, Array.isArray(payload.cardIds) ? payload.cardIds.map(String) : []); break
      case 'claimBomb': this.claimBomb(playerId); break
      case 'pass': this.pass(playerId); break
      case 'getRoomLeaderboard': this.sendTo(playerId, { type: 'roomLeaderboard', payload: this.getLeaderboard() }); break
      case 'sendEmote': this.sendEmote(playerId, String(payload.emote ?? '')); break
      case 'playSoundboard': this.playSoundboard(playerId, String(payload.clipId ?? ''), String(payload.clipName ?? '')); break
      case 'kickPlayer': this.kickPlayer(playerId, String(payload.targetPlayerId ?? '')); break
      case 'closeRoom': this.close(playerId); break
      default: throw new Error(`Unknown action: ${message.type}`)
    }
  }

  private finishIfNeeded(): void {
    const round = this.round
    if (!round) return
    const active = this.activePlayers()
    if (round.phase === 'bombWindow' || (round.phase === 'inheritance' && active.length > 1)) return
    if (active.length <= 1) {
      const remaining = active[0]
      if (remaining) {
        if (round.loserPlayerId) {
          remaining.roundStatus = 'finished'
          round.finishedOrder.push(remaining.playerId)
        } else {
          remaining.roundStatus = 'lost'
          round.loserPlayerId = remaining.playerId
        }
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

  private scheduleBombWindow(sourcePlayerId: string): void {
    if (this.bombWindowTimer) clearTimeout(this.bombWindowTimer)
    this.bombWindowTimer = setTimeout(() => {
      this.bombWindowTimer = null
      const round = this.round
      if (!round || round.phase !== 'bombWindow') return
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
          : this.nextEligible(sourcePlayerId) ?? this.firstActive(round.playersOrder)
      this.finishIfNeeded()
      if (this.status === 'inRound') {
        this.scheduleTurn()
        this.broadcast()
      }
    }, 5000)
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
        playedAt: Date.now()
      }
      round.playHistory.push(winRecord)

      if (!hasPlayableCards(winnerPlayer.hand)) {
        const lostOnLastTwo = winner.combination.type === 'single' && winner.combination.highRank === '2' && this.settings.loseOnLastCardTwo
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
      round.activePlayerId = winnerPlayer.roundStatus === 'active' && hasPlayableCards(winnerPlayer.hand)
        ? winner.playerId
        : this.nextEligible(winner.playerId) ?? this.firstActive(round.playersOrder)
    } else {
      round.lastPlay = null
      round.leadPlayerId = null
      round.passedPlayerIds = []
      round.turnMode = 'lead'
      round.activePlayerId = this.nextEligible(leadSourceId) ?? this.firstActive(round.playersOrder)
    }

    this.finishIfNeeded()
    if (this.status === 'inRound') {
      this.scheduleTurn()
      this.broadcast()
    }
  }

  private scheduleInheritance(): void {
    if (this.inheritanceTimer) clearTimeout(this.inheritanceTimer)
    this.inheritanceTimer = setTimeout(() => {
      this.inheritanceTimer = null
      this.resolveInheritance()
    }, 10000)
  }

  private scheduleTurn(durationSeconds = this.settings.idleTimeoutSeconds): void {
    if (this.turnTimer) clearTimeout(this.turnTimer)
    if (!this.round || !this.round.activePlayerId || this.round.phase !== 'playing') return
    const waitMs = Math.max(1, durationSeconds) * 1000
    this.round.turnDeadline = Date.now() + waitMs
    this.turnTimer = setTimeout(() => {
      this.turnTimer = null
      if (!this.round || !this.round.activePlayerId || this.round.phase !== 'playing') return
      this.skipCurrentPlayer()
      this.finishIfNeeded()
      if (this.status === 'inRound') {
        this.scheduleTurn()
        this.broadcast({ type: 'turnTimeout' })
      }
    }, waitMs)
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
    const { hands: _hands, playersOrder: _playersOrder, inheritanceSubmissions, ...snapshot } = this.round as InternalRound
    return {
      ...snapshot,
      inheritanceSubmittedIds: [...inheritanceSubmissions.keys()]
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
        roundStatus: player.roundStatus,
        cardCount: player.hand.length,
        isHost: player.playerId === this.hostPlayerId
      })),
      round: this.round ? this.toRoundSnapshot() : null
    }
  }

  private toPrivate(playerId: string): PrivateRoomState {
    const player = this.requirePlayer(playerId)
    return {
      public: this.toPublic(),
      playerId,
      seatCode: player.seatCode,
      hand: player.hand,
      submittedInheritanceCards: this.round?.inheritanceSubmissions.get(playerId)?.cards,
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
