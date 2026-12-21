import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from 'bun:test'
import { evaluateCombination, RANKS, SUITS } from '@pokeran/game'
import {
  encodePcmWav,
  getCardVoiceClipKey,
  getSoundboardActiveChannelKeys,
  playSoundboardClip,
  stopActiveSoundboardClip
} from '../../web/src/audio/soundEffects.ts'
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

test('holds single 2 in 10s bombWindow identically with or without bombs, auto-continues double 2, and ends round on bomb', () => {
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

  // 2. Playing single 2 when opponent has NO bomb -> enters 10s bombWindow (no leak!)
  room.play(firstId, ['f-2s'])
  const afterSingleTwo = (room as any).toPrivate(firstId).public.round
  expect(afterSingleTwo.phase).toBe('bombWindow')
  expect(afterSingleTwo.bombWindowDeadline).not.toBeNull()
  expect(afterSingleTwo.bombWindowDeadline - Date.now()).toBeGreaterThan(8500)
  expect(afterSingleTwo.bombWindowDeadline - Date.now()).toBeLessThanOrEqual(10500)
  expect(afterSingleTwo.activePlayerId).toBeNull()
  expect(afterSingleTwo.lastPlay.cards[0].id).toBe('f-2s')

  // Simulate 10s bombWindow expiration -> returns lead cleanly to firstId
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

  // secondPlayer claims bomb -> bombWindow & original countdown continue silently without leaking activePlayerId to opponents
  const originalDeadline = afterChallengedTwo.bombWindowDeadline
  room.claimBomb(secondId)
  const afterClaim = (room as any).toPrivate(firstId).public.round
  expect(afterClaim.phase).toBe('bombWindow')
  expect(afterClaim.activePlayerId).toBeNull()
  expect(afterClaim.bombWindowDeadline).toBe(originalDeadline)
  expect(afterClaim.turnDeadline).toBeNull()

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

test('SoundboardStore enforces 10s limit and manages clips', () => {
  const store = new SoundboardStore(':memory:')
  const bytes = new Uint8Array([1, 2, 3, 4])

  expect(() => store.add({ name: 'Too Long', mimeType: 'audio/mpeg', durationSeconds: 10.1, data: bytes })).toThrow('Durasi audio maksimal 10 detik')
  expect(() => store.add({ name: 'Wrong Type', mimeType: 'image/png', durationSeconds: 2, data: bytes })).toThrow('File harus berupa audio')

  const saved = store.add({ name: 'Ketawa Panjang', mimeType: 'audio/mpeg', durationSeconds: 9.85, volumePercent: 80, data: bytes })
  expect(saved.durationSeconds).toBe(9.85)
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

test('10s inheritance lets remaining players submit higher cards, winner plays onto table and turn continues to next responder', () => {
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
  expect(afterAllResolved.leadPlayerId).toBe(playerB.playerId)
  expect(afterAllResolved.activePlayerId).toBe(playerC.playerId)
  expect(afterAllResolved.turnMode).toBe('respond')
  expect(afterAllResolved.lastPlay?.playerId).toBe(playerB.playerId)
  expect(afterAllResolved.lastPlay?.cards[0].id).toBe('b-Kd')
  expect(afterAllResolved.playHistory[afterAllResolved.playHistory.length - 1].inheritanceWin).toBe(true)
  expect(afterAllResolved.lastInheritanceResult).toMatchObject({
    fromPlayerId: host.playerId,
    fromDisplayName: 'Player A',
    winnerPlayerId: playerB.playerId,
    winnerDisplayName: 'Player B',
    wonBySubmission: true
  })
  expect(afterAllResolved.lastInheritanceResult.winningCards[0].id).toBe('b-Kd')
  expect(afterAllResolved.lastInheritanceResult.contenders).toHaveLength(2)

  // Winner B's submitted K♦ is consumed; loser C's submitted J♠ returns to C's hand
  const bHandIds = (room as any).toPrivate(playerB.playerId).hand.map((c: { id: string }) => c.id)
  const cHandIds = (room as any).toPrivate(playerC.playerId).hand.map((c: { id: string }) => c.id)
  expect(bHandIds).toEqual(['b-6c'])
  expect(cHandIds).toEqual(['c-Js', 'c-5h'])

  // Only after the next player (C) passes does turn return to B in lead mode
  room.pass(playerC.playerId)
  const afterCPass = (room as any).toPrivate(playerB.playerId).public.round
  expect(afterCPass.activePlayerId).toBe(playerB.playerId)
  expect(afterCPass.turnMode).toBe('lead')
  expect(afterCPass.lastPlay).toBeNull()
})

test('closeRoom notifies all players with roomClosed without tearing down sockets', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 3,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest = room.addPlayer('guest-1', 'Guest')

  const hostMessages: string[] = []
  const guestMessages: string[] = []
  let closedCalled = 0
  room.attach(host.playerId, host.reconnectToken, { send: (m) => hostMessages.push(m), close: () => { closedCalled += 1 } })
  room.attach(guest.playerId, guest.reconnectToken, { send: (m) => guestMessages.push(m), close: () => { closedCalled += 1 } })

  room.close(host.playerId)

  expect(room.isClosed()).toBe(true)
  expect(() => manager.get(room.joinCode)).toThrow('Room is no longer available')
  expect(hostMessages.some((raw) => JSON.parse(raw).type === 'roomClosed')).toBe(true)
  expect(guestMessages.some((raw) => JSON.parse(raw).type === 'roomClosed')).toBe(true)
  expect(closedCalled).toBe(0)
})

test('player disconnect and rejoin mid-round preserves turn flow, seat, and cards', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Player A', {
    deckCount: 1,
    seatCount: 3,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const playerB = room.addPlayer('player-b', 'Player B')
  const playerC = room.addPlayer('player-c', 'Player C')
  const sockA = { send: () => {}, close: () => {} }
  const sockB1 = { send: () => {}, close: () => {} }
  const sockB2 = { send: () => {}, close: () => {} }
  const sockC = { send: () => {}, close: () => {} }
  room.attach(host.playerId, host.reconnectToken, sockA)
  room.attach(playerB.playerId, playerB.reconnectToken, sockB1)
  room.attach(playerC.playerId, playerC.reconnectToken, sockC)
  room.startRound(host.playerId)

  ;(room as any).players.get(host.playerId).hand = [
    { id: 'a-5s', deckIndex: 0, rank: '5', suit: 'spades', playable: true },
    { id: 'a-9h', deckIndex: 0, rank: '9', suit: 'hearts', playable: true }
  ]
  ;(room as any).players.get(playerB.playerId).hand = [
    { id: 'b-7d', deckIndex: 0, rank: '7', suit: 'diamonds', playable: true },
    { id: 'b-Kc', deckIndex: 0, rank: 'K', suit: 'clubs', playable: true }
  ]
  ;(room as any).players.get(playerC.playerId).hand = [
    { id: 'c-4c', deckIndex: 0, rank: '4', suit: 'clubs', playable: true },
    { id: 'c-As', deckIndex: 0, rank: 'A', suit: 'spades', playable: true }
  ]
  ;(room as any).round.activePlayerId = host.playerId

  // B disconnects while A leads, then A plays 5♠ and C passes -> trick resets cleanly back to A (not stuck on offline B or looped to C)
  room.detach(playerB.playerId, sockB1)
  room.play(host.playerId, ['a-5s'])
  expect((room as any).toPrivate(host.playerId).public.round.activePlayerId).toBe(playerC.playerId)
  room.pass(playerC.playerId)
  const afterCPass = (room as any).toPrivate(host.playerId).public.round
  expect(afterCPass.activePlayerId).toBe(host.playerId)
  expect(afterCPass.turnMode).toBe('lead')
  expect(afterCPass.lastPlay).toBeNull()

  // B rejoins via fresh join flow (same name, no localStorage session) and reclaims exact seat & cards without duplicating players
  const reclaimed = room.addPlayer('new-random-id', 'Player B')
  expect(reclaimed.playerId).toBe(playerB.playerId)
  expect(reclaimed.seatCode).toBe(playerB.seatCode)
  room.attach(reclaimed.playerId, reclaimed.reconnectToken, sockB2)
  expect((room as any).toPrivate(playerB.playerId).public.players).toHaveLength(3)
  expect((room as any).toPrivate(playerB.playerId).hand.map((c: { id: string }) => c.id)).toEqual(['b-7d', 'b-Kc'])

  // Stale close callback from sockB1 must NOT detach the new live sockB2 session
  room.detach(playerB.playerId, sockB1)
  expect((room as any).players.get(playerB.playerId).online).toBe(true)

  // If all players briefly disconnect and B reconnects, turn resumes instead of staying null
  room.detach(host.playerId, sockA)
  room.detach(playerC.playerId, sockC)
  room.detach(playerB.playerId, sockB2)
  expect((room as any).round.activePlayerId).toBeNull()

  const sockB3 = { send: () => {}, close: () => {} }
  room.reconnect(reclaimed.playerId, reclaimed.reconnectToken, sockB3)
  expect((room as any).round.activePlayerId).toBe(playerB.playerId)
  expect((room as any).round.turnDeadline).not.toBeNull()
})

test('playing poker (2) as last card immediately ends the round and marks player as loser even with 3+ players', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Darsono', {
    deckCount: 1,
    seatCount: 3,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const playerB = room.addPlayer('player-b', 'Budi')
  const playerC = room.addPlayer('player-c', 'Citra')
  room.startRound(host.playerId)

  ;(room as any).players.get(host.playerId).hand = [{ id: 'd-2s', deckIndex: 0, rank: '2', suit: 'spades', playable: true }]
  ;(room as any).players.get(playerB.playerId).hand = [{ id: 'b-7h', deckIndex: 0, rank: '7', suit: 'hearts', playable: true }]
  ;(room as any).players.get(playerC.playerId).hand = [{ id: 'c-9c', deckIndex: 0, rank: '9', suit: 'clubs', playable: true }]
  ;(room as any).round.activePlayerId = host.playerId

  room.play(host.playerId, ['d-2s'])
  const pub = (room as any).toPrivate(host.playerId).public
  expect(pub.status).toBe('betweenRounds')
  expect(pub.round.phase).toBe('complete')
  expect(pub.round.winnerReason).toBe('last-card-two')
  expect(pub.round.loserPlayerId).toBe(host.playerId)
  expect(pub.round.finishedOrder).toEqual([playerB.playerId, playerC.playerId])
})

test('renamePlayer updates player name in-game and syncs leaderboard entries automatically', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Nama Lama', {
    deckCount: 1,
    seatCount: 3,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const playerB = room.addPlayer('player-b', 'Budi')
  const messages: string[] = []
  room.attach(host.playerId, host.reconnectToken, { send: (msg) => messages.push(msg), close: () => {} })
  room.startRound(host.playerId)

  ;(room as any).players.get(host.playerId).hand = [{ id: 'h-As', deckIndex: 0, rank: 'A', suit: 'spades', playable: true }]
  ;(room as any).players.get(playerB.playerId).hand = [{ id: 'b-7h', deckIndex: 0, rank: '7', suit: 'hearts', playable: true }]
  ;(room as any).round.activePlayerId = host.playerId
  room.play(host.playerId, ['h-As'])

  // Rename after round 1 recorded in SQLite, and start round 2 in-game then rename again
  room.startRound(playerB.playerId)
  messages.length = 0
  room.handle(host.playerId, { type: 'renamePlayer', payload: { name: 'Nama Baru Pro' } })

  const snapshot = (room as any).toPrivate(host.playerId)
  expect(snapshot.public.players.find((p: { playerId: string }) => p.playerId === host.playerId).displayName).toBe('Nama Baru Pro')

  const board = room.getLeaderboard() as Array<{ playerId: string; displayName: string; wins: number }>
  const updatedEntry = board.find((entry) => entry.playerId === host.playerId)
  expect(updatedEntry?.displayName).toBe('Nama Baru Pro')
  expect(updatedEntry?.wins).toBe(1)

  expect(messages.some((raw) => {
    const parsed = JSON.parse(raw)
    return parsed.type === 'roomLeaderboard' && parsed.payload.some((r: { playerId: string; displayName: string }) => r.playerId === host.playerId && r.displayName === 'Nama Baru Pro')
  })).toBe(true)
})

