import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { GlassToaster } from '@/ui'
import { useT } from '@/i18n'
import { LangSwitcher } from '@/i18n/LangSwitcher'
import { RequireAuth, RequireOwner } from './guards'
import { useInviteEntry, useMe, useWsLifecycle } from './session'
import { LoginPage } from '@/features/accounts/LoginPage'
import { RegisterPage } from '@/features/accounts/RegisterPage'
import { PendingPage } from '@/features/accounts/PendingPage'
import { ProfilePage } from '@/features/accounts/ProfilePage'
import { AdminApplicationsPage } from '@/features/accounts/AdminApplicationsPage'
import { ShellPage } from '@/features/servers/ShellPage'
import { JoinPage } from '@/features/invites/JoinPage'

function AuthedShell() {
  const t = useT()
  const me = useMe()
  useWsLifecycle(Boolean(me.data))
  if (me.isLoading) return <div className="p-6 text-sm" style={{ color: 'var(--lc-text-dim)' }}>{t('common.loading')}</div>
  return (
    <RequireAuth>
      <ShellPage />
    </RequireAuth>
  )
}

export default function App() {
  const t = useT()
  useInviteEntry()
  return (
    <BrowserRouter>
      <GlassToaster aria-label={t('common.notifications')} />
      <div style={{ position: 'fixed', top: 10, right: 10, zIndex: 60 }}>
        <LangSwitcher />
      </div>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/pending" element={<PendingPage />} />
        <Route path="/join" element={<JoinPage />} />
        <Route
          path="/profile"
          element={
            <RequireAuth>
              <ProfilePage />
            </RequireAuth>
          }
        />
        <Route
          path="/admin/applications"
          element={
            <RequireAuth>
              <RequireOwner>
                <AdminApplicationsPage />
              </RequireOwner>
            </RequireAuth>
          }
        />
        <Route path="*" element={<AuthedShell />} />
      </Routes>
    </BrowserRouter>
  )
}
