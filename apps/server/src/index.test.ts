import { expect, test } from 'bun:test'
import { encodePcmWav } from '../../web/src/audio/soundEffects.ts'
import { RoomManager } from './rooms.ts'
import { SoundboardStore } from './soundboard.ts'

test('creates a configured room with seat and deck limits', () => {
  const manager = new RoomManager()
  const { room, player } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 2,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  expect(room.joinCode).toMatch(/^[0-9]{6}$/)
  expect(player.seatCode).toBe('01')
})

test('holds single 2 in 5s bombWindow identically with or without bombs, auto-continues double 2, and ends round on bomb', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 2,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  room.addPlayer('guest-1', 'Guest')
  room.startRound(host.playerId)

  const state = (room as any).toPrivate(host.playerId)
  const firstId = state.public.round.activePlayerId as string
  const secondId = [...(room as any).players.keys()].find((id: string) => id !== firstId)!
  const firstPlayer = (room as any).players.get(firstId)
  const secondPlayer = (room as any).players.get(secondId)

  // Give both players clean hands without bombs first
  firstPlayer.hand = [
    { id: 'f-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true },
    { id: 'f-2s', deckIndex: 0, rank: '2', suit: 'spades', playable: true },
    { id: 'f-2c', deckIndex: 0, rank: '2', suit: 'clubs', playable: true },
    { id: 'f-2d', deckIndex: 0, rank: '2', suit: 'diamonds', playable: true },
    { id: 'f-9h', deckIndex: 0, rank: '9', suit: 'hearts', playable: true }
  ]
  secondPlayer.hand = [
    { id: 's-5d', deckIndex: 0, rank: '5', suit: 'diamonds', playable: true },
    { id: 's-8c', deckIndex: 0, rank: '8', suit: 'clubs', playable: true }
  ]

  // 1. Playing double 2 immediately auto-continues (cannot be bombed)
  room.play(firstId, ['f-2c', 'f-2d'])
  const afterDoubleTwo = (room as any).toPrivate(firstId).public.round
  expect(afterDoubleTwo.phase).toBe('playing')
  expect(afterDoubleTwo.playHistory[0].autoContinue).toBe(true)
  expect(afterDoubleTwo.lastPlay).toBeNull()
  expect(afterDoubleTwo.turnMode).toBe('lead')
  expect(afterDoubleTwo.activePlayerId).toBe(firstId)

  // 2. Playing single 2 when opponent has NO bomb -> enters 5s bombWindow (no leak!)
  room.play(firstId, ['f-2s'])
  const afterSingleTwo = (room as any).toPrivate(firstId).public.round
  expect(afterSingleTwo.phase).toBe('bombWindow')
  expect(afterSingleTwo.bombWindowDeadline).not.toBeNull()
  expect(afterSingleTwo.activePlayerId).toBeNull()
  expect(afterSingleTwo.lastPlay.cards[0].id).toBe('f-2s')

  // Simulate 5s bombWindow expiration -> returns lead cleanly to firstId
  clearTimeout((room as any).bombWindowTimer)
  ;(room as any).bombWindowTimer = null
  ;(room as any).round.phase = 'playing'
  ;(room as any).round.bombWindowDeadline = null
  ;(room as any).round.lastPlay = null
  ;(room as any).round.leadPlayerId = null
  ;(room as any).round.turnMode = 'lead'
  ;(room as any).round.activePlayerId = firstId

  // 3. Give secondPlayer a bomb, then firstPlayer plays another single 2 -> same bombWindow, secondPlayer bombs and wins!
  secondPlayer.hand.push(
    { id: 'b-7s', deckIndex: 0, rank: '7', suit: 'spades', playable: true },
    { id: 'b-7h', deckIndex: 0, rank: '7', suit: 'hearts', playable: true },
    { id: 'b-7d', deckIndex: 0, rank: '7', suit: 'diamonds', playable: true },
    { id: 'b-7c', deckIndex: 0, rank: '7', suit: 'clubs', playable: true }
  )
  firstPlayer.hand.push({ id: 'f-2h', deckIndex: 0, rank: '2', suit: 'hearts', playable: true })

  room.play(firstId, ['f-2h'])
  const afterChallengedTwo = (room as any).toPrivate(secondId).public.round
  expect(afterChallengedTwo.phase).toBe('bombWindow')
  expect(afterChallengedTwo.bombWindowDeadline).not.toBeNull()
  expect(afterChallengedTwo.activePlayerId).toBeNull()

  // Non-bomb play during bombWindow is rejected
  expect(() => room.play(secondId, ['s-8c'])).toThrow('Invalid or weaker combination')

  // First player without bomb cannot claimBomb
  expect(() => room.claimBomb(firstId)).toThrow('Not eligible to bomb')

  // secondPlayer claims bomb -> gets 20s turn in playing phase to throw bomb
  room.claimBomb(secondId)
  const afterClaim = (room as any).toPrivate(secondId).public.round
  expect(afterClaim.phase).toBe('playing')
  expect(afterClaim.activePlayerId).toBe(secondId)
  expect(afterClaim.bombWindowDeadline).toBeNull()
  expect(afterClaim.turnDeadline - Date.now()).toBeGreaterThan(18000)

  // secondPlayer bombs firstPlayer -> round immediately ends, firstPlayer loses
  room.play(secondId, ['b-7s', 'b-7h', 'b-7d', 'b-7c'])
  const afterBomb = (room as any).toPrivate(secondId).public
  expect(afterBomb.status).toBe('betweenRounds')
  expect(afterBomb.round.phase).toBe('complete')
  expect(afterBomb.round.winnerReason).toBe('bombed')
  expect(afterBomb.round.loserPlayerId).toBe(firstId)
  expect(afterBomb.round.finishedOrder).toEqual([secondId])
  expect(afterBomb.round.playHistory[3].bombedPlayerId).toBe(firstId)
})

