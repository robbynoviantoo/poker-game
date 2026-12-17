import { join, resolve } from 'node:path'
import { Elysia } from 'elysia'
import { RoomJoinError, RoomManager, type ClientMessage } from './rooms.ts'
import { SoundboardStore } from './soundboard.ts'

type Connection = { playerId: string; joinCode: string }
const connections = new Map<string, Connection>()
const activeSockets = new Set<{ send(message: string): unknown }>()
const soundboard = new SoundboardStore()
const rooms = new RoomManager({
  purgeOrphanedOnStart: true,
  onRoomsClosed(closedCodes) {
    const closedSet = new Set(closedCodes)
    for (const [socketId, conn] of connections.entries()) {
      if (closedSet.has(conn.joinCode)) {
        connections.set(socketId, { playerId: '', joinCode: '' })
      }
    }
    broadcastRoomList()
  }
})
const webDist = resolve(import.meta.dir, '../../web/dist')

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders }
  })
}

function broadcastSoundboardList(): void {
  const payload = JSON.stringify({ type: 'soundboardUpdated', payload: soundboard.list() })
  for (const ws of activeSockets) {
    try { ws.send(payload) } catch { /* ignore closed socket */ }
  }
}

function broadcastRoomList(): void {
  const payload = JSON.stringify({ type: 'roomList', payload: rooms.listRooms() })
  for (const ws of activeSockets) {
    try { ws.send(payload) } catch { /* ignore closed socket */ }
  }
}