test('host can pause and resume round while preserving turn deadline and blocking plays during pause', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 2,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest = room.addPlayer('guest-1', 'Guest')
  room.startRound(host.playerId)

  const roundSnapshotBefore = (room as any).toPrivate(host.playerId).public.round
  const activeId = roundSnapshotBefore.activePlayerId as string
  const activeHand = (room as any).players.get(activeId).hand
  const firstPlayable = activeHand.find((c: { playable?: boolean }) => c.playable !== false)

  // Non-host cannot pause
  expect(() => room.handle(guest.playerId, { type: 'pauseGame' })).toThrow('Host permission required')

  // Host pauses -> turnDeadline freezes and plays are rejected
  room.handle(host.playerId, { type: 'pauseGame' })
  const pausedRound = (room as any).toPrivate(host.playerId).public.round
  expect(pausedRound.paused).toBe(true)
  expect(pausedRound.turnDeadline).toBeNull()
  expect(() => room.play(activeId, [firstPlayable.id])).toThrow('Game sedang dijeda oleh host')

  // Host resumes -> round unpauses and turnDeadline is restored
  room.handle(host.playerId, { type: 'resumeGame' })
  const resumedRound = (room as any).toPrivate(host.playerId).public.round
  expect(resumedRound.paused).toBe(false)
  expect(resumedRound.turnDeadline).not.toBeNull()
})

test('AFK timeout automatically plays smallest valid card(s) and passes if none beat', async () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 2,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest = room.addPlayer('guest-1', 'Guest')
  room.startRound(host.playerId)

  ;(room as any).players.get(host.playerId).hand = [
    { id: 'h-5c', deckIndex: 0, rank: '5', suit: 'clubs', playable: true },
    { id: 'h-Ks', deckIndex: 0, rank: 'K', suit: 'spades', playable: true }
  ]
  ;(room as any).players.get(guest.playerId).hand = [
    { id: 'g-4h', deckIndex: 0, rank: '4', suit: 'hearts', playable: true },
    { id: 'g-9d', deckIndex: 0, rank: '9', suit: 'diamonds', playable: true }
  ]
  ;(room as any).round.activePlayerId = host.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'

  // Force short idle timeout for Host -> auto-plays 5♣, shifting turn to Guest
  ;(room as any).scheduleTurnMs(30)
  await new Promise((resolve) => setTimeout(resolve, 65))

  const afterHostAfk = (room as any).toPrivate(guest.playerId).public.round
  expect(afterHostAfk.playHistory).toHaveLength(1)
  expect(afterHostAfk.playHistory[0].cards[0].id).toBe('h-5c')
  expect(afterHostAfk.playHistory[0].autoPlayed).toBe(true)
  expect(afterHostAfk.activePlayerId).toBe(guest.playerId)
  expect((room as any).toPrivate(guest.playerId).public.players.find((p: { playerId: string }) => p.playerId === host.playerId).afk).toBe(true)

  // Guest now also goes AFK -> auto-plays 9♦ (smallest card beating 5♣, skipping 4♥)
  ;(room as any).scheduleTurnMs(30)
  await new Promise((resolve) => setTimeout(resolve, 65))

  const afterGuestAfk = (room as any).toPrivate(host.playerId).public.round
  expect(afterGuestAfk.playHistory).toHaveLength(2)
  expect(afterGuestAfk.playHistory[1].cards[0].id).toBe('g-9d')
  expect(afterGuestAfk.playHistory[1].autoPlayed).toBe(true)
  expect(afterGuestAfk.activePlayerId).toBe(host.playerId)
  expect((room as any).toPrivate(host.playerId).public.players.find((p: { playerId: string }) => p.playerId === guest.playerId).afk).toBe(true)

  // Host cancels AFK or acts manually -> clears afk flag
  room.handle(host.playerId, { type: 'cancelAfk' })
  expect((room as any).toPrivate(host.playerId).public.players.find((p: { playerId: string }) => p.playerId === host.playerId).afk).toBe(false)

  // Clear timer so test exits cleanly
  ;(room as any).clearTimers()
})

test('leaveRoom removes player, transfers host when others remain, and closes room when last player leaves', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest1 = room.addPlayer('guest-1', 'Guest 1')
  const guest2 = room.addPlayer('guest-2', 'Guest 2')
  room.startRound(host.playerId)

  const initialRound = (room as any).toPrivate(host.playerId).public.round
  const firstActiveId = initialRound.activePlayerId as string

  // If the active non-host leaves mid-round, turn advances and 2 players continue playing
  const nonHostActive = firstActiveId !== host.playerId ? firstActiveId : guest1.playerId
  ;(room as any).round.activePlayerId = nonHostActive
  room.handle(nonHostActive, { type: 'leaveRoom' })

  const remainingGuestId = nonHostActive === guest1.playerId ? guest2.playerId : guest1.playerId
  const afterGuestLeave = (room as any).toPrivate(host.playerId).public
  expect(afterGuestLeave.status).toBe('inRound')
  expect(afterGuestLeave.players).toHaveLength(2)
  expect(afterGuestLeave.players.some((p: { playerId: string }) => p.playerId === nonHostActive)).toBe(false)

  // Host leaves while 1 guest remains -> host transfers to remainingGuestId, round drops back to lobby (< 2 players)
  room.handle(host.playerId, { type: 'leaveRoom' })
  const afterHostLeave = (room as any).toPrivate(remainingGuestId).public
  expect(room.isClosed()).toBe(false)
  expect(afterHostLeave.hostPlayerId).toBe(remainingGuestId)
  expect(afterHostLeave.status).toBe('lobby')
  expect(afterHostLeave.players).toHaveLength(1)

  // Last remaining player leaves -> room automatically closes and vanishes from room list
  room.handle(remainingGuestId, { type: 'leaveRoom' })
  expect(room.isClosed()).toBe(true)
  expect(manager.listRooms().some((item) => item.joinCode === room.joinCode)).toBe(false)
})