test('host can restartRound mid-game so newly joined players join immediately', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest1 = room.addPlayer('guest-1', 'Guest 1')
  room.startRound(host.playerId)

  // New player joins while round 1 is running
  const guest2 = room.addPlayer('guest-2', 'Guest 2')
  const midRoundState = (room as any).toPrivate(guest2.playerId)
  expect(midRoundState.hand).toHaveLength(0)
  expect(midRoundState.public.players.find((p: { playerId: string }) => p.playerId === guest2.playerId).roundStatus).toBe('waiting')

  // Non-host cannot restart
  expect(() => room.restartRound(guest1.playerId)).toThrow('Host permission required')

  // Host restarts round -> round 2 starts with all 3 players dealt in
  room.restartRound(host.playerId)
  const restartedState = (room as any).toPrivate(guest2.playerId)
  expect(restartedState.public.status).toBe('inRound')
  expect(restartedState.public.round.roundNumber).toBe(2)
  expect(restartedState.hand.length).toBeGreaterThan(0)
  expect(restartedState.public.players.find((p: { playerId: string }) => p.playerId === guest2.playerId).roundStatus).toBe('active')
})

test('SoundboardStore enforces 5s limit and manages clips', () => {
  const store = new SoundboardStore(':memory:')
  const bytes = new Uint8Array([1, 2, 3, 4])

  expect(() => store.add({ name: 'Too Long', mimeType: 'audio/mpeg', durationSeconds: 5.1, data: bytes })).toThrow('Durasi audio maksimal 5 detik')
  expect(() => store.add({ name: 'Wrong Type', mimeType: 'image/png', durationSeconds: 2, data: bytes })).toThrow('File harus berupa audio')

  const saved = store.add({ name: 'Ketawa', mimeType: 'audio/mpeg', durationSeconds: 2.35, volumePercent: 80, data: bytes })
  expect(saved.durationSeconds).toBe(2.35)
  expect(saved.volumePercent).toBe(80)
  expect(store.list()).toHaveLength(1)
  expect(store.updateVolume(saved.id, 135)?.volumePercent).toBe(135)
  expect(store.get(saved.id)?.volumePercent).toBe(135)
  expect(store.get(saved.id)?.data).toEqual(bytes)
  expect(store.remove(saved.id)).toBe(true)
  expect(store.list()).toHaveLength(0)
})

test('encodePcmWav creates valid RIFF/WAVE mono 16-bit audio', () => {
  const samples = new Float32Array(4410) // 0.1s at 44.1kHz
  samples[0] = 0.5
  samples[1] = -0.5
  const wav = encodePcmWav(samples, 44100)
  expect(wav.byteLength).toBe(44 + samples.length * 2)
  expect(String.fromCharCode(wav[0], wav[1], wav[2], wav[3])).toBe('RIFF')
  expect(String.fromCharCode(wav[8], wav[9], wav[10], wav[11])).toBe('WAVE')
})

