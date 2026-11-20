import { join, resolve } from 'node:path'
import { Elysia } from 'elysia'
import { RoomJoinError, RoomManager, type ClientMessage } from './rooms.ts'

const rooms = new RoomManager()
type Connection = { playerId: string; joinCode: string }
const connections = new Map<string, Connection>()
const webDist = resolve(import.meta.dir, '../../web/dist')
const app = new Elysia()
  .get('/health', () => ({ ok: true }))
  .ws('/ws', {
    open(ws) {
      connections.set(ws.id, { playerId: '', joinCode: '' })
    },
    message(ws, rawMessage) {
      try {
        const message = typeof rawMessage === 'string' ? JSON.parse(rawMessage) as ClientMessage : rawMessage as ClientMessage
        const payload = message.payload ?? {}
        if (message.type === 'listRooms') {
          ws.send(JSON.stringify({ type: 'roomList', payload: rooms.listRooms() }))
          return
        }
        if (message.type === 'createRoom') {
          const result = rooms.createRoom(String(payload.playerName ?? 'Host'), {
            deckCount: Number(payload.deckCount ?? 1),
            seatCount: Number(payload.seatCount ?? 4),
            idleTimeoutSeconds: Number(payload.idleTimeoutSeconds ?? 10),
            loseOnLastCardTwo: payload.loseOnLastCardTwo !== false
          })
          result.room.attach(result.player.playerId, result.player.reconnectToken, ws)
          connections.set(ws.id, { playerId: result.player.playerId, joinCode: result.room.joinCode })
          ws.send(JSON.stringify({ type: 'roomJoined', payload: { joinCode: result.room.joinCode, ...result.player } }))
          return
        }
        if (message.type === 'joinRoom') {
          const room = rooms.get(String(payload.joinCode ?? ''))
          const player = room.addPlayer(crypto.randomUUID(), String(payload.playerName ?? 'Player'), typeof payload.seatCode === 'string' ? payload.seatCode : undefined)
          room.attach(player.playerId, player.reconnectToken, ws)
          connections.set(ws.id, { playerId: player.playerId, joinCode: room.joinCode })
          ws.send(JSON.stringify({ type: 'roomJoined', payload: { joinCode: room.joinCode, ...player } }))
          return
        }
        if (message.type === 'reconnect') {
          const playerId = String(payload.playerId ?? '')
          let room
          try {
            room = rooms.get(String(payload.joinCode ?? ''))
            room.reconnect(playerId, String(payload.reconnectToken ?? ''), ws)
          } catch {
            // room gone / player unknown / bad token: client must drop its saved session
            throw new RoomJoinError('SESSION_INVALID', 'Saved session is no longer valid')
          }
          connections.set(ws.id, { playerId, joinCode: room.joinCode })
          ws.send(JSON.stringify({ type: 'reconnected', payload: { playerId, joinCode: room.joinCode } }))
          return
        }
        const connection = connections.get(ws.id)
        if (!connection?.playerId || !connection.joinCode) throw new Error('Join or create a room first')
        rooms.get(connection.joinCode).handle(connection.playerId, message)
      } catch (error) {
        ws.send(JSON.stringify({
          type: 'actionRejected',
          payload: {
            code: error instanceof RoomJoinError ? error.code : 'ACTION_REJECTED',
            message: error instanceof Error ? error.message : 'Unknown error'
          }
        }))
      }
    },
    close(ws) {
      const connection = connections.get(ws.id)
      if (connection?.playerId && connection.joinCode) {
        try { rooms.get(connection.joinCode).detach(connection.playerId) } catch { /* connection already gone */ }
      }
      connections.delete(ws.id)
    }
  })
  // production: serve the Vite build (ponytail: no cache headers/compression, add if traffic matters)
  .get('/*', async ({ params }) => {
    const file = Bun.file(resolve(webDist, params['*'] ?? ''))
    return resolve(file.name ?? '').startsWith(webDist) && await file.exists() ? file : Bun.file(join(webDist, 'index.html'))
  })
  .listen({ hostname: process.env.HOST ?? '0.0.0.0', port: Number(process.env.PORT ?? 3000) })

console.log(`Pokeran server running at ${app.server?.hostname}:${app.server?.port}`)
