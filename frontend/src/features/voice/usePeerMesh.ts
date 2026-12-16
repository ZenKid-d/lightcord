import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '@/api/client'
import { onWsFrame, useWsStore } from '@/api/ws'
import { useSessionStore } from '@/state/sessionStore'
import { translate } from '@/i18n'
import { getCurrentLang } from '@/i18n/currentLang'
import { useVoiceStore } from '@/state/voiceStore'
import {
  isPolitePeer,
  isRtcSignalData,
  normalizeIceConfig,
  iceTtlSeconds,
  rosterDiff,
  shouldInitiateOffer,
  type IceConfigResponse,
  type VoiceParticipant,
} from './voiceLogic'

// usePeerMesh — WebRTC mesh (≤6): по одному RTCPeerConnection на пира, perfect negotiation.
// Поливайт (вежливый) — меньший user_id: при глифте откатывает свой offer.
// Initiator offer — меньший user_id. Сигналинг: voice.signal {to, data:{kind,...}}.
// Roster без пира → закрыть его RTCPeerConnection (kick-семантика Б3).
// ICE: GET /api/voice/ice-config, обновление 0.75×TTL и при ошибке TURN, restartIce на всех пирах.

interface PeerState {
  pc: RTCPeerConnection
  makingOffer: boolean
  ignoreOffer: boolean
}

export interface PeerMeshHandle {
  localStream: MediaStream | null
  remoteStreams: Map<string, MediaStream>
  join: (channelId: string) => Promise<void>
  leave: () => void
  setMutedTrack: (muted: boolean) => void
}

