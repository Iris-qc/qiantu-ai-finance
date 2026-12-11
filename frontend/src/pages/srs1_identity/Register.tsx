import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { authApi } from '../../api/endpoints'
import { isApiError } from '../../api/client'
import AuthShell from '../../components/AuthShell'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// 与后端 PASSWORD_RE 保持一致：8-20 位，仅字母、数字及 _!@#$%^*()+.-
const PASSWORD_CHARS_RE = /^[A-Za-z0-9_!@#$%^*()+.-]{8,20}$/

type FieldName = 'username' | 'password' | 'confirm' | 'email' | 'code'
type Values = Record<FieldName, string>
type Errors = Partial<Record<FieldName, string>>
type Availability = { value: string; available: boolean }

const FIELDS: FieldName[] = ['username', 'password', 'confirm', 'email', 'code']
const EMPTY: Values = { username: '', password: '', confirm: '', email: '', code: '' }

function checkUsername(v: string): string {
  return v.trim() ? '' : '请输入用户名'
}

function checkPassword(v: string): string {
  if (!v) return '请设置密码'
  if (v.length < 8 || v.length > 20) return '密码需为 8-20 位'
  if (!PASSWORD_CHARS_RE.test(v)) return '仅支持字母、数字及 _!@#$%^*()+.-'
  if (!/[A-Za-z]/.test(v)) return '密码需包含字母'
  if (!/[0-9]/.test(v)) return '密码需包含数字'
  return ''
}

function checkConfirm(v: string, password: string): string {
  if (!v) return '请再次输入密码'
  if (v !== password) return '两次输入的密码不一致'
  return ''
}

function checkEmail(v: string): string {
  if (!v.trim()) return '请输入邮箱'
  if (!EMAIL_RE.test(v.trim())) return '邮箱格式不正确'
  return ''
}

function checkCode(v: string): string {
  return /^\d{6}$/.test(v) ? '' : '请输入 6 位邮箱验证码'
}

function fieldError(name: FieldName, v: Values): string {
  switch (name) {
    case 'username': return checkUsername(v.username)
    case 'password': return checkPassword(v.password)
    case 'confirm': return checkConfirm(v.confirm, v.password)
    case 'email': return checkEmail(v.email)
    default: return checkCode(v.code)
  }
}

function validate(v: Values): Errors {
  const e: Errors = {}
  for (const f of FIELDS) {
    const msg = fieldError(f, v)
    if (msg) e[f] = msg
  }
  return e
}

export default function Register() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [values, setValues] = useState<Values>(EMPTY)
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({})
  const [errors, setErrors] = useState<Errors>({})
  const [notice, setNotice] = useState('')
  const [devCode, setDevCode] = useState('')
  const [countdown, setCountdown] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [userAvail, setUserAvail] = useState<Availability | null>(null)
  const [emailAvail, setEmailAvail] = useState<Availability | null>(null)
  const inputs = useRef<Partial<Record<FieldName, HTMLInputElement | null>>>({})
  const userSeq = useRef(0)
  const mailSeq = useRef(0)

  useEffect(() => {
    if (countdown <= 0) return
    const t = window.setTimeout(() => setCountdown((n) => n - 1), 1000)
    return () => window.clearTimeout(t)
  }, [countdown])

  // 用户名查重：失焦后防抖 500ms 再问后端，避免每敲一个字就发请求
  useEffect(() => {
    const name = values.username.trim()
    if (!touched.username || !name || checkUsername(name)) return
    const id = ++userSeq.current
    const t = window.setTimeout(() => {
      authApi.checkAvailability({ username: name })
        .then((r) => {
          if (id !== userSeq.current || r.username_available === null) return
          setUserAvail({ value: name, available: r.username_available })
        })
        .catch(() => undefined)
    }, 500)
    return () => window.clearTimeout(t)
  }, [values.username, touched.username])

  // 邮箱查重：格式通过后同样防抖查询
  useEffect(() => {
    const mail = values.email.trim()
    if (!touched.email || !mail || checkEmail(mail)) return
    const id = ++mailSeq.current
    const t = window.setTimeout(() => {
      authApi.checkAvailability({ email: mail })
        .then((r) => {
          if (id !== mailSeq.current || r.email_available === null) return
          setEmailAvail({ value: mail, available: r.email_available })
        })
        .catch(() => undefined)
    }, 500)
    return () => window.clearTimeout(t)
  }, [values.email, touched.email])

  function setFieldError(name: FieldName, msg: string) {
    setErrors((prev) => {
      const next = { ...prev }
      if (msg) next[name] = msg
      else delete next[name]
      return next
    })
  }

  function update(name: FieldName, value: string) {
    const next: Values = { ...values, [name]: value }
    setValues(next)
    // 已经碰过的字段边输入边复校：改对了立刻消红；改密码时同步复校确认密码
    const fields: FieldName[] = name === 'password' ? ['password', 'confirm'] : [name]
    for (const f of fields) {
      if (touched[f]) setFieldError(f, fieldError(f, next))
    }
  }

  function blur(name: FieldName) {
    setTouched((prev) => (prev[name] ? prev : { ...prev, [name]: true }))
    setFieldError(name, fieldError(name, values))
  }

  async function sendCode() {
    setError('')
    setNotice('')
    setTouched((prev) => ({ ...prev, email: true }))
    const msg = checkEmail(values.email)
    setFieldError('email', msg)
    if (msg) {
      inputs.current.email?.focus()
      return
    }
    setBusy(true)
    try {
      const r = await authApi.sendCode(values.email.trim(), 'register')
      setNotice(r.message)
      setDevCode('')
      if (r.dev_mode && r.dev_code) {
        setDevCode(r.dev_code)
        update('code', r.dev_code)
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
    const all = validate(values)
    setErrors(all)
    setTouched({ username: true, password: true, confirm: true, email: true, code: true })
    const firstInvalid = FIELDS.find((f) => all[f])
    if (firstInvalid) {
      setError('')
      inputs.current[firstInvalid]?.focus()
      return
    }
    setBusy(true)
    setError('')
    try {
      await register(values.username.trim(), values.password, values.email.trim(), values.code)
      navigate('/onboarding', { replace: true })
    } catch (err) {
      const code = isApiError(err) ? err.code : ''
      if (code === 'USERNAME_TAKEN') {
        setFieldError('username', '该用户名已被注册')
        inputs.current.username?.focus()
      } else if (code === 'EMAIL_TAKEN') {
        setFieldError('email', '该邮箱已被其他账号绑定')
        inputs.current.email?.focus()
      } else if (code === 'INVALID_CODE') {
        setFieldError('code', '验证码无效或已过期，请重新获取')
      } else {
        setError(isApiError(err) ? err.message : '注册失败，请稍后重试')
      }
    } finally {
      setBusy(false)
    }
  }

  const rule = (ok: boolean, text: string) => (
    <span key={text} className={`pw-rule ${ok ? 'ok' : ''}`}>
      <span className="pw-dot" />{text}
    </span>
  )
  const nameReady = !!values.username.trim() && !checkUsername(values.username)
  const mailReady = EMAIL_RE.test(values.email.trim())
  const userStatus = userAvail && nameReady && userAvail.value === values.username.trim()
    ? userAvail : null
  const emailStatus = emailAvail && mailReady && emailAvail.value === values.email.trim()
    ? emailAvail : null

  return (
    <AuthShell
      icon="user-plus"
      title="创建账号"
      subtitle="注册后请先完成财务资料初始化"
      wide
    >
      <form onSubmit={onSubmit} noValidate>
        <label className="field">
          <span className="field-label">用户名<span className="required">*</span></span>
          <input ref={(el) => { inputs.current.username = el }}
                 className={`input ${errors.username ? 'invalid' : ''}`}
                 value={values.username} autoComplete="username"
                 onChange={(e) => update('username', e.target.value)}
                 onBlur={() => blur('username')}
                 placeholder="支持中文，唯一即可" />
          {errors.username
            ? <span className="field-hint err">{errors.username}</span>
            : userStatus && (
              <span className={`field-hint ${userStatus.available ? 'ok' : 'err'}`}>
                {userStatus.available ? '这个用户名可以用' : '该用户名已被注册'}
              </span>
            )}
        </label>
        <label className="field">
          <span className="field-label">密码<span className="required">*</span></span>
          <input ref={(el) => { inputs.current.password = el }}
                 className={`input ${errors.password ? 'invalid' : ''}`} type="password"
                 value={values.password} autoComplete="new-password"
                 onChange={(e) => update('password', e.target.value)}
                 onBlur={() => blur('password')}
                 placeholder="8-20 位，需包含字母和数字" />
          {errors.password && <span className="field-hint err">{errors.password}</span>}
          {values.password && (
            <span className="pw-rules">
              {rule(values.password.length >= 8 && values.password.length <= 20, '8-20 位')}
              {rule(/[A-Za-z]/.test(values.password), '含字母')}
              {rule(/[0-9]/.test(values.password), '含数字')}
            </span>
          )}
        </label>
        <label className="field">
          <span className="field-label">确认密码<span className="required">*</span></span>
          <input ref={(el) => { inputs.current.confirm = el }}
                 className={`input ${errors.confirm ? 'invalid' : ''}`} type="password"
                 value={values.confirm} autoComplete="new-password"
                 onChange={(e) => update('confirm', e.target.value)}
                 onBlur={() => blur('confirm')}
                 placeholder="再次输入密码" />
          {errors.confirm && <span className="field-hint err">{errors.confirm}</span>}
          {!errors.confirm && values.confirm && values.confirm === values.password &&
            <span className="field-hint ok">两次输入一致</span>}
        </label>
        <label className="field">
          <span className="field-label">邮箱<span className="required">*</span></span>
          <input ref={(el) => { inputs.current.email = el }}
                 className={`input ${errors.email ? 'invalid' : ''}`} value={values.email}
                 type="email" autoComplete="email"
                 onChange={(e) => update('email', e.target.value)}
                 onBlur={() => blur('email')}
                 placeholder="用于找回密码与验证码登录" />
          {errors.email
            ? <span className="field-hint err">{errors.email}</span>
            : emailStatus && (
              <span className={`field-hint ${emailStatus.available ? 'ok' : 'err'}`}>
                {emailStatus.available ? '这个邮箱可以注册' : '该邮箱已被其他账号绑定'}
              </span>
            )}
        </label>
        <label className="field">
          <span className="field-label">邮箱验证码<span className="required">*</span></span>
          <div className="flex gap8">
            <input ref={(el) => { inputs.current.code = el }}
                   className={`input ${errors.code ? 'invalid' : ''}`} value={values.code}
                   inputMode="numeric" maxLength={6}
                   onChange={(e) => update('code', e.target.value.replace(/\D/g, ''))}
                   onBlur={() => blur('code')}
                   placeholder="邮箱收到的 6 位验证码" />
            <button className="btn btn-outline" type="button" disabled={busy || countdown > 0}
                    onClick={() => void sendCode()}>
              {countdown > 0 ? `${countdown}s` : '获取验证码'}
            </button>
          </div>
          {errors.code && <span className="field-hint err">{errors.code}</span>}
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
