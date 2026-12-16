import type { ReactNode } from 'react'
import { useIsMobile } from './useBreakpoint'
import { MobileNav, type MobileTab } from './MobileNav'
import { useT } from '@/i18n'
import { GlassButton } from '@/ui'
import { useState } from 'react'
import { Drawer } from './Drawer'

// AppShell (§4.13 S6): desktop — рельса серверов | каналы | чат | участники;
// mobile <768px — нижняя навигация, каналы и участники в Drawer.
// Панели — plain div'ы, стекло только у контролов внутри (правила layout.md).

export interface AppShellProps {
  rail: ReactNode
  channels: ReactNode
  chat: ReactNode
  members: ReactNode
  voiceBar?: ReactNode
  mobileTab: MobileTab
  onMobileTab: (tab: MobileTab) => void
  profileLink?: ReactNode
}

const panel: React.CSSProperties = {
  background: 'var(--lc-panel)',
  border: '1px solid var(--lc-border)',
  borderRadius: 16,
  minHeight: 0,
}

export function AppShell({ rail, channels, chat, members, voiceBar, mobileTab, onMobileTab, profileLink }: AppShellProps) {
  const t = useT()
  const [membersOpen, setMembersOpen] = useState(false)
  const [channelsOpen, setChannelsOpen] = useState(false)
  const isMobile = useIsMobile()

  if (isMobile) {
    return (
      <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>{chat}</div>
        <div style={{ padding: '6px 10px 0' }}>
          <GlassButton size="sm" onClick={() => setMembersOpen(true)} aria-label={t('nav.members')} className="w-full">
            {t('nav.members')}
          </GlassButton>
        </div>
        <Drawer open={membersOpen} title={t('nav.members')} side="right" onClose={() => setMembersOpen(false)}>
          {members}
        </Drawer>
        {voiceBar}
        <MobileNav
          tab={mobileTab}
          onChange={(tab) => {
            // 'channels' - это чат: нажатие «Каналы» открывает список каналов,
            // вкладки серверов и профиля держат свои drawer'ы.
            onMobileTab(tab)
            if (tab === 'channels') setChannelsOpen(true)
          }}
        />
        <Drawer open={mobileTab === 'servers'} title={t('nav.servers')} onClose={() => onMobileTab('channels')}>
          {rail}
          {profileLink ? <div style={{ marginTop: 12 }}>{profileLink}</div> : null}
        </Drawer>
        {/* 'channels' - это чат без drawer'а: список каналов открывается кнопкой
            «Каналы» в нижней навигации, а не сам после входа. */}
        <Drawer open={channelsOpen} title={t('nav.channels')} onClose={() => setChannelsOpen(false)}>
          {channels}
        </Drawer>
        <Drawer open={mobileTab === 'profile'} title={t('nav.profile')} side="right" onClose={() => onMobileTab('channels')}>
          {members}
          {profileLink ? <div style={{ marginTop: 12 }}>{profileLink}</div> : null}
        </Drawer>
      </div>
    )
  }

  return (
    <div style={{ height: '100dvh', display: 'grid', gridTemplateRows: '1fr auto', padding: 10, gap: 10, boxSizing: 'border-box' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '72px 248px minmax(0,1fr) 240px', gap: 10, minHeight: 0, height: '100%' }}>
        <div data-testid="server-rail" style={{ ...panel, overflowY: 'auto' }}>{rail}</div>
        <div data-testid="channel-list" style={{ ...panel, overflowY: 'auto', padding: 10 }}>{channels}</div>
        <div data-testid="chat-area" style={{ ...panel, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>{chat}</div>
        <div data-testid="members-panel" style={{ ...panel, overflowY: 'auto', padding: 10 }}>{members}</div>
      </div>
      {voiceBar ? <div>{voiceBar}</div> : null}
    </div>
  )
}