test('exposes spectatorHands only to early winners mid-round and exposes all dealtHands & remainingHands on round complete', () => {
  const manager = new RoomManager()
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 3,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest1 = room.addPlayer('guest-1', 'Guest 1')
  const guest2 = room.addPlayer('guest-2', 'Guest 2')
  room.startRound(host.playerId)

  // Active players mid-round must NOT see spectatorHands or dealtHands
  const initialHostPrivate = (room as any).toPrivate(host.playerId)
  expect(initialHostPrivate.spectatorHands).toBeUndefined()
  expect(initialHostPrivate.public.round.dealtHands).toBeUndefined()
  expect(initialHostPrivate.public.round.remainingHands).toBeUndefined()

  const initialHostDealtCount = (room as any).round.initialHands.get(host.playerId).length
  expect(initialHostDealtCount).toBeGreaterThan(0)

  // Give host 1 last card so host finishes first while guest1 & guest2 remain active
  ;(room as any).players.get(host.playerId).hand = [
    { id: 'h-4c', deckIndex: 0, rank: '4', suit: 'clubs', playable: true }
  ]
  ;(room as any).players.get(guest1.playerId).hand = [
    { id: 'g1-7d', deckIndex: 0, rank: '7', suit: 'diamonds', playable: true }
  ]
  ;(room as any).players.get(guest2.playerId).hand = [
    { id: 'g2-9s', deckIndex: 0, rank: '9', suit: 'spades', playable: true },
    { id: 'g2-Kh', deckIndex: 0, rank: 'K', suit: 'hearts', playable: true }
  ]
  ;(room as any).round.activePlayerId = host.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'

  room.play(host.playerId, ['h-4c'])

  // Host finished (#1) -> enters warisan/playing while guest1 & guest2 are still active
  const finishedHostPrivate = (room as any).toPrivate(host.playerId)
  const activeGuest1Private = (room as any).toPrivate(guest1.playerId)
  expect(finishedHostPrivate.spectatorHands).toBeDefined()
  expect(finishedHostPrivate.spectatorHands[guest1.playerId].map((c: { id: string }) => c.id)).toEqual(['g1-7d'])
  expect(finishedHostPrivate.spectatorHands[guest2.playerId].map((c: { id: string }) => c.id)).toEqual(['g2-9s', 'g2-Kh'])
  expect(activeGuest1Private.spectatorHands).toBeUndefined()

  // Resolve warisan: guest1 submits 7d, guest2 passes -> guest1 wins lead & empties hand -> round completes with guest2 as loser
  room.play(guest1.playerId, ['g1-7d'])
  room.pass(guest2.playerId)

  const completePublic = (room as any).toPrivate(host.playerId).public
  expect(completePublic.status).toBe('betweenRounds')
  expect(completePublic.round.phase).toBe('complete')
  expect(completePublic.round.dealtHands[host.playerId]).toHaveLength(initialHostDealtCount)
  expect(completePublic.round.remainingHands[guest2.playerId].map((c: { id: string }) => c.id)).toEqual(['g2-9s', 'g2-Kh'])
  ;(room as any).clearTimers()
})

test('getCardVoiceClipKey maps every playable card combination to an existing female English .m4a file', () => {
  const voiceDir = resolve(import.meta.dir, '../../web/public/audio/cards')
  const singleTwo = evaluateCombination([{ id: '0-2-spades', deckIndex: 0, rank: '2', suit: 'spades', playable: true }], null)!

  for (const rank of RANKS) {
    for (const suit of SUITS) {
      const single = evaluateCombination([{ id: `0-${rank}-${suit}`, deckIndex: 0, rank, suit, playable: true }], null)!
      const key = getCardVoiceClipKey(single)!
      expect(existsSync(resolve(voiceDir, `${key}.m4a`))).toBe(true)
    }
    const doubleCombo = evaluateCombination([
      { id: `0-${rank}-spades`, deckIndex: 0, rank, suit: 'spades', playable: true },
      { id: `0-${rank}-hearts`, deckIndex: 0, rank, suit: 'hearts', playable: true }
    ], null)!
    expect(existsSync(resolve(voiceDir, `${getCardVoiceClipKey(doubleCombo)}.m4a`))).toBe(true)

    const tripleCombo = evaluateCombination([
      { id: `0-${rank}-spades`, deckIndex: 0, rank, suit: 'spades', playable: true },
      { id: `0-${rank}-hearts`, deckIndex: 0, rank, suit: 'hearts', playable: true },
      { id: `0-${rank}-diamonds`, deckIndex: 0, rank, suit: 'diamonds', playable: true }
    ], null)!
    expect(existsSync(resolve(voiceDir, `${getCardVoiceClipKey(tripleCombo)}.m4a`))).toBe(true)

    const fourNormal = evaluateCombination([
      { id: `0-${rank}-spades`, deckIndex: 0, rank, suit: 'spades', playable: true },
      { id: `0-${rank}-hearts`, deckIndex: 0, rank, suit: 'hearts', playable: true },
      { id: `0-${rank}-diamonds`, deckIndex: 0, rank, suit: 'diamonds', playable: true },
      { id: `0-${rank}-clubs`, deckIndex: 0, rank, suit: 'clubs', playable: true }
    ], null)!
    expect(existsSync(resolve(voiceDir, `${getCardVoiceClipKey(fourNormal)}.m4a`))).toBe(true)

    const fourBomb = evaluateCombination([
      { id: `0-${rank}-spades`, deckIndex: 0, rank, suit: 'spades', playable: true },
      { id: `0-${rank}-hearts`, deckIndex: 0, rank, suit: 'hearts', playable: true },
      { id: `0-${rank}-diamonds`, deckIndex: 0, rank, suit: 'diamonds', playable: true },
      { id: `0-${rank}-clubs`, deckIndex: 0, rank, suit: 'clubs', playable: true }
    ], singleTwo)!
    expect(existsSync(resolve(voiceDir, `${getCardVoiceClipKey(fourBomb)}.m4a`))).toBe(true)
  }

  for (const suit of SUITS) {
    const runNormal = evaluateCombination([
      { id: `0-6-${suit}`, deckIndex: 0, rank: '6', suit, playable: true },
      { id: `0-7-${suit}`, deckIndex: 0, rank: '7', suit, playable: true },
      { id: `0-8-${suit}`, deckIndex: 0, rank: '8', suit, playable: true },
      { id: `0-9-${suit}`, deckIndex: 0, rank: '9', suit, playable: true }
    ], null)!
    expect(existsSync(resolve(voiceDir, `${getCardVoiceClipKey(runNormal)}.m4a`))).toBe(true)

    const runBomb = evaluateCombination([
      { id: `0-6-${suit}`, deckIndex: 0, rank: '6', suit, playable: true },
      { id: `0-7-${suit}`, deckIndex: 0, rank: '7', suit, playable: true },
      { id: `0-8-${suit}`, deckIndex: 0, rank: '8', suit, playable: true },
      { id: `0-9-${suit}`, deckIndex: 0, rank: '9', suit, playable: true }
    ], singleTwo)!
    expect(existsSync(resolve(voiceDir, `${getCardVoiceClipKey(runBomb)}.m4a`))).toBe(true)

    const aceRun = evaluateCombination([
      { id: `0-J-${suit}`, deckIndex: 0, rank: 'J', suit, playable: true },
      { id: `0-Q-${suit}`, deckIndex: 0, rank: 'Q', suit, playable: true },
      { id: `0-K-${suit}`, deckIndex: 0, rank: 'K', suit, playable: true },
      { id: `0-A-${suit}`, deckIndex: 0, rank: 'A', suit, playable: true }
    ], null)!
    expect(existsSync(resolve(voiceDir, `${getCardVoiceClipKey(aceRun)}.m4a`))).toBe(true)
  }

  const mixedSuitBomb = evaluateCombination([
    { id: '0-J-spades', deckIndex: 0, rank: 'J', suit: 'spades', playable: true },
    { id: '0-Q-hearts', deckIndex: 0, rank: 'Q', suit: 'hearts', playable: true },
    { id: '0-K-diamonds', deckIndex: 0, rank: 'K', suit: 'diamonds', playable: true },
    { id: '0-A-clubs', deckIndex: 0, rank: 'A', suit: 'clubs', playable: true }
  ], singleTwo)!
  expect(getCardVoiceClipKey(mixedSuitBomb)).toBe('bomb_run_mixed')
  expect(existsSync(resolve(voiceDir, 'bomb_run_mixed.m4a'))).toBe(true)
})

test('hides all-offline rooms immediately, allows reconnect within grace period, and auto-closes after emptyRoomTtlMs', () => {
  let clock = 1_000_000
  const closedEvents: string[][] = []
  const manager = new RoomManager({
    emptyRoomTtlMs: 60_000,
    inactiveRoomTtlMs: 600_000,
    sweepIntervalMs: 0,
    now: () => clock,
    onRoomsClosed: (codes) => closedEvents.push(codes)
  })

  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const hostSocket = { send() {}, close() {} }
  room.attach(host.playerId, host.reconnectToken, hostSocket)
  expect(manager.listRooms().map((item) => item.joinCode)).toContain(room.joinCode)

  // Host closes browser tab -> room immediately disappears from public room list
  room.detach(host.playerId, hostSocket)
  expect(manager.listRooms().some((item) => item.joinCode === room.joinCode)).toBe(false)

  // Reconnecting within 60s grace period restores the room
  clock += 30_000
  room.reconnect(host.playerId, host.reconnectToken, hostSocket)
  expect(manager.listRooms().map((item) => item.joinCode)).toContain(room.joinCode)

  // Host disconnects again and stays offline past emptyRoomTtlMs (60s) -> room closes permanently
  room.detach(host.playerId, hostSocket)
  clock += 60_000
  expect(manager.listRooms()).toHaveLength(0)
  expect(room.isClosed()).toBe(true)
  expect(closedEvents).toEqual([[room.joinCode]])
  expect(() => manager.get(room.joinCode)).toThrow('Room is no longer available')
})

