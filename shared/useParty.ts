import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import type { Action, RoomListing, View } from './protocol'
import { SEAT_GRACE_MS, SEAT_IN_USE, turnKey } from './protocol'
import { observeServerTime, resetStudioClock } from './studioClock'

const SESSION_KEY = 'survey-night.seat'
const ACK_TIMEOUT_MS = 5000
const SEAT_RETRY_MS = 1000
const MAX_SEAT_RETRY_MS = 5000
const RECONNECT_NOTICE = 'Reconnecting to the studio. Try again in a moment.'

function newRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  )
}

export function useParty() {
  const socketRef = useRef<Socket | null>(null)
  const tokenRef = useRef<string | null | undefined>(undefined)
  const freshSeat = useRef<(() => void) | null>(null)
  const roomCode = useRef<string | null>(null)
  const roomVersion = useRef(0)
  const [view, setView] = useState<View | null>(null)
  const [lobby, setLobby] = useState<RoomListing[]>([])
  const [error, setError] = useState('')
  const [connected, setConnected] = useState(false)
  const [seatConflict, setSeatConflict] = useState<false | 'retrying' | 'paused'>(false)
  useEffect(() => {
    let retryUntil: number | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let retryDelay = SEAT_RETRY_MS
    const socket = io({
      autoConnect: false,
      auth: (finish) => {
        if (tokenRef.current === undefined) {
          try {
            tokenRef.current = sessionStorage.getItem(SESSION_KEY)
          } catch {
            tokenRef.current = null
          }
        }
        finish({ token: tokenRef.current })
      },
    })
    socketRef.current = socket
    function endConflict() {
      clearTimeout(retryTimer)
      retryUntil = undefined
      retryDelay = SEAT_RETRY_MS
      setSeatConflict(false)
    }
    freshSeat.current = () => {
      if (retryUntil === undefined) return
      endConflict()
      socket.disconnect()
      tokenRef.current = null
      try { sessionStorage.removeItem(SESSION_KEY) } catch { /* The in-memory choice also applies without storage. */ }
      roomVersion.current++
      roomCode.current = null
      setView(null)
      setError('')
      socket.connect()
    }
    socket.on('connect', () => {
      endConflict()
      resetStudioClock()
      const connection = socket.id
      const sentAt = performance.now()
      socket
        .timeout(ACK_TIMEOUT_MS)
        .emit('clock', (err: Error | null, epoch?: number) => {
          if (
            !err &&
            socket.connected &&
            socket.id === connection &&
            socketRef.current === socket &&
            typeof epoch === 'number'
          ) {
            observeServerTime(epoch, sentAt)
          }
        })
    })
    socket.on('session', (token: string) => {
      tokenRef.current = token
      try {
        sessionStorage.setItem(SESSION_KEY, token)
      } catch {
        /* The live connection still works. */
      }
    })
    socket.on('view', (next: View | null, serverNow?: number) => {
      const nextCode = next?.room.code ?? null
      if (nextCode !== roomCode.current) {
        roomCode.current = nextCode
        roomVersion.current++
      }
      if (typeof serverNow === 'number') observeServerTime(serverNow)
      setView(next)
      setConnected(true)
      setError((current) => (current === RECONNECT_NOTICE ? '' : current))
    })
    socket.on('lobby', setLobby)
    socket.on('disconnect', () => setConnected(false))
    socket.on('connect_error', (err: Error & { data?: { code?: string } }) => {
      setConnected(false)
      if (err.data?.code !== SEAT_IN_USE && retryUntil === undefined) return
      // A rejected namespace handshake needs an explicit retry. Keep the saved token throughout.
      if (socket.active) socket.disconnect()
      clearTimeout(retryTimer)
      const now = performance.now()
      retryUntil ??= now + SEAT_GRACE_MS
      const remaining = retryUntil - now
      if (remaining <= 0) {
        setSeatConflict('paused')
        return
      }
      setSeatConflict('retrying')
      retryTimer = setTimeout(() => {
        if (retryUntil !== undefined && performance.now() < retryUntil) socket.connect()
        else setSeatConflict('paused')
      }, Math.min(retryDelay, remaining))
      retryDelay = Math.min(retryDelay * 2, MAX_SEAT_RETRY_MS)
    })
    socket.connect()
    return () => {
      clearTimeout(retryTimer)
      freshSeat.current = null
      socket.removeAllListeners()
      socket.disconnect()
      socketRef.current = null
    }
  }, [])
  const act = useCallback(
    (action: Action) => {
      const socket = socketRef.current
      if (!socket?.connected) {
        setError(RECONNECT_NOTICE)
        return
      }
      setError('')
      if (action.type === 'leave') roomVersion.current++
      const version = roomVersion.current
      const connectionId = socket.id
      const payload = {
        ...action,
        requestId: newRequestId(),
        ...(view?.match ? { expected: turnKey(view.match) } : {}),
      }
      const send = (mayRetry: boolean) => {
        socket
          .timeout(ACK_TIMEOUT_MS)
          .emit(
            'act',
            payload,
            (
              failure: Error | null,
              result?: { ok: boolean; error?: string },
            ) => {
              if (
                socketRef.current !== socket ||
                roomVersion.current !== version
              )
                return
              if (!socket.connected) {
                setError(RECONNECT_NOTICE)
                return
              }
              if (socket.id !== connectionId) return
              if (failure && mayRetry) send(false)
              else if (failure)
                setError(
                  'The studio did not confirm that action. Check the board before trying again.',
                )
              else if (!result?.ok)
                setError(result?.error ?? 'That action is unavailable.')
            },
          )
      }
      send(true)
    },
    [view],
  )
  const clearError = useCallback(() => setError(''), [])
  const startAsNewPlayer = useCallback(() => freshSeat.current?.(), [])
  return { view, lobby, connected, error, act, clearError, seatConflict, startAsNewPlayer }
}
