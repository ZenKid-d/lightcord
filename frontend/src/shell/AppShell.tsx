import type { ReactNode } from 'react'
import { useIsMobile } from './useBreakpoint'
import { MobileNav, type MobileTab } from './MobileNav'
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
  const isMobile = useIsMobile()

  if (isMobile) {
    return (
      <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>{chat}</div>
        {voiceBar}
        <MobileNav tab={mobileTab} onChange={onMobileTab} />
        <Drawer open={mobileTab === 'servers'} title="Серверы" onClose={() => onMobileTab('channels')}>
          {rail}
          {profileLink ? <div style={{ marginTop: 12 }}>{profileLink}</div> : null}
        </Drawer>
        <Drawer open={mobileTab === 'channels'} title="Каналы" onClose={() => onMobileTab('servers')}>
          {channels}
        </Drawer>
        <Drawer open={mobileTab === 'profile'} title="Профиль" side="right" onClose={() => onMobileTab('channels')}>
          {members}
          {profileLink ? <div style={{ marginTop: 12 }}>{profileLink}</div> : null}
        </Drawer>
      </div>
    )
  }

  return (
    <div style={{ height: '100dvh', display: 'grid', gridTemplateRows: '1fr auto', padding: 10, gap: 10, boxSizing: 'border-box' }}>
      <div style={{ display: 'grid', gridTemplateColumns: '72px 248px minmax(0,1fr) 240px', gap: 10, minHeight: 0, height: '100%' }}>
        <div style={{ ...panel, overflowY: 'auto' }}>{rail}</div>
        <div style={{ ...panel, overflowY: 'auto', padding: 10 }}>{channels}</div>
        <div style={{ ...panel, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>{chat}</div>
        <div style={{ ...panel, overflowY: 'auto', padding: 10 }}>{members}</div>
      </div>
      {voiceBar ? <div>{voiceBar}</div> : null}
    </div>
  )
}
