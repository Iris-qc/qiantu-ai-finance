import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { authApi } from '../../api/endpoints'
import { isApiError } from '../../api/client'
import AuthShell from '../../components/AuthShell'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function Login() {
  const { login, loginByCode } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [mode, setMode] = useState<'password' | 'code'>('password')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState('')
  const [devCode, setDevCode] = useState('')
  const [countdown, setCountdown] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const from = (location.state as { from?: string } | null)?.from || '/'

  useEffect(() => {
    if (countdown <= 0) return
    const t = window.setTimeout(() => setCountdown((n) => n - 1), 1000)
    return () => window.clearTimeout(t)
  }, [countdown])

  async function sendCode() {
    setError('')
    setNotice('')
    if (!EMAIL_RE.test(email.trim())) {
      setError('请输入正确的注册邮箱')
      return
    }
    setBusy(true)
    try {
      const r = await authApi.sendCode(email.trim(), 'login')
      setNotice(r.message)
      setDevCode('')
      setCode('')
      if (r.dev_mode && r.dev_code) {
        setDevCode(r.dev_code)
        setCode(r.dev_code)
      }
      setCountdown(60)
    } catch (err) {
      setError(isApiError(err) ? err.message : '验证码发送失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (mode === 'password') {
      if (!username.trim() || !password) {
        setError('请输入用户名/邮箱和密码')
        return
      }
    } else if (!EMAIL_RE.test(email.trim()) || !/^\d{6}$/.test(code)) {
      setError('请输入注册邮箱和 6 位验证码')
      return
    }
    setBusy(true)
    try {
      if (mode === 'password') await login(username.trim(), password)
      else await loginByCode(email.trim(), code)
      navigate(from, { replace: true })
    } catch (err) {
      setError(isApiError(err) ? err.message : '登录失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  function switchMode(next: 'password' | 'code') {
    setMode(next)
    setError('')
    setNotice('')
    setDevCode('')
  }

  return (
    <AuthShell
      icon="wallet"
      title="欢迎回来"
      subtitle="登录后继续管理你的校园财务"
    >
      <div className="auth-tabs" role="tablist" aria-label="登录方式">
        <button type="button" role="tab" aria-selected={mode === 'password'}
                className={`auth-tab ${mode === 'password' ? 'active' : ''}`}
                onClick={() => switchMode('password')}>密码登录</button>
        <button type="button" role="tab" aria-selected={mode === 'code'}
                className={`auth-tab ${mode === 'code' ? 'active' : ''}`}
                onClick={() => switchMode('code')}>验证码登录</button>
      </div>
      <form onSubmit={onSubmit}>
        {mode === 'password' ? (
          <>
            <label className="field">
              <span className="field-label">用户名 / 邮箱</span>
              <input className="input" value={username} autoComplete="username"
                     onChange={(e) => setUsername(e.target.value)} placeholder="用户名或注册邮箱" />
            </label>
            <label className="field">
              <span className="field-label">密码</span>
              <input className="input" type="password" value={password} autoComplete="current-password"
                     onChange={(e) => setPassword(e.target.value)} placeholder="请输入密码" />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              <span className="field-label">注册邮箱<span className="required">*</span></span>
              <input className="input" type="email" value={email} autoComplete="email"
                     onChange={(e) => setEmail(e.target.value)} placeholder="请输入注册邮箱" />
            </label>
            <label className="field">
              <span className="field-label">6 位验证码<span className="required">*</span></span>
              <div className="flex gap8">
                <input className="input" value={code} inputMode="numeric" maxLength={6}
                       onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                       placeholder="邮箱收到的验证码" />
                <button className="btn btn-outline" type="button" disabled={busy || countdown > 0}
                        onClick={() => void sendCode()}>
                  {countdown > 0 ? `${countdown}s` : '获取验证码'}
                </button>
              </div>
            </label>
            {notice && <div className="notice-info">{notice}</div>}
            {devCode && (
              <div className="notice-info" style={{ marginTop: 8 }}>
                演示验证码：<span className="strong" style={{ fontSize: 18, letterSpacing: 2 }}>{devCode}</span>
                （已自动填入，配置真实 SMTP 后此提示不再出现）
              </div>
            )}
          </>
        )}
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
          {busy ? '登录中…' : '登录'}
        </button>
      </form>
      <div className="auth-foot">
        <Link to="/register">没有账号？立即注册</Link>
        <span className="muted"> · </span>
        <Link to="/forgot-password">忘记密码</Link>
      </div>
      {mode === 'password' && (
        <div className="notice-info mt16 small">
          演示账号：<span className="strong">demo</span> / <span className="strong">Demo123456</span>（已含约 60 天示例账单）
        </div>
      )}
    </AuthShell>
  )
}