test('host can kick players mid-round and in 2-player rooms returns cleanly to lobby', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest1 = room.addPlayer('guest-1', 'Guest 1')
  const guest2 = room.addPlayer('guest-2', 'Guest 2')
  const kickedMessages: string[] = []
  ;(room as any).players.get(guest1.playerId).socket = { send: (msg: string) => kickedMessages.push(msg), close: () => {} }
  room.startRound(host.playerId)

  // Non-host cannot kick, and host cannot kick self
  expect(() => room.kickPlayer(guest1.playerId, guest2.playerId)).toThrow('Host permission required')
  expect(() => room.kickPlayer(host.playerId, host.playerId)).toThrow('Cannot kick the room host')

  // Kick guest1 while 3 players are inRound -> room keeps playing with 2 players
  ;(room as any).round.activePlayerId = guest1.playerId
  room.kickPlayer(host.playerId, guest1.playerId)
  expect(kickedMessages.some((msg) => JSON.parse(msg).type === 'playerKicked')).toBe(true)

  const afterFirstKick = (room as any).toPrivate(host.playerId).public
  expect(afterFirstKick.status).toBe('inRound')
  expect(afterFirstKick.players.map((p: { playerId: string }) => p.playerId)).toEqual([host.playerId, guest2.playerId])
  expect(afterFirstKick.round.activePlayerId).not.toBe(guest1.playerId)

  // Kick the last remaining guest -> 1 player left, round resets cleanly to lobby
  room.kickPlayer(host.playerId, guest2.playerId)
  const afterSecondKick = (room as any).toPrivate(host.playerId).public
  expect(afterSecondKick.status).toBe('lobby')
  expect(afterSecondKick.round).toBeNull()
  expect(afterSecondKick.players).toHaveLength(1)
})

test('4 of the same rank can be played normally on lead and beaten by a higher 4 of a kind without bombing', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 2,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  room.addPlayer('guest-1', 'Guest')
  room.startRound(host.playerId)

  const state = (room as any).toPrivate(host.playerId)
  const firstId = state.public.round.activePlayerId as string
  const secondId = [...(room as any).players.keys()].find((id: string) => id !== firstId)!
  const firstPlayer = (room as any).players.get(firstId)
  const secondPlayer = (room as any).players.get(secondId)

  firstPlayer.hand = [
    { id: 'f-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true },
    { id: 'f-4h', deckIndex: 0, rank: '4', suit: 'hearts', playable: true },
    { id: 'f-4d', deckIndex: 0, rank: '4', suit: 'diamonds', playable: true },
    { id: 'f-4c', deckIndex: 0, rank: '4', suit: 'clubs', playable: true },
    { id: 'f-7s', deckIndex: 0, rank: '7', suit: 'spades', playable: true }
  ]
  secondPlayer.hand = [
    { id: 's-9s', deckIndex: 0, rank: '9', suit: 'spades', playable: true },
    { id: 's-9h', deckIndex: 0, rank: '9', suit: 'hearts', playable: true },
    { id: 's-9d', deckIndex: 0, rank: '9', suit: 'diamonds', playable: true },
    { id: 's-9c', deckIndex: 0, rank: '9', suit: 'clubs', playable: true },
    { id: 's-As', deckIndex: 0, rank: 'A', suit: 'spades', playable: true }
  ]

  room.play(firstId, ['f-4s', 'f-4h', 'f-4d', 'f-4c'])
  const afterLead = (room as any).toPrivate(secondId).public
  expect(afterLead.status).toBe('inRound')
  expect(afterLead.round.lastPlay.combination.type).toBe('four')
  expect(afterLead.round.lastPlay.combination.isBomb).toBe(false)
  expect(afterLead.round.activePlayerId).toBe(secondId)

  room.play(secondId, ['s-9s', 's-9h', 's-9d', 's-9c'])
  const afterRespond = (room as any).toPrivate(firstId).public
  expect(afterRespond.status).toBe('inRound')
  expect(afterRespond.round.lastPlay.combination.type).toBe('four')
  expect(afterRespond.round.lastPlay.combination.highRank).toBe('9')
  expect(afterRespond.round.lastPlay.combination.isBomb).toBe(false)
  expect(afterRespond.round.activePlayerId).toBe(firstId)
})

test('round ends immediately when only 1 active player remains after another finishes', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 2,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  room.addPlayer('guest-1', 'Guest')
  room.startRound(host.playerId)

  const state = (room as any).toPrivate(host.playerId)
  const firstId = state.public.round.activePlayerId as string
  const secondId = [...(room as any).players.keys()].find((id: string) => id !== firstId)!
  const firstPlayer = (room as any).players.get(firstId)
  const secondPlayer = (room as any).players.get(secondId)

  firstPlayer.hand = [{ id: 'f-As', deckIndex: 0, rank: 'A', suit: 'spades', playable: true }]
  secondPlayer.hand = [
    { id: 's-Kd', deckIndex: 0, rank: 'K', suit: 'diamonds', playable: true },
    { id: 's-7c', deckIndex: 0, rank: '7', suit: 'clubs', playable: true }
  ]

  room.play(firstId, ['f-As'])
  const afterFinish = (room as any).toPrivate(secondId).public
  expect(afterFinish.status).toBe('betweenRounds')
  expect(afterFinish.round.phase).toBe('complete')
  expect(afterFinish.round.inheritanceDeadline).toBeNull()
  expect(afterFinish.round.finishedOrder).toEqual([firstId])
  expect(afterFinish.round.loserPlayerId).toBe(secondId)
})

