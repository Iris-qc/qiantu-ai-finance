import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { authApi } from '../../api/endpoints'
import { isApiError } from '../../api/client'
import AuthShell from '../../components/AuthShell'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function Register() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [notice, setNotice] = useState('')
  const [devCode, setDevCode] = useState('')
  const [countdown, setCountdown] = useState(0)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (countdown <= 0) return
    const t = window.setTimeout(() => setCountdown((n) => n - 1), 1000)
    return () => window.clearTimeout(t)
  }, [countdown])

  async function sendCode() {
    setError('')
    setNotice('')
    if (!EMAIL_RE.test(email.trim())) {
      setFieldErrors((prev) => ({ ...prev, email: '请输入正确的邮箱' }))
      return
    }
    setBusy(true)
    try {
      const r = await authApi.sendCode(email.trim(), 'register')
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
    setFieldErrors({})
    const fe: Record<string, string> = {}
    if (!username.trim()) {
      fe.username = '请输入用户名'
    }
    if (password.length < 8 || password.length > 20) {
      fe.password = '密码需为 8-20 位'
    } else if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      fe.password = '密码需同时包含字母和数字'
    }
    if (password !== confirm) fe.confirm = '两次输入的密码不一致'
    if (!email.trim()) {
      fe.email = '请输入邮箱'
    } else if (!EMAIL_RE.test(email.trim())) {
      fe.email = '邮箱格式不正确'
    }
    if (!/^\d{6}$/.test(code)) fe.code = '请输入 6 位邮箱验证码'
    if (Object.keys(fe).length) {
      setFieldErrors(fe)
      setError('请修正表单中的错误')
      return
    }
    setBusy(true)
    setError('')
    try {
      await register(username.trim(), password, email.trim(), code)
      navigate('/onboarding', { replace: true })
    } catch (err) {
      setError(isApiError(err) ? err.message : '注册失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell
      icon="user-plus"
      title="创建账号"
      subtitle="注册后请先完成财务资料初始化"
      wide
    >
      <form onSubmit={onSubmit}>
        <label className="field">
          <span className="field-label">用户名<span className="required">*</span></span>
          <input className={`input ${fieldErrors.username ? 'invalid' : ''}`} value={username}
                 autoComplete="username"
                 onChange={(e) => setUsername(e.target.value)} placeholder="支持中文，唯一即可" />
          {fieldErrors.username && <span className="field-hint" style={{ color: 'var(--expense)' }}>{fieldErrors.username}</span>}
          <span className="field-hint">用户名唯一，注册后不可修改</span>
        </label>
        <label className="field">
          <span className="field-label">密码<span className="required">*</span></span>
          <input className={`input ${fieldErrors.password ? 'invalid' : ''}`} type="password"
                 value={password} autoComplete="new-password"
                 onChange={(e) => setPassword(e.target.value)} placeholder="8-20 位，需包含字母和数字" />
          {fieldErrors.password && <span className="field-hint" style={{ color: 'var(--expense)' }}>{fieldErrors.password}</span>}
        </label>
        <label className="field">
          <span className="field-label">确认密码<span className="required">*</span></span>
          <input className={`input ${fieldErrors.confirm ? 'invalid' : ''}`} type="password"
                 value={confirm} autoComplete="new-password"
                 onChange={(e) => setConfirm(e.target.value)} placeholder="再次输入密码" />
          {fieldErrors.confirm && <span className="field-hint" style={{ color: 'var(--expense)' }}>{fieldErrors.confirm}</span>}
        </label>
        <label className="field">
          <span className="field-label">邮箱<span className="required">*</span></span>
          <input className={`input ${fieldErrors.email ? 'invalid' : ''}`} value={email}
                 type="email" autoComplete="email"
                 onChange={(e) => setEmail(e.target.value)} placeholder="用于找回密码与验证码登录" />
          {fieldErrors.email && <span className="field-hint" style={{ color: 'var(--expense)' }}>{fieldErrors.email}</span>}
        </label>
        <label className="field">
          <span className="field-label">邮箱验证码<span className="required">*</span></span>
          <div className="flex gap8">
            <input className={`input ${fieldErrors.code ? 'invalid' : ''}`} value={code}
                   inputMode="numeric" maxLength={6}
                   onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                   placeholder="邮箱收到的 6 位验证码" />
            <button className="btn btn-outline" type="button" disabled={busy || countdown > 0}
                    onClick={() => void sendCode()}>
              {countdown > 0 ? `${countdown}s` : '获取验证码'}
            </button>
          </div>
          {fieldErrors.code && <span className="field-hint" style={{ color: 'var(--expense)' }}>{fieldErrors.code}</span>}
          {notice && <span className="field-hint">{notice}</span>}
          {devCode && (
            <span className="field-hint">
              验证码：<span className="strong" style={{ letterSpacing: 2 }}>{devCode}</span>（未配置邮件服务时直接显示）
            </span>
          )}
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
          {busy ? '注册中…' : '注册并登录'}
        </button>
      </form>
      <div className="auth-foot">
        已有账号？<Link to="/login">直接登录</Link>
      </div>
    </AuthShell>
  )
}
