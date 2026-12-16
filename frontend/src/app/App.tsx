import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { GlassToaster } from '@/ui'
import { useT } from '@/i18n'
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
  // Сессия грузится один раз на всё приложение: и шелл, и защищённые
  // маршруты (/profile, /admin/applications) читают один кэш ['me'].
  useMe()
  return (
    <BrowserRouter>
      <GlassToaster aria-label={t('common.notifications')} />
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
