import { useCallback, useEffect, useRef, useState } from 'react'
import { onWsFrame, useWsStore } from '@/api/ws'
import { useSessionStore } from '@/state/sessionStore'
import { ensureVoiceWired, useVoiceStore } from '@/state/voiceStore'
import { usePeerMesh } from './usePeerMesh'
import { useSpeaking } from './useSpeaking'
import { toastError } from '@/ui'

// useVoiceRoom — жизненный цикл голосового сеанса поверх mesh.
// Баннер «Проверьте TURN» через 15 с без connected хотя бы одного пира (или без roster).

export type VoiceConnStatus = 'idle' | 'joining' | 'connected' | 'failed' | 'left' | 'full'

export type VoiceRoomHandle = {
  myChannelId: string | null
  muted: boolean
  deafened: boolean
  status: VoiceConnStatus
  localStream: MediaStream | null
  remoteStreams: Map<string, MediaStream>
  join: (channelId: string) => Promise<void>
  leave: () => void
  setMuted: (v: boolean) => void
  setDeafened: (v: boolean) => void
}

export function useVoiceRoom(): VoiceRoomHandle {
  const meId = useSessionStore((s) => s.me?.id ?? null)
  const myChannelId = useVoiceStore((s) => s.myChannelId)
  const muted = useVoiceStore((s) => s.muted)
  const deafened = useVoiceStore((s) => s.deafened)
  const mesh = usePeerMesh()
  const [status, setStatus] = useState<VoiceConnStatus>('idle')
  const joinedAtRef = useRef(0)
  const everConnectedRef = useRef(false)
  const statusRef = useRef<VoiceConnStatus>('idle')
  statusRef.current = status

  useEffect(() => {
    ensureVoiceWired()
  }, [])

  const onLocalSpeaking = useCallback((speaking: boolean) => {
    useWsStore.getState().send({ type: 'voice.speaking', speaking, channel_id: useVoiceStore.getState().myChannelId ?? undefined })
  }, [])

  useSpeaking({
    localStream: mesh.localStream,
    remoteStreams: mesh.remoteStreams,
    meId,
    onLocalSpeaking,
    muted,
  })

  const join = useCallback(
    async (channelId: string) => {
      const store = useVoiceStore.getState()
      if (store.myChannelId === channelId) return
      setStatus('joining')
      everConnectedRef.current = false
      try {
        await mesh.join(channelId)
        store.setMyChannel(channelId)
        joinedAtRef.current = Date.now()
        window.setTimeout(() => {
          if (statusRef.current === 'joining' && !everConnectedRef.current) {
            // Нет ни одного RTCPeerConnection в состоянии connected за 15 с —
            // соединение не поднялось (TURN/NAT). Само поле «failed» выставит наблюдатель ниже.
          }
        }, 15_000)
      } catch {
        setStatus('failed')
        toastError('Нет доступа к микрофону', 'Разрешите микрофон в настройках браузера и попробуйте снова.')
      }
    },
    [mesh],
  )

  const leave = useCallback(() => {
    mesh.leave()
    useVoiceStore.getState().setMyChannel(null)
    useVoiceStore.getState().clearSpeaking()
    setStatus('left')
    everConnectedRef.current = false
  }, [mesh])

  const setMuted = useCallback(
    (v: boolean) => {
      useVoiceStore.getState().setMuted(v)
      mesh.setMutedTrack(v)
      useWsStore.getState().send({ type: 'voice.state', muted: v, deafened: useVoiceStore.getState().deafened, channel_id: useVoiceStore.getState().myChannelId ?? undefined })
      if (v) {
        useWsStore.getState().send({ type: 'voice.speaking', speaking: false, channel_id: useVoiceStore.getState().myChannelId ?? undefined })
        if (meId) useVoiceStore.getState().setSpeaking(meId, false)
      }
    },
    [meId, mesh],
  )

  const setDeafened = useCallback(
    (v: boolean) => {
      useVoiceStore.getState().setDeafened(v)
      useWsStore.getState().send({ type: 'voice.state', muted: useVoiceStore.getState().muted, deafened: v, channel_id: useVoiceStore.getState().myChannelId ?? undefined })
    },
    [mesh],
  )

  // Реакции на кадры: full/forbidden, roster без себя после reconnect, membership.revoked.
  useEffect(() => {
    const off = onWsFrame((frame) => {
      if (frame.type === 'voice.full') {
        setStatus('full')
        toastError('Голосовой канал полон', 'В канале уже 6 человек.')
        useVoiceStore.getState().setMyChannel(null)
      }
      if (frame.type === 'error') {
        if (frame.code === 'forbidden' && statusRef.current === 'joining') {
          setStatus('failed')
          toastError('Нет доступа к голосовому каналу', 'Вы не участник этого сервера.')
          useVoiceStore.getState().setMyChannel(null)
        }
        if (frame.code === 'voice_full' || frame.code === 'voice.full') {
          setStatus('full')
          toastError('Голосовой канал полон', 'В канале уже 6 человек.')
          useVoiceStore.getState().setMyChannel(null)
        }
      }
      if (frame.type === 'voice.roster' && frame.channel_id === useVoiceStore.getState().myChannelId) {
        const ids = (frame.participants?.length ? frame.participants.map((p) => p.user_id) : frame.user_ids) ?? []
        if (meId && !ids.includes(meId)) {
          // После reconnect сервер не видит нас в комнате — медиа мертво, нужна повторная кнопка.
          mesh.leave()
          useVoiceStore.getState().setMyChannel(null)
          setStatus('left')
          toastError('Голос отключён: соединение потеряно', 'Нажмите «Присоединиться», чтобы вернуться в канал.')
        } else if (ids.length > 1) {
          everConnectedRef.current = true
          setStatus((prev) => (prev === 'joining' ? 'connected' : prev))
        }
      }
      if (frame.type === 'membership.revoked') {
        if (useVoiceStore.getState().myChannelId) {
          mesh.leave()
          useVoiceStore.getState().setMyChannel(null)
          setStatus('left')
        }
      }
    })
    return off
  }, [meId, mesh])

  // Таймер баннера: 15 с после join без единого connected-пира или roster>1.
  useEffect(() => {
    if (status !== 'joining') return
    const t = window.setTimeout(() => {
      if (statusRef.current === 'joining' && !everConnectedRef.current) {
        setStatus('failed')
      }
    }, 15_000)
    return () => window.clearTimeout(t)
  }, [status, myChannelId])

  // Deafen: глушим удалённое воспроизведение (скрытые <audio> в VoiceBar смотрят стор).
  useEffect(() => {
    if (deafened) {
      useWsStore.getState().send({ type: 'voice.speaking', speaking: false, channel_id: useVoiceStore.getState().myChannelId ?? undefined })
    }
  }, [deafened])

  return {
    myChannelId,
    muted,
    deafened,
    status,
    localStream: mesh.localStream,
    remoteStreams: mesh.remoteStreams,
    join,
    leave,
    setMuted,
    setDeafened,
  }
}
