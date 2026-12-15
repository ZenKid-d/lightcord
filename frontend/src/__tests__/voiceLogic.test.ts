import { describe, expect, it } from 'vitest'
import {
  computeRms,
  iceTtlSeconds,
  isPolitePeer,
  isRtcSignalData,
  isSpeakingLevel,
  normalizeIceConfig,
  normalizeRosterParticipants,
  rmsToDb,
  rosterDiff,
  shouldInitiateOffer,
  SPEAKING_RMS_THRESHOLD,
} from '@/features/voice/voiceLogic'

describe('voiceLogic: perfect negotiation', () => {
  it('вежливый пир — меньший user_id', () => {
    expect(isPolitePeer('a-user', 'b-user')).toBe(true)
    expect(isPolitePeer('b-user', 'a-user')).toBe(false)
    expect(isPolitePeer('same', 'same')).toBe(false)
  })

  it('offer создаёт меньший user_id', () => {
    expect(shouldInitiateOffer('a-user', 'b-user')).toBe(true)
    expect(shouldInitiateOffer('b-user', 'a-user')).toBe(false)
  })
})

describe('voiceLogic: rosterDiff', () => {
  it('закрывает ушедших, открывает новых', () => {
    const d = rosterDiff(['a', 'b', 'c'], ['b', 'c', 'd'])
    expect(d.toClose).toEqual(['a'])
    expect(d.toOpen).toEqual(['d'])
  })

  it('пустой roster закрывает всех', () => {
    expect(rosterDiff(['a', 'b'], []).toClose).toEqual(['a', 'b'])
    expect(rosterDiff([], ['x']).toOpen).toEqual(['x'])
  })
})

describe('voiceLogic: signal data', () => {
  it('пропускает только offer/answer/candidate', () => {
    expect(isRtcSignalData({ kind: 'offer', sdp: {} })).toBe(true)
    expect(isRtcSignalData({ kind: 'answer' })).toBe(true)
    expect(isRtcSignalData({ kind: 'candidate', candidate: {} })).toBe(true)
    expect(isRtcSignalData({ kind: 'bogus' })).toBe(false)
    expect(isRtcSignalData(null)).toBe(false)
    expect(isRtcSignalData('offer')).toBe(false)
  })
})

describe('voiceLogic: ice config', () => {
  it('нормализует массив и объект с ttl', () => {
    expect(normalizeIceConfig([{ urls: 'stun:x' }]).iceServers).toHaveLength(1)
    const cfg = normalizeIceConfig({ iceServers: [{ urls: 'turn:y' }], ttl_seconds: 120 })
    expect(cfg.ttlSeconds).toBe(120)
    expect(iceTtlSeconds(cfg)).toBe(120)
  })

  it('дефолт TTL 3600 при отсутствии поля', () => {
    expect(iceTtlSeconds(normalizeIceConfig({ iceServers: [] }))).toBe(3600)
    expect(iceTtlSeconds(null)).toBe(3600)
  })
})

describe('voiceLogic: speaking level', () => {
  it('порог -50 дБ ≈ 0.00316 RMS', () => {
    expect(SPEAKING_RMS_THRESHOLD).toBeCloseTo(0.00316, 5)
    expect(rmsToDb(0.01)).toBeCloseTo(-40, 1)
    expect(isSpeakingLevel(0.01)).toBe(true)
    expect(isSpeakingLevel(0.001)).toBe(false)
    expect(isSpeakingLevel(0)).toBe(false)
  })

  it('computeRms на тишине и синусе', () => {
    expect(computeRms(new Float32Array(64))).toBe(0)
    const sine = new Float32Array(64).fill(0.5)
    expect(computeRms(sine)).toBeCloseTo(0.5, 6)
    expect(computeRms(new Float32Array(0))).toBe(0)
  })
})

describe('voiceLogic: normalizeRosterParticipants', () => {
  it('принимает user_ids и полные объекты', () => {
    expect(normalizeRosterParticipants(['a', 'b']).map((p) => p.user_id)).toEqual(['a', 'b'])
    const full = normalizeRosterParticipants([{ user_id: 'a', muted: true, deafened: false, speaking: true }])
    expect(full[0]).toEqual({ user_id: 'a', muted: true, deafened: false, speaking: true })
    expect(normalizeRosterParticipants(undefined)).toEqual([])
  })
})