export function usePeerMesh(): PeerMeshHandle {
  const meId = useSessionStore((s) => s.me?.id ?? null)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [, setRemoteVersion] = useState(0)
  const peersRef = useRef(new Map<string, PeerState>())
  const remoteStreamsRef = useRef(new Map<string, MediaStream>())
  const iceConfigRef = useRef<IceConfigResponse>({ iceServers: [] })
  const iceTimerRef = useRef<number | undefined>(undefined)
  const channelRef = useRef<string | null>(null)
  const meIdRef = useRef<string | null>(meId)
  meIdRef.current = meId

  const bumpRemote = useCallback(() => setRemoteVersion((v) => v + 1), [])

  const scheduleIceRefresh = useCallback(function schedule(ttlSeconds: number) {
    window.clearTimeout(iceTimerRef.current)
    const delay = Math.max(15_000, Math.floor(ttlSeconds * 0.75) * 1000)
    iceTimerRef.current = window.setTimeout(() => {
      void (async () => {
        try {
          const raw = await api.get<unknown>('/api/voice/ice-config')
          const cfg = normalizeIceConfig(raw)
          iceConfigRef.current = cfg
          for (const p of peersRef.current.values()) {
            try {
              void p.pc.restartIce()
            } catch {
              /* пир уже закрыт */
            }
          }
          schedule(iceTtlSeconds(cfg))
        } catch {
          schedule(3600)
        }
      })()
    }, delay)
  }, [])

  const fetchIce = useCallback(async (): Promise<IceConfigResponse> => {
    try {
      const raw = await api.get<unknown>('/api/voice/ice-config')
      const cfg = normalizeIceConfig(raw)
      iceConfigRef.current = cfg
      scheduleIceRefresh(iceTtlSeconds(cfg))
      return cfg
    } catch {
      // Бэкенд S5 может отсутствовать локально — STUN-only fallback, голос по LAN продолжит работу.
      return { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }
    }
  }, [scheduleIceRefresh])

  const closePeer = useCallback((peerId: string) => {
    const st = peersRef.current.get(peerId)
    if (st) {
      try { st.pc.close() } catch { /* noop */ }
      peersRef.current.delete(peerId)
    }
    if (remoteStreamsRef.current.delete(peerId)) bumpRemote()
  }, [bumpRemote])

  const closeAllPeers = useCallback(() => {
    for (const peerId of [...peersRef.current.keys()]) closePeer(peerId)
    remoteStreamsRef.current.clear()
    bumpRemote()
  }, [closePeer, bumpRemote])

  const sendSignal = useCallback((to: string, data: unknown) => {
    useWsStore.getState().send({ type: 'voice_signal', to, data, channel_id: channelRef.current ?? undefined })
  }, [])

  const makePeer = useCallback((peerId: string, cfg: IceConfigResponse): PeerState => {
    const existing = peersRef.current.get(peerId)
    if (existing) return existing
    const pc = new RTCPeerConnection({ iceServers: cfg.iceServers as RTCIceServer[] })
    const st: PeerState = { pc, makingOffer: false, ignoreOffer: false }
    peersRef.current.set(peerId, st)

    pc.onicecandidate = (ev) => {
      if (ev.candidate) sendSignal(peerId, { kind: 'candidate', candidate: ev.candidate.toJSON() })
    }
    pc.ontrack = (ev) => {
      const stream = ev.streams[0]
      if (stream) {
        remoteStreamsRef.current.set(peerId, stream)
        bumpRemote()
      }
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        // Не закрываем пир здесь: roster решает закрытие (Б3). Только перезапуск ICE при failed.
        if (pc.connectionState === 'failed') {
          try { pc.restartIce() } catch { /* noop */ }
        }
      }
    }
    return st
  }, [bumpRemote, sendSignal])

  const negotiate = useCallback(async (peerId: string, pc: RTCPeerConnection, st: PeerState) => {
    try {
      st.makingOffer = true
      const offer = await pc.createOffer()
      if (pc.signalingState !== 'stable') return
      await pc.setLocalDescription(offer)
      sendSignal(peerId, { kind: 'offer', sdp: pc.localDescription ?? offer })
    } catch {
      /* переговоры прерваны — следующий roster/offer повторит */
    } finally {
      st.makingOffer = false
    }
  }, [sendSignal])

  const handleSignal = useCallback(async (from: string, data: unknown) => {
    const myId = meIdRef.current
    if (!myId || !isRtcSignalData(data)) return
    const cfg = iceConfigRef.current.iceServers.length ? iceConfigRef.current : await fetchIce()
    const st = makePeer(from, cfg)
    const pc = st.pc
    const polite = isPolitePeer(myId, from)
    try {
      if (data.kind === 'offer') {
        const offerCollision = st.makingOffer || pc.signalingState !== 'stable'
        st.ignoreOffer = !polite && offerCollision
        if (st.ignoreOffer) return
        if (offerCollision) {
          await pc.setRemoteDescription(data.sdp as RTCSessionDescriptionInit)
          // rollback локального offer поливайта
          try { await pc.setLocalDescription({ type: 'rollback' }) } catch { /* noop */ }
        } else {
          await pc.setRemoteDescription(data.sdp as RTCSessionDescriptionInit)
        }
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        sendSignal(from, { kind: 'answer', sdp: pc.localDescription ?? answer })
      } else if (data.kind === 'answer') {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(data.sdp as RTCSessionDescriptionInit)
        }
      } else if (data.kind === 'candidate') {
        try {
          await pc.addIceCandidate(data.candidate as RTCIceCandidateInit)
        } catch {
          if (!st.ignoreOffer) throw new Error('ice candidate rejected')
        }
      }
    } catch {
      /* сигналинг по одному пиру не должен ронять остальных */
    }
  }, [fetchIce, makePeer, sendSignal])

  // Входящие кадры сигналинга + roster-диффы закрытия.
  useEffect(() => {
    const off = onWsFrame((frame) => {
      if (frame.type === 'voice.signal') {
        void handleSignal(frame.from, frame.data)
      }
      if (frame.type === 'voice.roster' && frame.channel_id === channelRef.current) {
        const nextIds = frame.participants.map((p) => p.user_id)
        const current = [...peersRef.current.keys()]
        const { toClose, toOpen } = rosterDiff(current, nextIds.filter((id) => id !== meIdRef.current))
        for (const id of toClose) closePeer(id)
        const myId = meIdRef.current
        if (myId) {
          for (const peerId of toOpen) {
            if (shouldInitiateOffer(myId, peerId)) {
              const st = makePeer(peerId, iceConfigRef.current)
              void negotiate(peerId, st.pc, st)
            }
          }
        }
      }
      if (frame.type === 'membership.revoked') {
        closeAllPeers()
      }
    })
    return off
  }, [closeAllPeers, closePeer, handleSignal, makePeer, negotiate])

  const stopLocal = useCallback(() => {
    setLocalStream((prev) => {
      prev?.getTracks().forEach((tr) => tr.stop())
      return null
    })
  }, [])

  const leave = useCallback(() => {
    window.clearTimeout(iceTimerRef.current)
    useWsStore.getState().send({ type: 'voice_leave', channel_id: channelRef.current ?? undefined })
    closeAllPeers()
    stopLocal()
    channelRef.current = null
  }, [closeAllPeers, stopLocal])

  const join = useCallback(async (channelId: string) => {
    // iOS: AudioContext/медиа — только из жеста пользователя (клик «Присоединиться»).
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    })
    setLocalStream(stream)
    const cfg = await fetchIce()
    iceConfigRef.current = cfg.iceServers.length ? cfg : iceConfigRef.current
    channelRef.current = channelId
    useWsStore.getState().send({ type: 'voice_join', channelId })
    // Существующие из roster создадут offer по кадру voice.roster (initiator — меньший id).
    // Плюс: если roster уже в сторе, инициируем сразу для известных пиров.
    const roster: VoiceParticipant[] = useVoiceStore.getState().rosters[channelId] ?? []
    const myId = meIdRef.current
    if (myId) {
      for (const p of roster) {
        if (p.user_id !== myId && shouldInitiateOffer(myId, p.user_id)) {
          const st = makePeer(p.user_id, iceConfigRef.current)
          // локальный трек — до переговоров
          for (const tr of stream.getAudioTracks()) {
            try { st.pc.addTrack(tr, stream) } catch { /* дубль трека */ }
          }
          void negotiate(p.user_id, st.pc, st)
        }
      }
    }
  }, [fetchIce, makePeer, negotiate])

  const setMutedTrack = useCallback((muted: boolean) => {
    setLocalStream((prev) => {
      if (prev) {
        for (const tr of prev.getAudioTracks()) tr.enabled = !muted
      }
      return prev
    })
  }, [])

  // При входе в канал добавляем локальные треки пирам, созданным позже (ontrack-путь).
  useEffect(() => {
    if (!localStream) return
    for (const st of peersRef.current.values()) {
      const has = st.pc.getSenders().some((s) => s.track)
      if (!has) {
        for (const tr of localStream.getAudioTracks()) {
          try { st.pc.addTrack(tr, localStream) } catch { /* noop */ }
        }
      }
    }
  }, [localStream, peersRef.current.size])

  // Очистка при размонтировании.
  useEffect(() => {
    return () => {
      window.clearTimeout(iceTimerRef.current)
      closeAllPeers()
      stopLocal()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { localStream, remoteStreams: remoteStreamsRef.current, join, leave, setMutedTrack }
}

// Тихий помощник для тостов ошибок голоса (без сырого кода); текст — через i18n.
export function voiceErrorText(err: unknown): string {
  if (err instanceof ApiError) return err.message
  return translate(getCurrentLang(), 'voice.connectFailed')
}
