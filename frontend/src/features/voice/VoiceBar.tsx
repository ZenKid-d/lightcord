import { useEffect, useState } from 'react'
import { onWsFrame } from '@/api/ws'
import { GlassButton } from '@/ui'

// VoiceBar — скелет голосовой панели (S5): roster, mute/deafen, индикатор говорящего.
// Полная логика (usePeerMesh, ICE restart, grace) — этап S5; здесь — UI-контракт.

interface Participant {
  user_id: string
  muted: boolean
  deafened: boolean
  speaking: boolean
}

export function VoiceBar({ channelId }: { channelId: string | null }) {
  const [participants, setParticipants] = useState<Participant[]>([])
  const [muted, setMuted] = useState(false)
  const [deafened, setDeafened] = useState(false)

  useEffect(() => {
    const off = onWsFrame((frame) => {
      if (frame.type === 'voice.roster' && frame.channel_id === channelId) {
        setParticipants(frame.participants)
      }
      if (frame.type === 'voice.state' && frame.channel_id === channelId) {
        setParticipants((prev) =>
          prev.map((p) =>
            p.user_id === frame.user_id ? { ...p, muted: frame.muted, deafened: frame.deafened, speaking: frame.speaking } : p,
          ),
        )
      }
    })
    return off
  }, [channelId])

  if (!channelId) return null

  return (
    <div
      aria-label="Голосовой канал"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 12px',
        borderRadius: 14,
        background: 'var(--lc-panel)',
        border: '1px solid var(--lc-border)',
        flexWrap: 'wrap',
      }}
    >
      <span style={{ fontSize: 13, color: 'var(--lc-text-dim)' }}>
        В голосе: {participants.length}/6
        {participants.some((p) => p.speaking) ? ' · кто-то говорит' : ''}
      </span>
      <GlassButton size="sm" aria-pressed={muted} onClick={() => setMuted((v) => !v)}>
        {muted ? 'Включить микрофон' : 'Выключить микрофон'}
      </GlassButton>
      <GlassButton size="sm" aria-pressed={deafened} onClick={() => setDeafened((v) => !v)}>
        {deafened ? 'Включить звук' : 'Заглушить всё'}
      </GlassButton>
      <span style={{ fontSize: 12, color: 'var(--lc-text-dim)' }}>Голос подключается на этапе S5</span>
    </div>
  )
}
