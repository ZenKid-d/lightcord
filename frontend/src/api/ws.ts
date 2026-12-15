import { create } from 'zustand'
import type { WsClientFrame, WsServerFrame } from './types'

// Один WebSocket на вкладку (P4): чат, presence, голосовой сигналинг, уведомления.
// Reconnect: экспоненциальный backoff 1s..10s. Код закрытия 4401 = сессия отозвана:
// переход на экран входа, переподключения НЕТ.
export const WS_REVOKED_CLOSE_CODE = 4401

type WsStatus = 'idle' | 'connecting' | 'open' | 'closed' | 'revoked'

interface WsState {
  status: WsStatus
  send: (frame: WsClientFrame) => void
  connect: () => void
  disconnect: () => void
}

let socket: WebSocket | null = null
let reconnectTimer: number | undefined
let reconnectDelay = 1000
let manualClose = false
const listeners = new Set<(frame: WsServerFrame) => void>()

export function onWsFrame(fn: (frame: WsServerFrame) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function emit(frame: WsServerFrame) {
  for (const fn of listeners) fn(frame)
}

function scheduleReconnect(connect: () => void) {
  if (manualClose) return
  window.clearTimeout(reconnectTimer)
  reconnectTimer = window.setTimeout(() => {
    reconnectDelay = Math.min(reconnectDelay * 2, 10_000)
    connect()
  }, reconnectDelay)
}

export const useWsStore = create<WsState>((set, get) => {
  const connect = () => {
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return
    manualClose = false
    set({ status: 'connecting' })
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = `${proto}//${window.location.host}/ws`
    let ws: WebSocket
    try {
      ws = new WebSocket(url)
    } catch {
      set({ status: 'closed' })
      scheduleReconnect(connect)
      return
    }
    socket = ws
    ws.onopen = () => {
      reconnectDelay = 1000
      set({ status: 'open' })
      // Начальная видимость — чтобы сервер знал, можно ли пушить.
      ws.send(JSON.stringify({ type: 'client.visibility', visible: document.visibilityState === 'visible' } satisfies WsClientFrame))
    }
    ws.onmessage = (ev) => {
      try {
        const frame = JSON.parse(String(ev.data)) as WsServerFrame
        emit(frame)
      } catch {
        /* не-JSON кадр — игнорируем */
      }
    }
    ws.onclose = (ev) => {
      if (socket === ws) socket = null
      if (ev.code === WS_REVOKED_CLOSE_CODE) {
        manualClose = true
        set({ status: 'revoked' })
        return
      }
      set({ status: 'closed' })
      scheduleReconnect(connect)
    }
    ws.onerror = () => {
      try { ws.close() } catch { /* noop */ }
    }
  }

  return {
    status: 'idle',
    connect,
    disconnect() {
      manualClose = true
      window.clearTimeout(reconnectTimer)
      try { socket?.close() } catch { /* noop */ }
      socket = null
      set({ status: 'closed' })
    },
    send(frame) {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(frame))
      }
      void get
    },
  }
})

// Видимость вкладки → сервер (правило push: нет видимого клиента → push, 4.10).
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    useWsStore.getState().send({ type: 'client.visibility', visible: document.visibilityState === 'visible' })
  })
}
