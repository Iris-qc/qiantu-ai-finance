import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { profileApi } from '../api/endpoints'
import type { ProfileOut } from '../api/types'
import { useAuth } from './AuthContext'

interface ProfileState {
  profile: ProfileOut | null
  loading: boolean
  error: string | null
  /** silent=true 时后台刷新，不显示整页 Loading，避免数据更新时闪屏 */
  refresh: (silent?: boolean) => Promise<void>
}

const ProfileContext = createContext<ProfileState | null>(null)

export function ProfileProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth()
  const [profile, setProfile] = useState<ProfileOut | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (silent = false) => {
    if (!token) return
    // 静默刷新时保留旧数据，不切换 loading，避免资产更新时整页闪屏
    if (!silent) setLoading(true)
    setError(null)
    try {
      setProfile(await profileApi.get())
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载档案失败')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [token])

  useEffect(() => {
    if (token) void refresh()
    else {
      setProfile(null)
      setLoading(false)
    }
  }, [token, refresh])

  // 账单增删改/AI入账/资产校准后由 API 层广播，静默重算资产与建议支出
  useEffect(() => {
    const onChange = () => { if (token) void refresh(true) }
    window.addEventListener('csaifm:data-changed', onChange)
    return () => window.removeEventListener('csaifm:data-changed', onChange)
  }, [token, refresh])

  return (
    <ProfileContext.Provider value={{ profile, loading, error, refresh }}>
      {children}
    </ProfileContext.Provider>
  )
}

export function useProfile(): ProfileState {
  const ctx = useContext(ProfileContext)
  if (!ctx) throw new Error('useProfile 必须在 ProfileProvider 内使用')
  return ctx
}