const app = new Elysia()
  .get('/health', () => ({ ok: true }))
  .options('/api/soundboard/*', () => new Response(null, { status: 204, headers: corsHeaders }))
  .options('/api/soundboard', () => new Response(null, { status: 204, headers: corsHeaders }))
  .get('/api/soundboard', () => jsonResponse(soundboard.list()))
  .post('/api/soundboard', async ({ request }) => {
    try {
      const body = await request.json() as { name?: unknown; mimeType?: unknown; durationSeconds?: unknown; volumePercent?: unknown; dataBase64?: unknown }
      const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64 : ''
      const rawBytes = Buffer.from(dataBase64, 'base64')
      const clip = soundboard.add({
        name: String(body.name ?? ''),
        mimeType: String(body.mimeType ?? ''),
        durationSeconds: Number(body.durationSeconds ?? 0),
        volumePercent: body.volumePercent !== undefined ? Number(body.volumePercent) : undefined,
        data: new Uint8Array(rawBytes)
      })
      broadcastSoundboardList()
      return jsonResponse(clip, 201)
    } catch (error) {
      return jsonResponse({ message: error instanceof Error ? error.message : 'Upload gagal' }, 400)
    }
  })
  .patch('/api/soundboard/:id', async ({ params, request }) => {
    try {
      const body = await request.json() as { volumePercent?: unknown }
      const updated = soundboard.updateVolume(params.id, Number(body.volumePercent ?? 100))
      if (!updated) return jsonResponse({ message: 'Soundboard tidak ditemukan' }, 404)
      broadcastSoundboardList()
      return jsonResponse(updated)
    } catch (error) {
      return jsonResponse({ message: error instanceof Error ? error.message : 'Gagal memperbarui volume' }, 400)
    }
  })
  .get('/api/soundboard/:id/audio', ({ params }) => {
    const clip = soundboard.get(params.id)
    if (!clip) return new Response('Not found', { status: 404, headers: corsHeaders })
    const body = new Uint8Array(clip.data).buffer
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': clip.mimeType,
        'Cache-Control': 'public, max-age=3600',
        ...corsHeaders
      }
    })
  })
  .delete('/api/soundboard/:id', ({ params }) => {
    const removed = soundboard.remove(params.id)
    if (!removed) return jsonResponse({ message: 'Soundboard tidak ditemukan' }, 404)
    broadcastSoundboardList()
    return jsonResponse({ ok: true })
  })
  .ws('/ws', {
    open(ws) {
      connections.set(ws.id, { playerId: '', joinCode: '' })
      activeSockets.add(ws)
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
          const previous = connections.get(ws.id)
          if (previous?.playerId && previous.joinCode) {
            try { rooms.get(previous.joinCode).detach(previous.playerId, ws) } catch { /* ignore */ }
          }
          const parsedSeatCount = Number(payload.seatCount)
          const result = rooms.createRoom(String(payload.playerName ?? 'Host'), {
            deckCount: Number(payload.deckCount ?? 1),
            seatCount: Number.isFinite(parsedSeatCount) && parsedSeatCount > 0 ? parsedSeatCount : 50,
            idleTimeoutSeconds: Number(payload.idleTimeoutSeconds ?? 10),
            loseOnLastCardTwo: payload.loseOnLastCardTwo !== false
          })
          result.room.attach(result.player.playerId, result.player.reconnectToken, ws)
          connections.set(ws.id, { playerId: result.player.playerId, joinCode: result.room.joinCode })
          ws.send(JSON.stringify({ type: 'roomJoined', payload: { joinCode: result.room.joinCode, ...result.player } }))
          broadcastRoomList()
          return
        }
        if (message.type === 'joinRoom') {
          const room = rooms.get(String(payload.joinCode ?? ''))
          const previous = connections.get(ws.id)
          const player = room.addPlayer(crypto.randomUUID(), String(payload.playerName ?? 'Player'), typeof payload.seatCode === 'string' ? payload.seatCode : undefined)
          if (previous?.playerId && previous.joinCode && (previous.joinCode !== room.joinCode || previous.playerId !== player.playerId)) {
            try { rooms.get(previous.joinCode).detach(previous.playerId, ws) } catch { /* ignore */ }
          }
          room.attach(player.playerId, player.reconnectToken, ws)
          connections.set(ws.id, { playerId: player.playerId, joinCode: room.joinCode })
          ws.send(JSON.stringify({ type: 'roomJoined', payload: { joinCode: room.joinCode, ...player } }))
          broadcastRoomList()
          return
        }
        if (message.type === 'reconnect') {
          const playerId = String(payload.playerId ?? '')
          const previous = connections.get(ws.id)
          let room
          try {
            room = rooms.get(String(payload.joinCode ?? ''))
            if (previous?.playerId && previous.joinCode && (previous.joinCode !== room.joinCode || previous.playerId !== playerId)) {
              try { rooms.get(previous.joinCode).detach(previous.playerId, ws) } catch { /* ignore */ }
            }
            room.reconnect(playerId, String(payload.reconnectToken ?? ''), ws)
          } catch {
            // room gone / player unknown / bad token: client must drop its saved session
            throw new RoomJoinError('SESSION_INVALID', 'Saved session is no longer valid')
          }
          connections.set(ws.id, { playerId, joinCode: room.joinCode })
          ws.send(JSON.stringify({ type: 'reconnected', payload: { playerId, joinCode: room.joinCode } }))
          broadcastRoomList()
          return
        }
        const connection = connections.get(ws.id)
        if (!connection?.playerId || !connection.joinCode) throw new Error('Join or create a room first')
        const activeRoom = rooms.get(connection.joinCode)
        activeRoom.handle(connection.playerId, message)
        if (message.type === 'updateRoomSettings' || message.type === 'startRound' || message.type === 'restartRound' || message.type === 'renameRoom') {
          broadcastRoomList()
        }
        if (message.type === 'leaveRoom') {
          connections.set(ws.id, { playerId: '', joinCode: '' })
          if (!activeRoom.isClosed()) broadcastRoomList()
        }
        if (activeRoom.isClosed()) {
          for (const [socketId, conn] of connections.entries()) {
            if (conn.joinCode === connection.joinCode) {
              connections.set(socketId, { playerId: '', joinCode: '' })
            }
          }
          rooms.pruneInactiveRooms()
          broadcastRoomList()
        }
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
      activeSockets.delete(ws)
      const connection = connections.get(ws.id)
      connections.delete(ws.id)
      if (connection?.playerId && connection.joinCode) {
        try {
          rooms.get(connection.joinCode).detach(connection.playerId, ws)
        } catch {
          // connection or room already gone
        }
        broadcastRoomList()
      }
    }
  })
  // production: serve the Vite build (ponytail: no cache headers/compression, add if traffic matters)
  .get('/*', async ({ params }) => {
    const file = Bun.file(resolve(webDist, params['*'] ?? ''))
    return resolve(file.name ?? '').startsWith(webDist) && await file.exists() ? file : Bun.file(join(webDist, 'index.html'))
  })
  .listen({ hostname: process.env.HOST ?? '0.0.0.0', port: Number(process.env.PORT ?? 3000) })

console.log(`Pokeran server running at ${app.server?.hostname}:${app.server?.port}`)