test('auto-closes idle rooms after inactiveRoomTtlMs even with open sockets while human activity keeps active rooms open', () => {
  let clock = 2_000_000
  const closedCodes: string[] = []
  const manager = new RoomManager({
    emptyRoomTtlMs: 60_000,
    inactiveRoomTtlMs: 600_000,
    sweepIntervalMs: 0,
    now: () => clock,
    onRoomsClosed: (codes) => closedCodes.push(...codes)
  })

  const { room: idleRoom, player: idleHost } = manager.createRoom('IdleHost', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const { room: activeRoom, player: activeHost } = manager.createRoom('ActiveHost', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })

  const idleMessages: string[] = []
  const activeMessages: string[] = []
  const idleSocket = { send(msg: string) { idleMessages.push(msg) }, close() {} }
  const activeSocket = { send(msg: string) { activeMessages.push(msg) }, close() {} }
  idleRoom.attach(idleHost.playerId, idleHost.reconnectToken, idleSocket)
  activeRoom.attach(activeHost.playerId, activeHost.reconnectToken, activeSocket)

  // 5 minutes pass: activeHost sends an emote, while idleRoom only does passive leaderboard fetch & socket reconnect
  clock += 300_000
  activeRoom.handle(activeHost.playerId, { type: 'sendEmote', payload: { emote: '🔥' } })
  idleRoom.handle(idleHost.playerId, { type: 'getRoomLeaderboard' })
  idleRoom.reconnect(idleHost.playerId, idleHost.reconnectToken, idleSocket)

  // Another 5 minutes pass (10 minutes total since idleRoom had any human action)
  clock += 300_000
  manager.pruneInactiveRooms()

  expect(idleRoom.isClosed()).toBe(true)
  expect(activeRoom.isClosed()).toBe(false)
  expect(closedCodes).toEqual([idleRoom.joinCode])
  expect(manager.listRooms().map((item) => item.joinCode)).toEqual([activeRoom.joinCode])

  const closedPayload = idleMessages
    .map((raw) => JSON.parse(raw))
    .find((msg) => msg.type === 'roomClosed')
  expect(closedPayload?.payload?.reason).toBe('inactive')
  expect(closedPayload?.payload?.joinCode).toBe(idleRoom.joinCode)
})

