import { useEffect, useRef } from 'react'
import { computeRms, isSpeakingLevel } from './voiceLogic'
import { useVoiceStore } from '@/state/voiceStore'

// useSpeaking: AnalyserNode на локальном и удалённых стримах.
// Локальный уровень ≥ порога (-50 дБ) → voice.speaking (не чаще 4 раз/с) + speaking в сторе.
// Удалённые уровни только обновляют стор (серверу их шлёт владелец стрима).
export function useSpeaking(opts: {
  localStream: MediaStream | null
  remoteStreams: Map<string, MediaStream>
  meId: string | null
  onLocalSpeaking: (speaking: boolean) => void
  muted: boolean
}): void {
  const { localStream, remoteStreams, meId, onLocalSpeaking, muted } = opts
  const ctxRef = useRef<AudioContext | null>(null)
  const onLocalRef = useRef(onLocalSpeaking)
  onLocalRef.current = onLocalSpeaking
  const lastSentRef = useRef(0)
  const lastLocalRef = useRef(false)
  const mutedRef = useRef(muted)
  mutedRef.current = muted

  useEffect(() => {
    if (!localStream && remoteStreams.size === 0) return
    let ctx = ctxRef.current
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AC) return
      ctx = new AC()
      ctxRef.current = ctx
    }
    // iOS: AudioContext стартует только после жеста пользователя (кнопка «Присоединиться»).
    void ctx.resume().catch(() => undefined)

    const analysers = new Map<string, AnalyserNode>()
    const dead = new Set<string>()
    const ensure = (key: string, stream: MediaStream) => {
      let an = analysers.get(key)
      if (an) return an
      const src = ctx.createMediaStreamSource(stream)
      an = ctx.createAnalyser()
      an.fftSize = 512
      src.connect(an)
      analysers.set(key, an)
      return an
    }
    if (localStream && meId) ensure(meId, localStream)
    for (const [uid, stream] of remoteStreams) ensure(uid, stream)

    const buf = new Float32Array(512)
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      for (const [uid, an] of analysers) {
        if (dead.has(uid)) continue
        an.getFloatTimeDomainData(buf as Float32Array<ArrayBuffer>)
        const rms = computeRms(buf)
        const speaking = !mutedRef.current && isSpeakingLevel(rms)
        useVoiceStore.getState().setSpeaking(uid, speaking)
        if (uid === meId && speaking !== lastLocalRef.current) {
          lastLocalRef.current = speaking
          const now = Date.now()
          if (now - lastSentRef.current >= 250 || !speaking) {
            lastSentRef.current = now
            onLocalRef.current(speaking)
          }
        }
      }
    }
    tick()
    return () => {
      cancelAnimationFrame(raf)
      for (const an of analysers.values()) {
        try { an.disconnect() } catch { /* noop */ }
      }
    }
  }, [localStream, remoteStreams, meId])
}
