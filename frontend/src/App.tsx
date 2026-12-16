import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthContext'
import { ProfileProvider, useProfile } from './auth/ProfileContext'
import { ToastProvider } from './components/Toast'
import UpdatePrompt from './components/UpdatePrompt'
import PwaUpdatePrompt from './components/PwaUpdatePrompt'
import { ErrorBox, Loading } from './components/ui'
import Layout from './components/Layout'
import Login from './pages/srs1_identity/Login'
import Register from './pages/srs1_identity/Register'
import ForgotPassword from './pages/srs1_identity/ForgotPassword'
import Onboarding from './pages/srs1_identity/Onboarding'
import Dashboard from './pages/srs4_assets/Dashboard'
import Accounts from './pages/srs4_assets/Accounts'
import Bills from './pages/srs2_3_bookkeeping/Bills'
import Budgets from './pages/srs5_budget/Budgets'
import Analytics from './pages/srs6_reports/Analytics'
import Goals from './pages/srs8_goals/Goals'
import Notifications from './pages/srs9_notifications/Notifications'
import Reports from './pages/srs6_reports/Reports'
import AiAssistant from './pages/srs2_3_bookkeeping/AiAssistant'
import Settings from './pages/srs1_identity/Settings'

/** 需要登录：启动恢复中显示加载；未登录跳转登录页 */
function AuthGate() {
  const { booting, token } = useAuth()
  if (booting) return <Loading text="正在恢复登录状态…" />
  if (!token) return <Navigate to="/login" replace />
  return <Outlet />
}

/** 需要完成财务资料初始化 */
function RequireProfile() {
  const { profile, loading, error, refresh } = useProfile()
  if (loading) return <Loading text="正在加载财务档案…" />
  if (error) return <ErrorBox text={error} onRetry={() => void refresh()} />
  // 刚登录的瞬间 token 已写入、档案请求尚未发起，此时 loading 仍是 false 且 profile 为 null。
  // 若不拦住，子路由会拿到 null 的 profile 直接解引用而白屏。
  if (!profile) return <Loading text="正在加载财务档案…" />
  if (!profile.initialized) return <Navigate to="/onboarding" replace />
  return <Outlet />
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <ProfileProvider>
          <BrowserRouter>
            <UpdatePrompt />
            <PwaUpdatePrompt />
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route element={<AuthGate />}>
                <Route path="/onboarding" element={<Onboarding />} />
                <Route element={<RequireProfile />}>
                  <Route element={<Layout />}>
                    <Route path="/" element={<Dashboard />} />
                    <Route path="/accounts" element={<Accounts />} />
                    <Route path="/bills" element={<Bills />} />
                    <Route path="/budgets" element={<Budgets />} />
                    <Route path="/analytics" element={<Analytics />} />
                    <Route path="/goals" element={<Goals />} />
                    <Route path="/notifications" element={<Notifications />} />
                    <Route path="/reports" element={<Reports />} />
                    <Route path="/ai" element={<AiAssistant />} />
                    <Route path="/settings" element={<Settings />} />
                  </Route>
                </Route>
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </ProfileProvider>
      </ToastProvider>
    </AuthProvider>
  )
}