test('tracks topLeaderPlayerId and rotates lastLoserPlayerId to whoever lost the latest round', () => {
  const manager = new RoomManager({ sweepIntervalMs: 0 })
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest1 = room.addPlayer('guest-1', 'Guest 1')
  const guest2 = room.addPlayer('guest-2', 'Guest 2')

  // Before any round finishes: neither topLeader nor lastLoser is set
  const initialPublic = (room as any).toPrivate(host.playerId).public
  expect(initialPublic.topLeaderPlayerId).toBeNull()
  expect(initialPublic.lastLoserPlayerId).toBeNull()

  // Round 1: Host wins (#1), Guest 2 finishes (#2), Guest 1 loses
  room.startRound(host.playerId)
  ;(room as any).players.get(host.playerId).hand = [{ id: 'h-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true }]
  ;(room as any).players.get(guest2.playerId).hand = [{ id: 'g2-7s', deckIndex: 0, rank: '7', suit: 'spades', playable: true }]
  ;(room as any).players.get(guest1.playerId).hand = [
    { id: 'g1-5c', deckIndex: 0, rank: '5', suit: 'clubs', playable: true },
    { id: 'g1-9h', deckIndex: 0, rank: '9', suit: 'hearts', playable: true }
  ]
  ;(room as any).round.activePlayerId = host.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'

  room.play(host.playerId, ['h-4s'])
  room.play(guest2.playerId, ['g2-7s'])
  room.pass(guest1.playerId)

  const afterRound1 = (room as any).toPrivate(host.playerId).public
  expect(afterRound1.status).toBe('betweenRounds')
  expect(afterRound1.topLeaderPlayerId).toBe(host.playerId)
  expect(afterRound1.lastLoserPlayerId).toBe(guest1.playerId)

  // Round 2 starts (started by loser guest1): statuses stay visible during Round 2
  room.startRound(guest1.playerId)
  const duringRound2 = (room as any).toPrivate(host.playerId).public
  expect(duringRound2.topLeaderPlayerId).toBe(host.playerId)
  expect(duringRound2.lastLoserPlayerId).toBe(guest1.playerId)

  // Round 2 ends: Host wins (#1 again -> 2 wins), Guest 1 finishes (#2), Guest 2 loses!
  ;(room as any).players.get(host.playerId).hand = [{ id: 'h2-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true }]
  ;(room as any).players.get(guest1.playerId).hand = [{ id: 'g1-8s', deckIndex: 0, rank: '8', suit: 'spades', playable: true }]
  ;(room as any).players.get(guest2.playerId).hand = [
    { id: 'g2-6c', deckIndex: 0, rank: '6', suit: 'clubs', playable: true },
    { id: 'g2-10h', deckIndex: 0, rank: '10', suit: 'hearts', playable: true }
  ]
  ;(room as any).round.activePlayerId = host.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'

  room.play(host.playerId, ['h2-4s'])
  room.play(guest1.playerId, ['g1-8s'])
  room.pass(guest2.playerId)

  const afterRound2 = (room as any).toPrivate(host.playerId).public
  expect(afterRound2.status).toBe('betweenRounds')
  expect(afterRound2.topLeaderPlayerId).toBe(host.playerId)
  expect(afterRound2.lastLoserPlayerId).toBe(guest2.playerId)
  ;(room as any).clearTimers()
})

test('live chat broadcasts public messages, isolates spectator chat mid-round to prevent spoilers, and reveals history on round end', () => {
  let clock = 5_000_000
  const manager = new RoomManager({ sweepIntervalMs: 0, now: () => clock })
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest1 = room.addPlayer('guest-1', 'Guest 1')
  const guest2 = room.addPlayer('guest-2', 'Guest 2')

  const hostMsgs: string[] = []
  const g1Msgs: string[] = []
  const g2Msgs: string[] = []
  const hostSocket = { send(m: string) { hostMsgs.push(m) }, close() {} }
  const g1Socket = { send(m: string) { g1Msgs.push(m) }, close() {} }
  const g2Socket = { send(m: string) { g2Msgs.push(m) }, close() {} }
  room.attach(host.playerId, host.reconnectToken, hostSocket)
  room.attach(guest1.playerId, guest1.reconnectToken, g1Socket)
  room.attach(guest2.playerId, guest2.reconnectToken, g2Socket)

  // Lobby public chat reaches everyone and enforces anti-spam cooldown
  room.handle(host.playerId, { type: 'sendChat', payload: { text: 'Halo semua!' } })
  expect(() => room.handle(host.playerId, { type: 'sendChat', payload: { text: 'Spam cepat' } })).toThrow()

  expect(g1Msgs.some((raw) => {
    const parsed = JSON.parse(raw)
    return parsed.type === 'roomChat' && parsed.payload.text === 'Halo semua!' && !parsed.payload.spectatorOnly
  })).toBe(true)

  // Start round and have Host finish #1 (entering spectator mode while Guest 1 & Guest 2 are still active)
  room.startRound(host.playerId)
  ;(room as any).players.get(host.playerId).hand = [{ id: 'h-4c', deckIndex: 0, rank: '4', suit: 'clubs', playable: true }]
  ;(room as any).players.get(guest1.playerId).hand = [{ id: 'g1-7d', deckIndex: 0, rank: '7', suit: 'diamonds', playable: true }]
  ;(room as any).players.get(guest2.playerId).hand = [
    { id: 'g2-9s', deckIndex: 0, rank: '9', suit: 'spades', playable: true },
    { id: 'g2-Kh', deckIndex: 0, rank: 'K', suit: 'hearts', playable: true }
  ]
  ;(room as any).round.activePlayerId = host.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'
  room.play(host.playerId, ['h-4c'])

  // Spectator Host sends a potential spoiler message -> active Guest 1 & Guest 2 must NOT receive it mid-round!
  clock += 1000
  hostMsgs.length = 0
  g1Msgs.length = 0
  g2Msgs.length = 0
  room.handle(host.playerId, { type: 'sendChat', payload: { text: 'Wah Guest 2 pegang King!' } })

  expect(hostMsgs.some((raw) => {
    const parsed = JSON.parse(raw)
    return parsed.type === 'roomChat' && parsed.payload.spectatorOnly === true
  })).toBe(true)
  expect(g1Msgs.some((raw) => JSON.parse(raw).type === 'roomChat')).toBe(false)
  expect(g2Msgs.some((raw) => JSON.parse(raw).type === 'roomChat')).toBe(false)

  // Active player Guest 1 chats -> everyone (including spectator Host and active Guest 2) receives it
  clock += 1000
  room.handle(guest1.playerId, { type: 'sendChat', payload: { text: 'Gass!' } })
  expect(hostMsgs.some((raw) => {
    const parsed = JSON.parse(raw)
    return parsed.type === 'roomChat' && parsed.payload.text === 'Gass!' && !parsed.payload.spectatorOnly
  })).toBe(true)
  expect(g2Msgs.some((raw) => {
    const parsed = JSON.parse(raw)
    return parsed.type === 'roomChat' && parsed.payload.text === 'Gass!'
  })).toBe(true)

  // Round finishes -> full roomChatHistory (including spectator chat) is synced to everyone in betweenRounds
  room.play(guest1.playerId, ['g1-7d'])
  room.pass(guest2.playerId)

  const g2FinalHistory = g2Msgs
    .map((raw) => JSON.parse(raw))
    .filter((msg) => msg.type === 'roomChatHistory')
    .pop()
  expect(g2FinalHistory?.payload?.some((m: { text: string }) => m.text === 'Wah Guest 2 pegang King!')).toBe(true)
  ;(room as any).clearTimers()
})

test('deletes room_players and round_results from SQLite database immediately when room closes or expires', () => {
  let clock = 8_000_000
  const manager = new RoomManager({
    dbPath: ':memory:',
    emptyRoomTtlMs: 60_000,
    inactiveRoomTtlMs: 600_000,
    sweepIntervalMs: 0,
    now: () => clock
  })

  // 1. Host closes room after a completed round -> SQLite rows deleted
  const { room: r1, player: h1 } = manager.createRoom('Host1', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const g1 = r1.addPlayer('g1', 'Guest1')
  r1.startRound(h1.playerId)
  ;(r1 as any).players.get(h1.playerId).hand = [{ id: 'h1-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true }]
  ;(r1 as any).players.get(g1.playerId).hand = [{ id: 'g1-5c', deckIndex: 0, rank: '5', suit: 'clubs', playable: true }]
  ;(r1 as any).round.activePlayerId = h1.playerId
  ;(r1 as any).round.lastPlay = null
  ;(r1 as any).round.turnMode = 'lead'
  r1.play(h1.playerId, ['h1-4s'])
  expect(r1.getLeaderboard()).toHaveLength(2)

  r1.handle(h1.playerId, { type: 'closeRoom' })
  expect(r1.getLeaderboard()).toHaveLength(0)

  // 2. Last player leaves room -> SQLite rows deleted
  const { room: r2, player: h2 } = manager.createRoom('Host2', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  expect(r2.getLeaderboard()).toHaveLength(1)
  r2.handle(h2.playerId, { type: 'leaveRoom' })
  expect(r2.getLeaderboard()).toHaveLength(0)

  // 3. Inactive room auto-closes -> SQLite rows deleted
  const { room: r3 } = manager.createRoom('Host3', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  expect(r3.getLeaderboard()).toHaveLength(1)
  clock += 600_000
  manager.pruneInactiveRooms()
  expect(r3.isClosed()).toBe(true)
  expect(r3.getLeaderboard()).toHaveLength(0)
})

test('host can updateRoomSettings for next game without disturbing active round or reload immediately', () => {
  const manager = new RoomManager({ dbPath: ':memory:', sweepIntervalMs: 0 })
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest = room.addPlayer('guest-1', 'Guest 1')

  // Non-host cannot modify room settings
  expect(() =>
    room.handle(guest.playerId, {
      type: 'updateRoomSettings',
      payload: { deckCount: 2, idleTimeoutSeconds: 20, applyNow: false }
    })
  ).toThrow('Host permission required')

  // Start Round 1 (1 deck, 10s)
  room.startRound(host.playerId)
  const round1TotalCards =
    (room as any).players.get(host.playerId).hand.length + (room as any).players.get(guest.playerId).hand.length

  // Queue settings for NEXT game while Round 1 is running -> active round keeps 1 deck & 10s
  room.handle(host.playerId, {
    type: 'updateRoomSettings',
    payload: { deckCount: 2, idleTimeoutSeconds: 20, applyNow: false }
  })
  const midRoundPublic = (room as any).toPrivate(host.playerId).public
  expect(midRoundPublic.settings.deckCount).toBe(1)
  expect(midRoundPublic.settings.idleTimeoutSeconds).toBe(10)
  expect(midRoundPublic.pendingSettings).toEqual({ deckCount: 2, idleTimeoutSeconds: 20 })

  // Finish Round 1 -> pendingSettings promotes automatically to active settings for Round 2
  ;(room as any).players.get(host.playerId).hand = [{ id: 'h-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true }]
  ;(room as any).players.get(guest.playerId).hand = [{ id: 'g-5c', deckIndex: 0, rank: '5', suit: 'clubs', playable: true }]
  ;(room as any).round.activePlayerId = host.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'
  room.play(host.playerId, ['h-4s'])

  const betweenPublic = (room as any).toPrivate(host.playerId).public
  expect(betweenPublic.status).toBe('betweenRounds')
  expect(betweenPublic.settings.deckCount).toBe(2)
  expect(betweenPublic.settings.idleTimeoutSeconds).toBe(20)
  expect(betweenPublic.pendingSettings).toBeNull()

  // Reload NOW (applyNow: true) with 3 decks & 15s -> starts new round immediately with 3 decks
  room.handle(host.playerId, {
    type: 'updateRoomSettings',
    payload: { deckCount: 3, idleTimeoutSeconds: 15, applyNow: true }
  })
  const reloadedPublic = (room as any).toPrivate(host.playerId).public
  const reloadedTotalCards =
    (room as any).players.get(host.playerId).hand.length + (room as any).players.get(guest.playerId).hand.length
  expect(reloadedPublic.status).toBe('inRound')
  expect(reloadedPublic.round.roundNumber).toBe(2)
  expect(reloadedPublic.settings.deckCount).toBe(3)
  expect(reloadedPublic.settings.idleTimeoutSeconds).toBe(15)
  expect(reloadedPublic.pendingSettings).toBeNull()
  expect(reloadedTotalCards).toBeGreaterThan(round1TotalCards * 2)
  ;(room as any).clearTimers()
})

test('host can run room in TV spectator mode without cards or opponent-hand leaks and switch to playing mode', () => {
  const manager = new RoomManager({ dbPath: ':memory:', sweepIntervalMs: 0 })
  const { room, player: host } = manager.createRoom('TV Screen', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  }, { hostSpectator: true })

  const hostMsgs: string[] = []
  const g1Msgs: string[] = []
  room.attach(host.playerId, host.reconnectToken, { send(m: string) { hostMsgs.push(m) }, close() {} })

  // Alone in lobby as TV spectator: room is still listed with all playing seats available and empty leaderboard
  expect(host.seatCode).toBe('TV')
  expect(manager.listRooms()).toHaveLength(1)
  expect(manager.listRooms()[0].onlinePlayers).toBe(1)
  expect(manager.listRooms()[0].availableSeats).toBe(4)
  expect(room.getLeaderboard()).toHaveLength(0)

  // Only 1 playing guest joins -> cannot start round because TV host does not play
  const guest1 = room.addPlayer('g1', 'Guest 1')
  room.attach(guest1.playerId, guest1.reconnectToken, { send(m: string) { g1Msgs.push(m) }, close() {} })
  expect(() => room.startRound(host.playerId)).toThrow('At least two online players are required')

  // 2nd playing guest joins -> host starts round, only Guest 1 & Guest 2 receive cards
  const guest2 = room.addPlayer('g2', 'Guest 2')
  room.attach(guest2.playerId, guest2.reconnectToken, { send() {}, close() {} })
  room.startRound(host.playerId)

  const hostPrivate = (room as any).toPrivate(host.playerId)
  const hostSeat = hostPrivate.public.players.find((p: { playerId: string }) => p.playerId === host.playerId)
  expect(hostSeat.spectatorOnly).toBe(true)
  expect(hostSeat.seatCode).toBe('TV')
  expect(hostSeat.roundStatus).toBe('spectator')
  expect(hostPrivate.hand).toHaveLength(0)
  // TV host MUST NEVER see hidden opponent hands!
  expect(hostPrivate.spectatorHands).toBeUndefined()

  // TV host chat is normal public chat (not hidden spectator chat)
  g1Msgs.length = 0
  room.handle(host.playerId, { type: 'sendChat', payload: { text: 'Selamat bertanding!' } })
  expect(g1Msgs.some((raw) => {
    const msg = JSON.parse(raw)
    return msg.type === 'roomChat' && msg.payload.text === 'Selamat bertanding!' && !msg.payload.spectatorOnly
  })).toBe(true)

  // Round completes -> TV host is still excluded from leaderboard
  ;(room as any).players.get(guest1.playerId).hand = [{ id: 'g1-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true }]
  ;(room as any).players.get(guest2.playerId).hand = [{ id: 'g2-5c', deckIndex: 0, rank: '5', suit: 'clubs', playable: true }]
  ;(room as any).round.activePlayerId = guest1.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'
  room.play(guest1.playerId, ['g1-4s'])

  expect((room.getLeaderboard() as Array<{ playerId: string }>).some((row) => row.playerId === host.playerId)).toBe(false)
  expect(room.getLeaderboard()).toHaveLength(2)

  // Host switches from TV spectator mode -> joins as active player for Round 2
  room.handle(host.playerId, { type: 'setHostSpectatorMode', payload: { spectatorOnly: false } })
  const joinedHostSeat = (room as any).toPrivate(host.playerId).public.players.find((p: { playerId: string }) => p.playerId === host.playerId)
  expect(joinedHostSeat.spectatorOnly).toBe(false)
  expect(joinedHostSeat.seatCode).not.toBe('TV')

  room.startRound(host.playerId)
  const round2HostPrivate = (room as any).toPrivate(host.playerId)
  expect(round2HostPrivate.hand.length).toBeGreaterThan(0)
  expect(round2HostPrivate.public.players.find((p: { playerId: string }) => p.playerId === host.playerId).roundStatus).toBe('active')

  // Host switches back to TV spectator mode mid-round -> cleanly exits round while Guest 1 & Guest 2 continue
  room.handle(host.playerId, { type: 'setHostSpectatorMode', payload: { spectatorOnly: true } })
  const backToTvPrivate = (room as any).toPrivate(host.playerId)
  expect(backToTvPrivate.hand).toHaveLength(0)
  expect(backToTvPrivate.spectatorHands).toBeUndefined()
  expect(backToTvPrivate.public.status).toBe('inRound')
  expect(backToTvPrivate.public.players.find((p: { playerId: string }) => p.playerId === host.playerId).seatCode).toBe('TV')
  expect(backToTvPrivate.public.round.activePlayerId).not.toBe(host.playerId)
  ;(room as any).clearTimers()
})

test('host can transfer room master to another online player and non-hosts or offline targets are rejected', () => {
  const manager = new RoomManager({ sweepIntervalMs: 0 })
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest1 = room.addPlayer('g1', 'Guest 1')
  const guest2 = room.addPlayer('g2', 'Guest 2')

  const hostMsgs: string[] = []
  const g1Msgs: string[] = []
  const g2Socket = { send() {}, close() {} }
  room.attach(host.playerId, host.reconnectToken, { send(m: string) { hostMsgs.push(m) }, close() {} })
  room.attach(guest1.playerId, guest1.reconnectToken, { send(m: string) { g1Msgs.push(m) }, close() {} })
  room.attach(guest2.playerId, guest2.reconnectToken, g2Socket)

  // Offline target cannot receive Room Master
  room.detach(guest2.playerId, g2Socket)
  expect(() => room.handle(host.playerId, { type: 'transferHost', payload: { targetPlayerId: guest2.playerId } })).toThrow('Pemain tujuan sedang offline')

  // Non-host cannot transfer Room Master
  expect(() => room.handle(guest1.playerId, { type: 'transferHost', payload: { targetPlayerId: host.playerId } })).toThrow('Host permission required')

  // Host transfers Room Master to online Guest 1
  g1Msgs.length = 0
  room.handle(host.playerId, { type: 'transferHost', payload: { targetPlayerId: guest1.playerId } })

  const afterTransfer = (room as any).toPrivate(guest1.playerId).public
  expect(afterTransfer.hostPlayerId).toBe(guest1.playerId)
  expect(afterTransfer.players.find((p: { playerId: string }) => p.playerId === guest1.playerId)?.isHost).toBe(true)
  expect(afterTransfer.players.find((p: { playerId: string }) => p.playerId === host.playerId)?.isHost).toBe(false)
  expect(g1Msgs.some((raw) => {
    const msg = JSON.parse(raw)
    return msg.type === 'hostChanged' && msg.payload?.playerId === guest1.playerId
  })).toBe(true)

  // Old host loses host permissions; new host (Guest 1) gains them (including updating settings)
  expect(() => room.handle(host.playerId, { type: 'updateRoomSettings', payload: { deckCount: 2, idleTimeoutSeconds: 15, applyNow: false } })).toThrow('Host permission required')
  room.handle(guest1.playerId, { type: 'updateRoomSettings', payload: { deckCount: 2, idleTimeoutSeconds: 15, applyNow: false } })
  expect((room as any).toPrivate(guest1.playerId).public.settings.deckCount).toBe(2)

  // TV-spectator host transferring Room Master keeps old host as TV spectator while granting host to Guest 1
  const tvManager = new RoomManager({ sweepIntervalMs: 0 })
  const { room: tvRoom, player: tvHost } = tvManager.createRoom('TV Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  }, { hostSpectator: true })
  const tvGuest = tvRoom.addPlayer('tg1', 'Player 1')
  tvRoom.attach(tvHost.playerId, tvHost.reconnectToken, { send() {}, close() {} })
  tvRoom.attach(tvGuest.playerId, tvGuest.reconnectToken, { send() {}, close() {} })

  tvRoom.handle(tvHost.playerId, { type: 'transferHost', payload: { targetPlayerId: tvGuest.playerId } })
  const tvState = (tvRoom as any).toPrivate(tvHost.playerId).public
  const oldTvSeat = tvState.players.find((p: { playerId: string }) => p.playerId === tvHost.playerId)
  const newHostSeat = tvState.players.find((p: { playerId: string }) => p.playerId === tvGuest.playerId)
  expect(tvState.hostPlayerId).toBe(tvGuest.playerId)
  expect(oldTvSeat?.spectatorOnly).toBe(true)
  expect(oldTvSeat?.seatCode).toBe('TV')
  expect(oldTvSeat?.isHost).toBe(false)
  expect(newHostSeat?.isHost).toBe(true)
})

test('gives opening turn at least 20s on round start and reverts to configured idleTimeoutSeconds on subsequent turns', () => {
  const manager = new RoomManager({ sweepIntervalMs: 0 })
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 2,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest = room.addPlayer('g1', 'Guest')
  room.attach(host.playerId, host.reconnectToken, { send() {}, close() {} })
  room.attach(guest.playerId, guest.reconnectToken, { send() {}, close() {} })

  room.startRound(host.playerId)
  const openingState = (room as any).toPrivate(host.playerId).public
  const openingRemainingMs = openingState.round.turnDeadline - Date.now()
  expect(openingRemainingMs).toBeGreaterThan(18_000)
  expect(openingRemainingMs).toBeLessThanOrEqual(20_500)

  // Replace hands with deterministic non-2 playable cards so playing advances immediately to next turn
  const openerId = openingState.round.activePlayerId as string
  const responderId = openerId === host.playerId ? guest.playerId : host.playerId
  ;(room as any).players.get(openerId).hand = [
    { id: 'op-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true },
    { id: 'op-8h', deckIndex: 0, rank: '8', suit: 'hearts', playable: true }
  ]
  ;(room as any).players.get(responderId).hand = [
    { id: 're-6c', deckIndex: 0, rank: '6', suit: 'clubs', playable: true },
    { id: 're-Kd', deckIndex: 0, rank: 'K', suit: 'diamonds', playable: true }
  ]

  room.play(openerId, ['op-4s'])
  const nextState = (room as any).toPrivate(responderId).public
  expect(nextState.round.activePlayerId).toBe(responderId)
  const nextRemainingMs = nextState.round.turnDeadline - Date.now()
  expect(nextRemainingMs).toBeGreaterThan(8_000)
  expect(nextRemainingMs).toBeLessThanOrEqual(10_500)
  ;(room as any).clearTimers()

  // Larger idleTimeoutSeconds (e.g. 30s) is respected on opening turn
  const { room: room30, player: host30 } = manager.createRoom('Host 30', {
    deckCount: 1,
    seatCount: 2,
    idleTimeoutSeconds: 30,
    loseOnLastCardTwo: true
  })
  const guest30 = room30.addPlayer('g30', 'Guest 30')
  room30.attach(host30.playerId, host30.reconnectToken, { send() {}, close() {} })
  room30.attach(guest30.playerId, guest30.reconnectToken, { send() {}, close() {} })

  room30.startRound(host30.playerId)
  const state30 = (room30 as any).toPrivate(host30.playerId).public
  const remaining30Ms = state30.round.turnDeadline - Date.now()
  expect(remaining30Ms).toBeGreaterThan(28_000)
  expect(remaining30Ms).toBeLessThanOrEqual(30_500)
  ;(room30 as any).clearTimers()
})

test('uses n-player point leaderboard (n - rank, 0 for loser), removes departed players, excludes waiting newcomers from n, and lets waiting newcomers spectate hands', () => {
  let clock = 8_000_000
  const manager = new RoomManager({ sweepIntervalMs: 0, now: () => clock })
  const { room, player: p1 } = manager.createRoom('P1', {
    deckCount: 2,
    seatCount: 12,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })

  const players = [p1]
  for (let idx = 2; idx <= 9; idx += 1) {
    players.push(room.addPlayer(`p${idx}`, `P${idx}`))
  }

  const msgsById = new Map<string, string[]>()
  for (const player of players) {
    const msgs: string[] = []
    msgsById.set(player.playerId, msgs)
    room.attach(player.playerId, player.reconnectToken, { send(raw: string) { msgs.push(raw) }, close() {} })
  }

  // Start round with n = 9 active participants
  room.startRound(p1.playerId)

  // Assign deterministic hands for all 9 players
  const cardDefs = [
    { id: 'c1', rank: '4', suit: 'spades' },
    { id: 'c2', rank: '5', suit: 'spades' },
    { id: 'c3', rank: '6', suit: 'spades' },
    { id: 'c4', rank: '7', suit: 'spades' },
    { id: 'c5', rank: '8', suit: 'spades' },
    { id: 'c6', rank: '9', suit: 'spades' },
    { id: 'c7', rank: '10', suit: 'spades' },
    { id: 'c8', rank: 'J', suit: 'spades' }
  ] as const
  for (let i = 0; i < 8; i += 1) {
    const def = cardDefs[i]
    ;(room as any).players.get(players[i].playerId).hand = [
      { id: def.id, deckIndex: 0, rank: def.rank, suit: def.suit, playable: true }
    ]
  }
  ;(room as any).players.get(players[8].playerId).hand = [
    { id: 'c9a', deckIndex: 0, rank: 'Q', suit: 'clubs', playable: true },
    { id: 'c9b', deckIndex: 0, rank: 'K', suit: 'hearts', playable: true }
  ]
  ;(room as any).round.playersOrder = players.map((p) => p.playerId)
  ;(room as any).round.activePlayerId = p1.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'

  // Play P1 first card so P1 exits round and triggers waiting-less spectator or active hand updates cleanly?
  // Wait: first test newcomer joining mid-round BEFORE all finish, while P1..P9 are active!
  const newcomer = room.addPlayer('p10', 'Newcomer')
  const newcomerMsgs: string[] = []
  room.attach(newcomer.playerId, newcomer.reconnectToken, { send(raw: string) { newcomerMsgs.push(raw) }, close() {} })

  const newcomerPrivate = (room as any).toPrivate(newcomer.playerId)
  expect(newcomerPrivate.public.players.find((p: { playerId: string }) => p.playerId === newcomer.playerId)?.roundStatus).toBe('waiting')
  expect(newcomerPrivate.spectatorHands).toBeDefined()
  expect(Object.keys(newcomerPrivate.spectatorHands)).toHaveLength(9)
  expect(newcomerPrivate.spectatorHands[players[8].playerId].map((c: { id: string }) => c.id)).toEqual(['c9a', 'c9b'])

  // Waiting newcomer's mid-round chat is isolated as spectator-only chat (no spoilers to active players)
  msgsById.get(p1.playerId)!.length = 0
  room.handle(newcomer.playerId, { type: 'sendChat', payload: { text: 'Wah P9 pegang Q K!' } })
  expect(msgsById.get(p1.playerId)!.some((raw) => JSON.parse(raw).type === 'roomChat')).toBe(false)
  expect(newcomerMsgs.some((raw) => {
    const msg = JSON.parse(raw)
    return msg.type === 'roomChat' && msg.payload.spectatorOnly === true
  })).toBe(true)

  // Now play out P1..P8 in sequence -> P1 wins #1, ..., P8 finishes #8, P9 loses (#9)
  for (let i = 0; i < 8; i += 1) {
    ;(room as any).round.activePlayerId = players[i].playerId
    ;(room as any).round.lastPlay = null
    ;(room as any).round.turnMode = 'lead'
    room.play(players[i].playerId, [cardDefs[i].id])
    if ((room as any).status === 'inRound' && (room as any).round?.phase === 'inheritance') {
      ;(room as any).resolveInheritance()
    }
  }

  // Round completed with n = 9 playing participants (newcomer was waiting, NOT counted in n)
  const board = room.getLeaderboard() as Array<{ playerId: string; points: number; rounds: number; wins: number; losses: number }>
  const byId = new Map(board.map((row) => [row.playerId, row]))
  for (let i = 0; i < 8; i += 1) {
    expect(byId.get(players[i].playerId)?.points).toBe(9 - (i + 1)) // 8, 7, 6, 5, 4, 3, 2, 1
    expect(byId.get(players[i].playerId)?.rounds).toBe(1)
    expect(byId.get(players[i].playerId)?.losses).toBe(0)
  }
  expect(byId.get(players[0].playerId)?.wins).toBe(1)
  expect(byId.get(players[8].playerId)?.points).toBe(0)
  expect(byId.get(players[8].playerId)?.losses).toBe(1)
  expect(byId.get(newcomer.playerId)?.points).toBe(0)
  expect(byId.get(newcomer.playerId)?.rounds).toBe(0)
  expect((room as any).toPrivate(players[1].playerId).public.topLeaderPlayerId).toBe(p1.playerId)

  // P1 leaves room -> disappears from leaderboard & topLeaderPlayerId shifts to P2 (7 pts)
  room.leave(p1.playerId)
  const afterLeaveBoard = room.getLeaderboard() as Array<{ playerId: string; points: number }>
  expect(afterLeaveBoard.some((row) => row.playerId === p1.playerId)).toBe(false)
  expect(afterLeaveBoard[0].playerId).toBe(players[1].playerId)
  expect(afterLeaveBoard[0].points).toBe(7)
  expect((room as any).toPrivate(players[1].playerId).public.topLeaderPlayerId).toBe(players[1].playerId)

  // Ensure P2 becomes host if random transfer picked someone else, then kick P3 -> removes P3 from leaderboard too
  const currentHostAfterLeave = (room as any).toPrivate(players[1].playerId).public.hostPlayerId
  if (currentHostAfterLeave !== players[1].playerId) {
    room.transferHostTo(currentHostAfterLeave, players[1].playerId)
  }
  room.kickPlayer(players[1].playerId, players[2].playerId)
  const afterKickBoard = room.getLeaderboard() as Array<{ playerId: string }>
  expect(afterKickBoard.some((row) => row.playerId === players[2].playerId)).toBe(false)
  ;(room as any).clearTimers()
})

test('interactive shuffling keeps cards shuffling until the last loser stops shuffling (with host fallback when offline)', () => {
  const manager = new RoomManager({ sweepIntervalMs: 0 })
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest1 = room.addPlayer('g1', 'Guest 1')
  const guest2 = room.addPlayer('g2', 'Guest 2')
  const hostSocket = { send() {}, close() {} }
  const g1Socket = { send() {}, close() {} }
  const g2Socket = { send() {}, close() {} }
  room.attach(host.playerId, host.reconnectToken, hostSocket)
  room.attach(guest1.playerId, guest1.reconnectToken, g1Socket)
  room.attach(guest2.playerId, guest2.reconnectToken, g2Socket)

  // Lobby (Round 1): only host starts shuffle, then stays in 'shuffling' until host calls stopShuffle
  expect(() => room.handle(guest1.playerId, { type: 'startShuffle' })).toThrow('Host permission required')
  room.handle(host.playerId, { type: 'startShuffle' })

  const shufflingR1 = (room as any).toPrivate(host.playerId).public
  expect(shufflingR1.status).toBe('shuffling')
  expect(shufflingR1.shufflerPlayerId).toBe(host.playerId)
  expect(() => room.handle(guest1.playerId, { type: 'stopShuffle' })).toThrow()

  room.handle(host.playerId, { type: 'stopShuffle' })
  const activeR1 = (room as any).toPrivate(host.playerId).public
  expect(activeR1.status).toBe('inRound')
  expect(activeR1.shufflerPlayerId).toBeNull()

  // Complete Round 1 so Guest 1 is the loser
  ;(room as any).players.get(host.playerId).hand = [{ id: 'h-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true }]
  ;(room as any).players.get(guest2.playerId).hand = [{ id: 'g2-6c', deckIndex: 0, rank: '6', suit: 'clubs', playable: true }]
  ;(room as any).players.get(guest1.playerId).hand = [
    { id: 'g1-9h', deckIndex: 0, rank: '9', suit: 'hearts', playable: true },
    { id: 'g1-Kd', deckIndex: 0, rank: 'K', suit: 'diamonds', playable: true }
  ]
  ;(room as any).round.activePlayerId = host.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'
  room.play(host.playerId, ['h-4s'])
  if ((room as any).round?.phase === 'inheritance') {
    ;(room as any).resolveInheritance()
  }
  ;(room as any).round.activePlayerId = guest2.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'
  room.play(guest2.playerId, ['g2-6c'])

  const afterR1 = (room as any).toPrivate(guest1.playerId).public
  expect(afterR1.status).toBe('betweenRounds')
  expect(afterR1.lastLoserPlayerId).toBe(guest1.playerId)

  // Round 2: ONLY online last loser (Guest 1) can start and stop shuffling
  expect(() => room.handle(host.playerId, { type: 'startShuffle' })).toThrow()
  room.handle(guest1.playerId, { type: 'startShuffle' })

  const shufflingR2 = (room as any).toPrivate(host.playerId).public
  expect(shufflingR2.status).toBe('shuffling')
  expect(shufflingR2.shufflerPlayerId).toBe(guest1.playerId)
  expect(() => room.handle(host.playerId, { type: 'stopShuffle' })).toThrow()

  room.handle(guest1.playerId, { type: 'stopShuffle' })
  const activeR2 = (room as any).toPrivate(guest1.playerId)
  expect(activeR2.public.status).toBe('inRound')
  expect(activeR2.public.round.roundNumber).toBe(2)
  expect(activeR2.hand.length).toBeGreaterThan(0)

  // End Round 2 with Guest 2 as loser, then simulate Guest 2 disconnecting mid-shuffle -> Host can take over
  ;(room as any).players.get(host.playerId).hand = [{ id: 'h2-4d', deckIndex: 0, rank: '4', suit: 'diamonds', playable: true }]
  ;(room as any).players.get(guest1.playerId).hand = [{ id: 'g12-7s', deckIndex: 0, rank: '7', suit: 'spades', playable: true }]
  ;(room as any).players.get(guest2.playerId).hand = [
    { id: 'g22-10c', deckIndex: 0, rank: '10', suit: 'clubs', playable: true },
    { id: 'g22-Ah', deckIndex: 0, rank: 'A', suit: 'hearts', playable: true }
  ]
  ;(room as any).round.activePlayerId = host.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'
  room.play(host.playerId, ['h2-4d'])
  if ((room as any).round?.phase === 'inheritance') {
    ;(room as any).resolveInheritance()
  }
  ;(room as any).round.activePlayerId = guest1.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'
  room.play(guest1.playerId, ['g12-7s'])

  room.handle(guest2.playerId, { type: 'startShuffle' })
  expect((room as any).toPrivate(host.playerId).public.status).toBe('shuffling')
  room.detach(guest2.playerId, g2Socket)
  // Offline shuffler allows Host to take over and deal remaining eligible players
  room.handle(host.playerId, { type: 'stopShuffle' })
  const activeR3 = (room as any).toPrivate(host.playerId).public
  expect(activeR3.status).toBe('inRound')
  expect(activeR3.round.roundNumber).toBe(3)
  ;(room as any).clearTimers()
})

test('room soundboard broadcasts clientPlayId and distinct playerId per sender', () => {
  const manager = new RoomManager({ sweepIntervalMs: 0 })
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const guest = room.addPlayer('g1', 'Guest 1')
  const received: Array<{ type: string; payload: any }> = []
  const hostSocket = {
    send(raw: string) {
      received.push(JSON.parse(raw))
    },
    close() {}
  }
  const guestSocket = { send() {}, close() {} }
  room.attach(host.playerId, host.reconnectToken, hostSocket)
  room.attach(guest.playerId, guest.reconnectToken, guestSocket)

  room.handle(host.playerId, {
    type: 'playSoundboard',
    payload: { clipId: 'clip-a', clipName: 'Horn', clientPlayId: 'client-uuid-1' }
  })
  room.handle(guest.playerId, {
    type: 'playSoundboard',
    payload: { clipId: 'clip-b', clipName: 'Drum', clientPlayId: 'client-uuid-2' }
  })

  const events = received.filter((msg) => msg.type === 'roomSoundboard')
  expect(events.length).toBe(2)
  expect(events[0].payload.playerId).toBe(host.playerId)
  expect(events[0].payload.clipId).toBe('clip-a')
  expect(events[0].payload.clientPlayId).toBe('client-uuid-1')
  expect(events[1].payload.playerId).toBe(guest.playerId)
  expect(events[1].payload.clipId).toBe('clip-b')
  expect(events[1].payload.clientPlayId).toBe('client-uuid-2')
  ;(room as any).clearTimers()
})

test('playSoundboardClip mixes multiple players concurrently and restarts only the spamming player', async () => {
  const prevWindow = (globalThis as any).window
  const prevFetch = globalThis.fetch
  const createdSources: Array<{ started: boolean; stopped: boolean; startArgs: number[] }> = []
  let decodeCount = 0
  let resumeCount = 0

  class MockAudioContext {
    state: AudioContextState = 'suspended'
    currentTime = 0
    destination = {}

    async resume() {
      this.state = 'running'
      resumeCount += 1
    }

    async decodeAudioData(_raw: ArrayBuffer) {
      decodeCount += 1
      return { duration: 4 }
    }

    createDynamicsCompressor() {
      const param = () => ({ setValueAtTime() {} })
      return {
        threshold: param(),
        knee: param(),
        ratio: param(),
        attack: param(),
        release: param(),
        connect() {},
        disconnect() {}
      }
    }

    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, setTargetAtTime() {} },
        connect() {},
        disconnect() {}
      }
    }

    createBufferSource() {
      const source = {
        buffer: null as any,
        onended: null as (() => void) | null,
        started: false,
        stopped: false,
        startArgs: [] as number[],
        start(...args: number[]) {
          source.started = true
          source.startArgs = args
        },
        stop() {
          source.stopped = true
        },
        connect() {},
        disconnect() {}
      }
      createdSources.push(source)
      return source
    }
  }

  ;(globalThis as any).window = {
    AudioContext: MockAudioContext,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout
  }
  globalThis.fetch = (async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(16)
  })) as any

  try {
    // Two players trigger the same uncached URL concurrently: both mix, single decode
    await Promise.all([
      playSoundboardClip('clip-shared', 'http://localhost/api/soundboard/clip-shared/audio?v=1', 100, 'player-1'),
      playSoundboardClip('clip-shared', 'http://localhost/api/soundboard/clip-shared/audio?v=1', 100, 'player-2')
    ])

    expect(resumeCount).toBeGreaterThanOrEqual(1)
    expect(decodeCount).toBe(1)
    expect(createdSources.length).toBe(2)
    expect(createdSources[0].started).toBe(true)
    expect(createdSources[0].stopped).toBe(false)
    expect(createdSources[1].started).toBe(true)
    expect(createdSources[1].stopped).toBe(false)
    expect(getSoundboardActiveChannelKeys().sort()).toEqual(['player-1', 'player-2'])

    // Player 1 spams: only player-1 restarts from 0s; player-2 stays untouched
    await playSoundboardClip('clip-other', 'http://localhost/api/soundboard/clip-other/audio?v=1', 100, 'player-1')
    expect(createdSources.length).toBe(3)
    expect(createdSources[0].stopped).toBe(true)
    expect(createdSources[1].stopped).toBe(false)
    expect(createdSources[2].started).toBe(true)
    expect(createdSources[2].stopped).toBe(false)
    expect(createdSources[2].startArgs).toEqual([0, 0, 4])
    expect(getSoundboardActiveChannelKeys().sort()).toEqual(['player-1', 'player-2'])

    // Muting player-1 stops only player-1
    stopActiveSoundboardClip('player-1')
    expect(createdSources[2].stopped).toBe(true)
    expect(createdSources[1].stopped).toBe(false)
    expect(getSoundboardActiveChannelKeys()).toEqual(['player-2'])
  } finally {
    stopActiveSoundboardClip()
    ;(globalThis as any).window = prevWindow
    globalThis.fetch = prevFetch
  }
})

test('allows 4-different-suit J-Q-K-A straight bomb and penalizes bombed player by -n points', () => {
  const manager = new RoomManager({ sweepIntervalMs: 0 })
  const { room, player: host } = manager.createRoom('Host', {
    deckCount: 1,
    seatCount: 4,
    idleTimeoutSeconds: 10,
    loseOnLastCardTwo: true
  })
  const p2 = room.addPlayer('p2', 'P2')
  const p3 = room.addPlayer('p3', 'P3')
  const p4 = room.addPlayer('p4', 'P4')
  const roster = [host, p2, p3, p4]

  ;(room as any).status = 'betweenRounds'
  ;(room as any).beginRound()

  // Round 1: Host wins first (+3 pts), others finish, P4 loses normally (0 pts)
  ;(room as any).players.get(host.playerId).hand = [{ id: 'h-4s', deckIndex: 0, rank: '4', suit: 'spades', playable: true }]
  ;(room as any).players.get(p2.playerId).hand = [{ id: 'p2-6s', deckIndex: 0, rank: '6', suit: 'spades', playable: true }]
  ;(room as any).players.get(p3.playerId).hand = [{ id: 'p3-8s', deckIndex: 0, rank: '8', suit: 'spades', playable: true }]
  ;(room as any).players.get(p4.playerId).hand = [
    { id: 'p4-9s', deckIndex: 0, rank: '9', suit: 'spades', playable: true },
    { id: 'p4-Ks', deckIndex: 0, rank: 'K', suit: 'spades', playable: true }
  ]
  for (const playerId of [host.playerId, p2.playerId, p3.playerId]) {
    const firstCard = (room as any).players.get(playerId).hand[0]
    ;(room as any).round.activePlayerId = playerId
    ;(room as any).round.lastPlay = null
    ;(room as any).round.turnMode = 'lead'
    room.play(playerId, [firstCard.id])
    if ((room as any).round?.phase === 'inheritance') {
      ;(room as any).resolveInheritance()
    }
  }

  // Round 2: 4 players active -> Host plays single 2, P2 drops J-Q-K-A with 4 different suits
  ;(room as any).beginRound()
  ;(room as any).players.get(host.playerId).hand = [
    { id: 'h2-2s', deckIndex: 0, rank: '2', suit: 'spades', playable: true },
    { id: 'h2-5c', deckIndex: 0, rank: '5', suit: 'clubs', playable: true }
  ]
  ;(room as any).players.get(p2.playerId).hand = [
    { id: 'p2-Js', deckIndex: 0, rank: 'J', suit: 'spades', playable: true },
    { id: 'p2-Qh', deckIndex: 0, rank: 'Q', suit: 'hearts', playable: true },
    { id: 'p2-Kd', deckIndex: 0, rank: 'K', suit: 'diamonds', playable: true },
    { id: 'p2-Ac', deckIndex: 0, rank: 'A', suit: 'clubs', playable: true }
  ]
  ;(room as any).players.get(p3.playerId).hand = [{ id: 'p32-7h', deckIndex: 0, rank: '7', suit: 'hearts', playable: true }]
  ;(room as any).players.get(p4.playerId).hand = [{ id: 'p42-8d', deckIndex: 0, rank: '8', suit: 'diamonds', playable: true }]
  ;(room as any).round.activePlayerId = host.playerId
  ;(room as any).round.lastPlay = null
  ;(room as any).round.turnMode = 'lead'

  room.play(host.playerId, ['h2-2s'])
  expect((room as any).round.phase).toBe('bombWindow')
  room.play(p2.playerId, ['p2-Js', 'p2-Qh', 'p2-Kd', 'p2-Ac'])

  const afterBomb = (room as any).toPrivate(host.playerId).public
  expect(afterBomb.status).toBe('betweenRounds')
  expect(afterBomb.round.winnerReason).toBe('bombed')
  expect(afterBomb.round.loserPlayerId).toBe(host.playerId)

  const board = room.getLeaderboard() as Array<{ playerId: string; points: number }>
  const byId = new Map(board.map((row) => [row.playerId, row.points]))
  // Host had +3 in Round 1 and got bombed in 4-player Round 2 (-4) => cumulative -1
  expect(byId.get(host.playerId)).toBe(-1)
  // Everyone else in the bombed round gets +1 point each
  expect(byId.get(p2.playerId)).toBe(3) // +2 in Round 1, +1 in Round 2
  expect(byId.get(p3.playerId)).toBe(2) // +1 in Round 1, +1 in Round 2
  expect(byId.get(p4.playerId)).toBe(1) //  0 in Round 1, +1 in Round 2
  for (const player of roster) expect(byId.has(player.playerId)).toBe(true)
  ;(room as any).clearTimers()
})
