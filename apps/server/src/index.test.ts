import { expect, test } from 'bun:test'
import { RoomManager } from './rooms.ts'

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
