import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import type { Action, RoomListing, View } from './protocol'
import { turnKey } from './protocol'
import { observeServerTime } from './studioClock'

const SESSION_KEY = 'survey-night.seat'

export function useParty() {
  const socketRef = useRef<Socket | null>(null)
  const [view, setView] = useState<View | null>(null)
  const [lobby, setLobby] = useState<RoomListing[]>([])
  const [error, setError] = useState('')
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    const socket = io({
      autoConnect: false,
      auth: (finish) => {
        let token: string | null = null
        try {
          token = sessionStorage.getItem(SESSION_KEY)
        } catch {
          /* Storage may be disabled. */
        }
        finish({ token })
      },
    })
    socketRef.current = socket
    socket.on('session', (token: string) => {
      try {
        sessionStorage.setItem(SESSION_KEY, token)
      } catch {
        /* The live connection still works. */
      }
    })
    socket.on('view', (next: View | null, serverNow?: number) => {
      if (typeof serverNow === 'number') observeServerTime(serverNow)
      setView(next)
      setConnected(true)
    })
    socket.on('lobby', setLobby)
    socket.on('disconnect', () => setConnected(false))
    socket.on('connect_error', () => setConnected(false))
    socket.connect()
    return () => {
      socket.removeAllListeners()
      socket.disconnect()
      socketRef.current = null
    }
  }, [])
  const act = useCallback(
    (action: Action) => {
      const socket = socketRef.current
      if (!socket?.connected) {
        setError('Reconnecting to the studio. Try again in a moment.')
        return
      }
      setError('')
      const payload = view?.match
        ? { ...action, expected: turnKey(view.match) }
        : action
      socket
        .timeout(5000)
        .emit(
          'act',
          payload,
          (failure: Error | null, result?: { ok: boolean; error?: string }) => {
            if (failure)
              setError(
                'The studio did not confirm that action. Check the board before trying again.',
              )
            else if (!result?.ok)
              setError(result?.error ?? 'That action is unavailable.')
          },
        )
    },
    [view],
  )
  const clearError = useCallback(() => setError(''), [])
  return { view, lobby, connected, error, act, clearError }
}
