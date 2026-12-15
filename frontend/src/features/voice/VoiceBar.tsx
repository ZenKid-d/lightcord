import { useEffect, useMemo, useRef } from 'react'
import { GlassBadge, GlassButton, GlassCard, Switch } from '@/ui'
import { useT } from '@/i18n'
import { useSessionStore } from '@/state/sessionStore'
import { useVoiceStore } from '@/state/voiceStore'
import { useVoiceRoom, type VoiceRoomHandle } from './useVoiceRoom'

// VoiceBar (S5): плитки участников, говорящий ободок, mute/deafen, баннер TURN.
// На мобильном панель — в обычном потоке над MobileNav (AppShell рендерит voiceBar под чатом).

function initials(name: string): string {
  return name.slice(0, 2).toUpperCase()
}

/** Внутренняя панель на готовом сеансе (один useVoiceRoom на ShellPage). */
export function VoiceBarInner({ channelId, channelName, room }: { channelId: string | null; channelName?: string; room: VoiceRoomHandle }) {
  const t = useT()
  const me = useSessionStore((s) => s.me)
  const meId = me?.id ?? null
  const rosters = useVoiceStore((s) => s.rosters)
  const speakingSet = useVoiceStore((s) => s.speaking)
  const deafened = room.deafened
  const audioRefs = useRef(new Map<string, HTMLAudioElement>())

  const participants = (channelId ? rosters[channelId] : undefined) ?? []
  const inThis = room.myChannelId === channelId && channelId !== null

  // Удалённые стримы → скрытые <audio>. Deafen глушит все.
  useEffect(() => {
    for (const [uid, stream] of room.remoteStreams) {
      const el = audioRefs.current.get(uid)
      if (el && el.srcObject !== stream) el.srcObject = stream
    }
  })

  const tiles = useMemo(() => participants, [participants])

  if (!channelId) return null

  const failed = room.status === 'failed'
  const joining = room.status === 'joining'

  return (
    <div
      aria-label={t('voice.channelLabel')}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px 12px',
        borderRadius: 16,
        background: 'var(--lc-panel)',
        border: '1px solid var(--lc-border)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 13 }}>
          {channelName ? `♪ ${channelName}` : t('voice.defaultName')}
        </strong>
        <GlassBadge>{`${participants.length}/6`}</GlassBadge>
        {!inThis ? (
          <GlassButton size="sm" onClick={() => void room.join(channelId)} disabled={joining}>
            {joining ? t('voice.connecting') : t('voice.join')}
          </GlassButton>
        ) : (
          <>
            <GlassButton size="sm" onClick={room.leave} aria-label={t('voice.leaveLabel')}>
              {t('voice.leave')}
            </GlassButton>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <Switch
                checked={!room.muted}
                onChange={(on) => room.setMuted(!on)}
                label={t('voice.microphone')}
                aria-label={room.muted ? t('voice.micOn') : t('voice.micOff')}
              />
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <Switch
                checked={!deafened}
                onChange={(on) => room.setDeafened(!on)}
                label={t('voice.sound')}
                aria-label={deafened ? t('voice.soundOn') : t('voice.soundOffAll')}
              />
            </span>
          </>
        )}
      </div>

      {failed ? (
        <div style={{ fontSize: 13, color: 'var(--lc-danger)' }} role="alert">
          {t('voice.turnFailed')}
          {!inThis ? (
            <GlassButton size="sm" onClick={() => void room.join(channelId)} style={{ marginLeft: 8 }}>
              {t('voice.retry')}
            </GlassButton>
          ) : null}
        </div>
      ) : null}

      {tiles.length > 0 ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {tiles.map((p) => {
            const isMe = p.user_id === meId
            const speaking = speakingSet.has(p.user_id) || p.speaking
            return (
              <GlassCard
                key={p.user_id}
                className="w-36 p-3"
                style={
                  speaking
                    ? { boxShadow: '0 0 0 2px var(--lc-accent), 0 16.5px 36px rgba(0,0,0,0.08)' }
                    : undefined
                }
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    aria-hidden
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 999,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: speaking ? 'var(--lc-accent)' : 'var(--lc-panel-strong)',
                      color: '#fff',
                      fontSize: 12,
                      fontWeight: 700,
                      flexShrink: 0,
                    }}
                  >
                    {initials(isMe ? (me?.nickname ?? '?') : p.user_id.slice(0, 2))}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {isMe ? `${me?.nickname ?? t('voice.you')} ${t('voice.youMark')}` : p.user_id.slice(0, 8)}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--lc-text-dim)' }}>
                      {p.deafened ? t('voice.deafened') : p.muted ? t('voice.muted') : speaking ? t('voice.speaking') : t('voice.inChannel')}
                    </div>
                  </div>
                </div>
              </GlassCard>
            )
          })}
        </div>
      ) : null}

      {/* Скрытые аудио-элементы удалённых стримов */}
      {[...room.remoteStreams.entries()].map(([uid]) => (
        <audio
          key={uid}
          ref={(el) => {
            if (el) audioRefs.current.set(uid, el)
            else audioRefs.current.delete(uid)
          }}
          autoPlay
          playsInline
          muted={deafened || (rosters[channelId]?.find((p) => p.user_id === uid)?.deafened ?? false)}
          style={{ display: 'none' }}
        />
      ))}
    </div>
  )
}

/** Совместимый враппер: свой сеанс для переданного канала (прежний контракт ShellPage). */
export function VoiceBar({ channelId, channelName }: { channelId: string | null; channelName?: string }) {
  const room = useVoiceRoom()
  return <VoiceBarInner channelId={channelId} channelName={channelName} room={room} />
}
