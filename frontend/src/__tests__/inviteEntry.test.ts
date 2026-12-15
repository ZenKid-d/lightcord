import { describe, expect, it } from 'vitest'
import { parseInviteFragment } from '@/app/inviteEntry'

describe('invite fragment', () => {
  it('разбирает #/invite/<token>', () => {
    expect(parseInviteFragment('#/invite/abc123XYZ_-')).toBe('abc123XYZ_-')
    expect(parseInviteFragment('#/invite/abc/')).toBe('abc')
  })

  it('чужие hash → null', () => {
    expect(parseInviteFragment('#/join')).toBeNull()
    expect(parseInviteFragment('')).toBeNull()
    expect(parseInviteFragment('#/invite/')).toBeNull()
    expect(parseInviteFragment('#section')).toBeNull()
  })

  it('декодирует URI-токен', () => {
    expect(parseInviteFragment('#/invite/a%20b')).toBe('a b')
  })
})
