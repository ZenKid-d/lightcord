// Чистые хелперы голосового S5 (без DOM/RTC — тестируются в vitest).
// Контракт кадров заморожен в @/api/types (WsClientFrame/WsServerFrame, план §4.9).

export interface VoiceParticipant {
  user_id: string
  muted: boolean
  deafened: boolean
  speaking: boolean
}

/** Perfect negotiation: «вежливый» пир — с меньшим user_id (лексикографически).
 *  Вежливый уступает при глифте: откатывает свой offer при получении чужого. */
export function isPolitePeer(meId: string, peerId: string): boolean {
  return meId < peerId
}

/** Инициатор offer — всегда пир с меньшим user_id (старший создаёт offer новичку и наоборот зеркально). */
export function shouldInitiateOffer(meId: string, peerId: string): boolean {
  return meId < peerId
}

/** Разница roster'ов: кого закрыть (был, исчез), кого добавить (новый). */
export function rosterDiff(
  prevIds: readonly string[],
  nextIds: readonly string[],
): { toClose: string[]; toOpen: string[] } {
  const next = new Set(nextIds)
  const prev = new Set(prevIds)
  return {
    toClose: prevIds.filter((id) => !next.has(id)),
    toOpen: nextIds.filter((id) => !prev.has(id)),
  }
}

/** Сокетные данные сигналинга (voice.signal.data) — только offer/answer/candidate. */
export function isRtcSignalData(data: unknown): data is { kind: 'offer' | 'answer' | 'candidate'; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit } {
  if (!data || typeof data !== 'object') return false
  const d = data as Record<string, unknown>
  return d.kind === 'offer' || d.kind === 'answer' || d.kind === 'candidate'
}

export type IceServerLike = { urls: string | string[]; username?: string; credential?: string }

export interface IceConfigResponse {
  iceServers: IceServerLike[]
  ttlSeconds?: number
  expiresIn?: number
}

/** TTL конфига: явное поле бэкенда или дефолт 3600 с (план §4.9). */
export function iceTtlSeconds(cfg: IceConfigResponse | null | undefined): number {
  if (!cfg) return 3600
  const v = cfg.ttlSeconds ?? cfg.expiresIn
  return typeof v === 'number' && v > 0 ? v : 3600
}

/** Нормализация ответа GET /api/voice/ice-config: массив серверов или объект. */
export function normalizeIceConfig(raw: unknown): IceConfigResponse {
  if (Array.isArray(raw)) return { iceServers: raw as IceServerLike[] }
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    const servers = (o.iceServers ?? o.ice_servers) as IceServerLike[] | undefined
    if (Array.isArray(servers)) {
      return {
        iceServers: servers,
        ttlSeconds: typeof o.ttlSeconds === 'number' ? o.ttlSeconds : typeof o.ttl_seconds === 'number' ? o.ttl_seconds : undefined,
        expiresIn: typeof o.expiresIn === 'number' ? o.expiresIn : typeof o.expires_in === 'number' ? o.expires_in : undefined,
      }
    }
  }
  return { iceServers: [] }
}

/** Порог говорящего: RMS (0..1) → дБ; -50 дБ ≈ RMS 0.00316. */
export const SPEAKING_RMS_THRESHOLD = 10 ** (-50 / 20)

export function rmsToDb(rms: number): number {
  if (rms <= 0) return -Infinity
  return 20 * Math.log10(rms)
}

export function isSpeakingLevel(rms: number): boolean {
  return rms >= SPEAKING_RMS_THRESHOLD
}

/** Нормализация participants из voice.roster: backend может слать user_ids или полные объекты. */
export function normalizeRosterParticipants(raw: unknown): VoiceParticipant[] {
  if (!Array.isArray(raw)) return []
  const out: VoiceParticipant[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      out.push({ user_id: item, muted: false, deafened: false, speaking: false })
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>
      const uid = (o.user_id ?? o.userId ?? o.id) as unknown
      if (typeof uid === 'string') {
        out.push({
          user_id: uid,
          muted: o.muted === true,
          deafened: o.deafened === true,
          speaking: o.speaking === true,
        })
      }
    }
  }
  return out
}

/** Средний квадрат (RMS) по временному домену анализатора. */
export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] ?? 0
    sum += v * v
  }
  return Math.sqrt(sum / samples.length)
}