test('shuffles seating order and reassigns seat codes on subsequent round shuffles', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 8,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guests = Array.from({ length: 5 }, (_, index) => room.addPlayer(`g-${index + 1}`, `Guest ${index + 1}`))
  room.startRound(host.playerId)

  const round1Players = (room as any).toPrivate(host.playerId).public.players as Array<{ playerId: string; seatCode: string }>
  expect(round1Players.map((p) => p.seatCode)).toEqual(['01', '02', '03', '04', '05', '06'])

  // End round 1 so betweenRounds -> startRound runs seat shuffle
  ;(room as any).round.phase = 'complete'
  ;(room as any).status = 'betweenRounds'
  ;(room as any).round.loserPlayerId = guests[0].playerId

  room.startRound(guests[0].playerId)
  const round2Private = (room as any).toPrivate(host.playerId)
  const round2Players = round2Private.public.players as Array<{ playerId: string; seatCode: string }>
  expect(round2Players.map((p) => p.seatCode)).toEqual(['01', '02', '03', '04', '05', '06'])
  expect((room as any).round.playersOrder).toEqual(round2Players.map((p) => p.playerId))
  expect(round2Private.seatCode).toBe(round2Players.find((p) => p.playerId === host.playerId)?.seatCode)
})

test('10s inheritance lets remaining players submit higher cards, highest wins lead, others get cards back', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Player A', {
    deckCount: 1,
    seatCount: 3,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const playerB = room.addPlayer('player-b', 'Player B')
  const playerC = room.addPlayer('player-c', 'Player C')
  room.startRound(host.playerId)

  ;(room as any).players.get(host.playerId).hand = [{ id: 'a-10s', deckIndex: 0, rank: '10', suit: 'spades', playable: true }]
  ;(room as any).players.get(playerB.playerId).hand = [
    { id: 'b-Kd', deckIndex: 0, rank: 'K', suit: 'diamonds', playable: true },
    { id: 'b-6c', deckIndex: 0, rank: '6', suit: 'clubs', playable: true }
  ]
  ;(room as any).players.get(playerC.playerId).hand = [
    { id: 'c-Js', deckIndex: 0, rank: 'J', suit: 'spades', playable: true },
    { id: 'c-5h', deckIndex: 0, rank: '5', suit: 'hearts', playable: true }
  ]
  ;(room as any).round.activePlayerId = host.playerId

  // Player A finishes with 10♠ -> opens 10s inheritance phase for B and C
  room.play(host.playerId, ['a-10s'])
  const duringInheritance = (room as any).toPrivate(playerB.playerId).public.round
  expect(duringInheritance.phase).toBe('inheritance')
  expect(duringInheritance.activePlayerId).toBeNull()
  expect(duringInheritance.inheritanceDeadline - Date.now()).toBeGreaterThan(8000)

  // Both C (J♠) and B (K♦) submit cards beating 10♠
  room.play(playerC.playerId, ['c-Js'])
  const afterCSubmit = (room as any).toPrivate(playerB.playerId).public.round
  expect(afterCSubmit.phase).toBe('inheritance')
  expect(afterCSubmit.inheritanceSubmittedIds).toEqual([playerC.playerId])

  room.play(playerB.playerId, ['b-Kd'])
  const afterAllResolved = (room as any).toPrivate(playerB.playerId).public.round
  expect(afterAllResolved.phase).toBe('playing')
  expect(afterAllResolved.activePlayerId).toBe(playerB.playerId)
  expect(afterAllResolved.turnMode).toBe('lead')
  expect(afterAllResolved.lastPlay).toBeNull()

  // Winner B's submitted K♦ is consumed; loser C's submitted J♠ returns to C's hand
  const bHandIds = (room as any).toPrivate(playerB.playerId).hand.map((c: { id: string }) => c.id)
  const cHandIds = (room as any).toPrivate(playerC.playerId).hand.map((c: { id: string }) => c.id)
  expect(bHandIds).toEqual(['b-6c'])
  expect(cHandIds).toEqual(['c-Js', 'c-5h'])
})
