import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ChangeEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { useProfile } from '../../auth/ProfileContext'
import { authApi, categoryApi, profileApi } from '../../api/endpoints'
import type { CategoryOut } from '../../api/types'
import { isApiError } from '../../api/client'
import { useToast } from '../../components/Toast'
import { Icon } from '../../components/Icon'
import type { IconName } from '../../components/Icon'
import { Card, ConfirmDialog, ErrorBox, Field, Loading, Modal, Money } from '../../components/ui'
import { sanitizeYuanInput, yuanToCents } from '../../utils/money'
import { applyPalette, applyTheme, getStoredPalette, getStoredTheme, THEME_PALETTES } from '../../utils/theme'
import type { ThemeMode, ThemePalette } from '../../utils/theme'
import { fileToDataUrl, pickGalleryImage } from '../../utils/avatar'
import AvatarCrop from '../../components/AvatarCrop'
import { getCurrentVersion, isNativeApp } from '../../utils/appUpdate'

type SettingsSection = 'root' | 'account' | 'appearance' | 'allowance' | 'calibration' | 'categories' | 'about'

export default function Settings() {
  const { user, logout, refreshMe } = useAuth()
  const { profile, loading, error, refresh } = useProfile()
  const { toast } = useToast()
  const navigate = useNavigate()
  const avatarInput = useRef<HTMLInputElement>(null)

  const [section, setSection] = useState<SettingsSection>('root')
  const [categories, setCategories] = useState<CategoryOut[]>([])
  const [catBusy, setCatBusy] = useState(false)
  const [catManage, setCatManage] = useState(false)

  const [allowance, setAllowance] = useState('')
  const [allowanceDay, setAllowanceDay] = useState('1')
  const [allowanceBusy, setAllowanceBusy] = useState(false)

  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false)
  const [avatarViewOpen, setAvatarViewOpen] = useState(false)
  /** 待裁剪的原图；非 null 时显示应用内裁剪界面 */
  const [cropSrc, setCropSrc] = useState<string | null>(null)

  // 邮箱更换：必须凭发往新邮箱的验证码
  const [emailModal, setEmailModal] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [emailCode, setEmailCode] = useState('')
  const [emailNotice, setEmailNotice] = useState('')
  const [emailDevCode, setEmailDevCode] = useState('')
  const [emailCountdown, setEmailCountdown] = useState(0)
  const [emailBusy, setEmailBusy] = useState(false)

  const [calibOpen, setCalibOpen] = useState(false)
  const [calibValue, setCalibValue] = useState('')
  const [calibBusy, setCalibBusy] = useState(false)
  const [calibErr, setCalibErr] = useState('')

  // 分类弹窗
  const [catModal, setCatModal] = useState<null | { mode: 'create' | 'rename'; cat?: CategoryOut }>(null)
  const [catName, setCatName] = useState('')
  const [catKind, setCatKind] = useState<'income' | 'expense'>('expense')
  const [catErr, setCatErr] = useState('')
  const [deletingCat, setDeletingCat] = useState<CategoryOut | null>(null)

  const [theme, setTheme] = useState<ThemeMode>(getStoredTheme)
  const [palette, setPalette] = useState<ThemePalette>(getStoredPalette)
  const [appVersion, setAppVersion] = useState('')

  useEffect(() => {
    if (!isNativeApp()) return
    getCurrentVersion()
      .then((v) => setAppVersion(v.name || ''))
      .catch(() => setAppVersion(''))
  }, [])

  function chooseTheme(mode: ThemeMode) {
    applyTheme(mode)
    setTheme(mode)
  }

  function choosePalette(next: ThemePalette) {
    applyPalette(next)
    setPalette(next)
  }

  const loadCats = useCallback(() => {
    categoryApi.list().then(setCategories).catch(() => setCategories([]))
  }, [])

  useEffect(() => {
    loadCats()
  }, [loadCats])
  useEffect(() => {
    if (profile) {
      setAllowance((profile.allowance_cents / 100).toString())
      setAllowanceDay(String(profile.allowance_day))
    }
  }, [profile])
  useEffect(() => {
    if (emailCountdown <= 0) return
    const t = window.setTimeout(() => setEmailCountdown((n) => n - 1), 1000)
    return () => window.clearTimeout(t)
  }, [emailCountdown])

  const expCats = useMemo(() => categories.filter((c) => c.kind === 'expense'), [categories])
  const incCats = useMemo(() => categories.filter((c) => c.kind === 'income'), [categories])

  async function saveAvatar(dataUrl: string) {
    if (!dataUrl) return
    setAvatarBusy(true)
    try {
      await profileApi.updateAvatar(dataUrl)
      await refreshMe()
      toast('头像已保存', 'success')
    } catch (err) {
      toast(isApiError(err) ? err.message : '头像保存失败，请换一张图片', 'error')
    } finally {
      setAvatarBusy(false)
    }
  }

  // 选图后先进入应用内裁剪（不再触发系统「打开方式」选择器）
  function startCrop(dataUrl: string) {
    setCropSrc(dataUrl)
  }

  async function onAvatarPicked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      startCrop(await fileToDataUrl(file))
    } catch {
      toast('图片读取失败', 'error')
    }
  }

  // 相册选择：原生端用系统相册，网页端用文件选择，之后统一进裁剪界面
  function chooseAvatarFromGallery() {
    setAvatarMenuOpen(false)
    if (isNativeApp()) {
      pickGalleryImage()
        .then((dataUrl) => { if (dataUrl) startCrop(dataUrl) })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : ''
          if (/cancel|user denied|no image/i.test(msg)) return
          toast('无法打开相册', 'error')
        })
    } else {
      avatarInput.current?.click()
    }
  }

  // 历史头像：直接换回以前用过的头像
  async function useHistoryAvatar(url: string) {
    if (url === user?.avatar_url) { toast('这就是当前头像', 'error'); return }
    setAvatarBusy(true)
    try {
      await profileApi.updateAvatar(url)
      await refreshMe()
      toast('已换上这张头像', 'success')
    } catch (err) {
      toast(isApiError(err) ? err.message : '切换失败', 'error')
    } finally {
      setAvatarBusy(false)
    }
  }

  async function saveAllowance() {
    const cents = yuanToCents(allowance)
    if (cents === null || cents < 0) { toast('请输入正确的生活费金额', 'error'); return }
    const day = parseInt(allowanceDay, 10)
    if (Number.isNaN(day) || day < 1 || day > 31) { toast('发放日需在 1-31 之间', 'error'); return }
    setAllowanceBusy(true)
    try {
      await profileApi.update({ allowance_cents: cents, allowance_day: day })
      toast('生活费设置已保存（发放日不会自动增加资产）', 'success')
      await refresh()
    } catch (err) {
      toast(isApiError(err) ? err.message : '保存失败', 'error')
    } finally {
      setAllowanceBusy(false)
    }
  }

  function openEmailModal() {
    setNewEmail('')
    setEmailCode('')
    setEmailNotice('')
    setEmailDevCode('')
    setEmailCountdown(0)
    setEmailModal(true)
  }

  async function sendEmailCode() {
    setEmailNotice('')
    const e = newEmail.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { toast('请输入正确的新邮箱', 'error'); return }
    setEmailBusy(true)
    try {
      const r = await authApi.sendCode(e, 'bind')
      setEmailNotice(r.message)
      setEmailDevCode('')
      setEmailCode('')
      if (r.dev_mode && r.dev_code) {
        setEmailDevCode(r.dev_code)
        setEmailCode(r.dev_code)
      }
      setEmailCountdown(60)
    } catch (err) {
      toast(isApiError(err) ? err.message : '验证码发送失败', 'error')
    } finally {
      setEmailBusy(false)
    }
  }

  async function confirmEmailChange() {
    const e = newEmail.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { toast('请输入正确的新邮箱', 'error'); return }
    if (!/^\d{6}$/.test(emailCode)) { toast('请输入 6 位验证码', 'error'); return }
    setEmailBusy(true)
    try {
      const r = await profileApi.bindEmail({ email: e, code: emailCode })
      toast(r.message, 'success')
      setEmailModal(false)
      await refreshMe()
      await refresh()
    } catch (err) {
      toast(isApiError(err) ? err.message : '更换失败', 'error')
    } finally {
      setEmailBusy(false)
    }
  }

  function openCatModal(mode: 'create' | 'rename', cat?: CategoryOut) {
    setCatModal({ mode, cat })
    setCatName(cat?.name ?? '')
    setCatKind(cat?.kind ?? 'expense')
    setCatErr('')
  }

  async function submitCat() {
    setCatErr('')
    const name = catName.trim()
    if (!name) { setCatErr('请输入分类名称'); return }
    if (name.length > 12) { setCatErr('分类名称最多 12 个字'); return }
    setCatBusy(true)
    try {
      if (catModal?.mode === 'rename' && catModal.cat) {
        await categoryApi.rename(catModal.cat.id, { name, kind: catKind })
        toast('分类已更新（历史账单保留原分类名称）', 'success')
      } else {
        await categoryApi.create({ name, kind: catKind })
        toast('分类已创建', 'success')
      }
      setCatModal(null)
      loadCats()
    } catch (err) {
      setCatErr(isApiError(err) ? err.message : '保存失败')
    } finally {
      setCatBusy(false)
    }
  }

  async function deleteCat() {
    if (!deletingCat) return
    try {
      await categoryApi.remove(deletingCat.id)
      toast('分类已删除（历史账单仍显示该分类名称）', 'success')
      setDeletingCat(null)
      loadCats()
    } catch (err) {
      toast(isApiError(err) ? err.message : '删除失败', 'error')
    }
  }

  async function doCalibrate() {
    setCalibErr('')
    const cents = yuanToCents(calibValue)
    if (cents === null || cents < 0) { setCalibErr('请输入正确的资产金额（元）'); return }
    setCalibBusy(true)
    try {
      await profileApi.calibrate({ actual_assets_cents: cents })
      toast('已按实际资产校准（生成一条可追溯的校准账单）', 'success')
      setCalibOpen(false)
      setCalibValue('')
      await refresh()
      window.dispatchEvent(new CustomEvent('csaifm:refresh-notifs'))
    } catch (err) {
      setCalibErr(isApiError(err) ? err.message : '校准失败')
    } finally {
      setCalibBusy(false)
    }
  }

  if (loading) return <Loading />
  if (error) return <ErrorBox text={error} onRetry={() => void refresh()} />

  const initial = user?.username.slice(0, 1).toUpperCase() ?? '?'
  const avatar = user?.avatar_url
    ? <img src={user.avatar_url} alt="头像" />
    : initial
  const avatarHistory = (user?.avatar_history ?? []).filter(Boolean)

  const rows: { id: SettingsSection; label: string; icon: IconName }[] = [
    { id: 'account', label: '账户信息', icon: 'user' },
    { id: 'appearance', label: '外观', icon: 'sun' },
    { id: 'allowance', label: '生活费设置', icon: 'wallet' },
    { id: 'calibration', label: '资产校准', icon: 'scale' },
    { id: 'categories', label: '分类管理', icon: 'receipt' },
    { id: 'about', label: '关于与更新', icon: 'info' },
  ]

  function subhead(title: string) {
    return (
      <button className="settings-back" onClick={() => setSection('root')}>
        <Icon name="arrow-left" size={18} />
        <span>{title}</span>
      </button>
    )
  }

  return (
    <div className="settings-page">
      <input
        ref={avatarInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => void onAvatarPicked(e)}
      />
      {section === 'root' ? (
        <>
          <div className="settings-profile">
            <span className="avatar avatar-lg">{avatar}</span>
            <span className="settings-profile-text">
              <strong>{user?.username || '未登录'}</strong>
              <small>{user?.email || '未绑定邮箱'}</small>
            </span>
          </div>

          <Card className="settings-group" title="账户" icon="user">
            <div className="settings-rows">
              {rows.slice(0, 1).map((r) => (
                <button className="settings-row" key={r.id} onClick={() => setSection(r.id)}>
                  <span className="settings-row-icon"><Icon name={r.icon} size={18} /></span>
                  <span className="settings-row-main"><strong>{r.label}</strong></span>
                  <Icon name="chevron-right" size={17} />
                </button>
              ))}
            </div>
          </Card>

          <Card className="settings-group" title="偏好与财务" icon="settings">
            <div className="settings-rows">
              {rows.slice(1, 5).map((r) => (
                <button className="settings-row" key={r.id} onClick={() => setSection(r.id)}>
                  <span className="settings-row-icon"><Icon name={r.icon} size={18} /></span>
                  <span className="settings-row-main"><strong>{r.label}</strong></span>
                  <Icon name="chevron-right" size={17} />
                </button>
              ))}
            </div>
          </Card>

          <Card className="settings-group" title="其他" icon="info">
            <div className="settings-rows">
              <button className="settings-row" onClick={() => setSection('about')}>
                <span className="settings-row-icon"><Icon name="info" size={18} /></span>
                <span className="settings-row-main"><strong>关于与更新</strong></span>
                <Icon name="chevron-right" size={17} />
              </button>
              <button className="settings-row danger" onClick={() => { logout(); navigate('/login') }}>
                <span className="settings-row-icon"><Icon name="logout" size={18} /></span>
                <span className="settings-row-main"><strong>退出登录</strong></span>
              </button>
            </div>
          </Card>
        </>
      ) : (
        <>
          {section === 'account' && (
            <>
              {subhead('账户信息')}
              <Card title="账户信息" icon="user">
                <div className="settings-avatar-block">
                  <button
                    type="button"
                    className="avatar avatar-xl avatar-pick"
                    title="查看或更换头像"
                    aria-label="查看或更换头像"
                    disabled={avatarBusy}
                    onClick={() => setAvatarMenuOpen(true)}
                  >
                    {avatar}
                  </button>
                </div>
                <div className="grid grid-2">
                  <Field label="用户 ID">
                    <input className="input" value={user?.id ?? ''} disabled />
                  </Field>
                  <Field label="用户名">
                    <input className="input" value={user?.username ?? ''} disabled />
                  </Field>
                  <Field label="邮箱">
                    <div className="flex gap8">
                      <input className="input" type="email" value={user?.email ?? ''} disabled placeholder="未绑定" />
                      <button className="btn btn-outline" onClick={openEmailModal}>
                        <Icon name="refresh" size={15} />
                        更换
                      </button>
                    </div>
                  </Field>
                </div>
                <div className="flex mt16">
                  <button className="btn btn-danger-outline"
                          onClick={() => { logout(); navigate('/login') }}>
                    <Icon name="logout" size={16} />
                    退出登录
                  </button>
                </div>
              </Card>
            </>
          )}

          {section === 'appearance' && (
            <>
              {subhead('外观')}
              <Card title="明暗模式" icon="sun">
                <div className="theme-options" role="group" aria-label="主题外观">
                  {([
                    { mode: 'system', label: '跟随系统', icon: 'monitor' },
                    { mode: 'light', label: '浅色', icon: 'sun' },
                    { mode: 'dark', label: '深色', icon: 'moon' },
                  ] as const).map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      className={`theme-option ${theme === opt.mode ? 'active' : ''}`}
                      aria-pressed={theme === opt.mode}
                      onClick={() => chooseTheme(opt.mode)}
                    >
                      <Icon name={opt.icon} size={20} />
                      {opt.label}
                    </button>
                  ))}
                </div>
              </Card>
              <Card title="界面配色" icon="gift">
                <div className="palette-options" role="group" aria-label="界面配色">
                  {THEME_PALETTES.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`palette-option ${palette === opt.id ? 'active' : ''}`}
                      aria-pressed={palette === opt.id}
                      onClick={() => choosePalette(opt.id)}
                    >
                      <span className="palette-dot" style={{ background: opt.color }} />
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </Card>
            </>
          )}

          {section === 'allowance' && (
            <>
              {subhead('生活费设置')}
              <Card title="生活费设置" icon="wallet">
                <div className="grid grid-2">
                  <Field label="每月生活费（元）" hint="仅用于周期计算与建议，实际到账请记收入账单">
                    <input className="input" inputMode="decimal" value={allowance}
                           onChange={(e) => setAllowance(sanitizeYuanInput(e.target.value))} />
                  </Field>
                  <Field label="发放日" hint="发放日不会自动增加资产">
                    <select className="select" value={allowanceDay}
                            onChange={(e) => setAllowanceDay(e.target.value)}>
                      {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                        <option key={d} value={d}>每月 {d} 日</option>
                      ))}
                    </select>
                  </Field>
                </div>
                <button className="btn btn-primary" disabled={allowanceBusy} onClick={() => void saveAllowance()}>
                  <Icon name="check" size={15} />
                  {allowanceBusy ? '保存中…' : '保存生活费设置'}
                </button>
              </Card>
            </>
          )}

          {section === 'calibration' && (
            <>
              {subhead('资产校准')}
              <Card title="资产校准" icon="scale">
                <p className="muted mb16">
                  系统资产 = 资产基数 + 收入 − 支出 ± 校准。当前计算值：
                  <span className="strong"> <Money cents={profile?.current_assets_cents ?? 0} /></span>
                </p>
                <p className="small muted mb16">
                  如果实际手持金额与系统计算不一致（如遗漏补记、现金丢失等），输入实际金额进行校准；
                  系统会生成一条「资产校准」记录，差额可追溯。校准记录不可编辑，再次校准即可修正。
                </p>
                <button className="btn btn-outline" onClick={() => { setCalibValue(''); setCalibErr(''); setCalibOpen(true) }}>
                  <Icon name="scale" size={16} />
                  校准资产
                </button>
              </Card>
            </>
          )}

          {section === 'categories' && (
            <>
              {subhead('分类管理')}
              <Card title="分类管理" icon="receipt" extra={
                <div className="flex gap8">
                  <button className={`btn btn-sm ${catManage ? 'btn-primary' : 'btn-outline'}`}
                          onClick={() => setCatManage((v) => !v)}>
                    {catManage ? '完成管理' : '管理'}
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => openCatModal('create')}>
                    <Icon name="plus" size={14} />
                    新建分类
                  </button>
                </div>
              }>
                <h3 className="muted small mb8">支出分类</h3>
                <div className="chips mb16">
                  {expCats.map((c) => (
                    <span key={c.id} className="chip" style={{ cursor: 'default' }}>
                      {c.name}
                      {catManage && !c.is_builtin && <>
                        <button className="btn-inline" style={{ marginLeft: 6 }} onClick={() => openCatModal('rename', c)}>改</button>
                        <button className="btn-inline danger" style={{ marginLeft: 4 }} onClick={() => setDeletingCat(c)}>删</button>
                      </>}
                    </span>
                  ))}
                </div>
                <h3 className="muted small mb8">收入分类</h3>
                <div className="chips">
                  {incCats.map((c) => (
                    <span key={c.id} className="chip" style={{ cursor: 'default' }}>
                      {c.name}
                      {catManage && !c.is_builtin && <>
                        <button className="btn-inline" style={{ marginLeft: 6 }} onClick={() => openCatModal('rename', c)}>改</button>
                        <button className="btn-inline danger" style={{ marginLeft: 4 }} onClick={() => setDeletingCat(c)}>删</button>
                      </>}
                    </span>
                  ))}
                </div>
              </Card>
            </>
          )}

          {section === 'about' && (
            <>
              {subhead('关于与更新')}
              <Card title="关于与更新" icon="info">
                <p className="muted">
                  钱途 · 大学生智能财务管理平台
                  {isNativeApp() ? `　App ${appVersion || ''}` : '　网页版'}
                </p>
                <button
                  className="btn btn-outline mt16"
                  onClick={() => window.dispatchEvent(new CustomEvent('csaifm:check-update'))}
                >
                  <Icon name="refresh" size={16} />
                  检查更新
                </button>
              </Card>
            </>
          )}
        </>
      )}

      {/* 头像操作面板：查看头像 / 从相册选择 / 取消 */}
      {avatarMenuOpen && createPortal(
        <div className="action-sheet-mask" onClick={() => setAvatarMenuOpen(false)}>
          <div className="action-sheet" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="action-sheet-item" onClick={() => {
              setAvatarMenuOpen(false)
              setAvatarViewOpen(true)
            }}>查看头像</button>
            <button type="button" className="action-sheet-item" onClick={chooseAvatarFromGallery}>
              从相册选择
            </button>
            <button type="button" className="action-sheet-item action-sheet-cancel"
                    onClick={() => setAvatarMenuOpen(false)}>取消</button>
          </div>
        </div>,
        document.body,
      )}

      {/* 查看头像：大图预览 */}
      {avatarViewOpen && createPortal(
        <div className="avatar-view-mask" onClick={() => setAvatarViewOpen(false)}>
          <div className="avatar-view-inner" onClick={(e) => e.stopPropagation()}>
            <div className="avatar-view-top">
              <button type="button" className="icon-btn" onClick={() => setAvatarViewOpen(false)} aria-label="返回">
                <Icon name="arrow-left" size={20} />
              </button>
              <strong>查看头像</strong>
              <span style={{ width: 32 }} />
            </div>
            <div className="avatar-view-stage">
              <span className="avatar avatar-view-img">{avatar}</span>
              <span className="avatar-view-tag">当前头像</span>
            </div>

            {avatarHistory.length > 0 && (
              <div className="avatar-history">
                <p className="avatar-history-title">历史头像</p>
                <div className="avatar-history-list">
                  {avatarHistory.map((url, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`avatar-history-item ${url === user?.avatar_url ? 'active' : ''}`}
                      disabled={avatarBusy}
                      aria-label={`使用历史头像 ${i + 1}`}
                      onClick={() => void useHistoryAvatar(url)}
                    >
                      <img src={url} alt="" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}

      {/* 换头像：应用内裁剪（替代系统「打开方式」） */}
      {cropSrc && (
        <AvatarCrop
          src={cropSrc}
          onCancel={() => setCropSrc(null)}
          onDone={(dataUrl) => { setCropSrc(null); void saveAvatar(dataUrl) }}
        />
      )}

      {/* 邮箱更换弹窗 */}
      <Modal open={emailModal} title="更换邮箱" onClose={() => setEmailModal(false)}
        footer={
          <>
            <button className="btn btn-outline" onClick={() => setEmailModal(false)} disabled={emailBusy}>取消</button>
            <button className="btn btn-primary" onClick={() => void confirmEmailChange()} disabled={emailBusy}>
              {emailBusy ? '处理中…' : '确认更换'}
            </button>
          </>
        }>
        <Field label="新邮箱" required>
          <input className="input" type="email" value={newEmail}
                 onChange={(e) => setNewEmail(e.target.value)} placeholder="name@example.com" />
        </Field>
        <Field label="6 位验证码" required>
          <div className="flex gap8">
            <input className="input" value={emailCode} inputMode="numeric" maxLength={6}
                   onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, ''))}
                   placeholder="新邮箱收到的验证码" />
            <button className="btn btn-outline" disabled={emailBusy || emailCountdown > 0}
                    onClick={() => void sendEmailCode()}>
              {emailCountdown > 0 ? `${emailCountdown}s` : '获取验证码'}
            </button>
          </div>
        </Field>
        {emailNotice && <div className="notice-info">{emailNotice}</div>}
        {emailDevCode && (
          <div className="notice-info" style={{ marginTop: 8 }}>
            验证码：<span className="strong" style={{ fontSize: 18, letterSpacing: 2 }}>{emailDevCode}</span>
            （未配置邮件服务时直接显示，已自动填入）
          </div>
        )}
      </Modal>

      {/* 校准弹窗 */}
      <Modal open={calibOpen} title="资产校准" onClose={() => setCalibOpen(false)}
        footer={
          <>
            <button className="btn btn-outline" onClick={() => setCalibOpen(false)} disabled={calibBusy}>取消</button>
            <button className="btn btn-primary" onClick={() => void doCalibrate()} disabled={calibBusy}>
              {calibBusy ? '校准中…' : '确认校准'}
            </button>
          </>
        }>
        <Field label="实际手持资产（元）" required>
          <input className="input" inputMode="decimal" value={calibValue}
                 onChange={(e) => setCalibValue(sanitizeYuanInput(e.target.value))} placeholder="请输入当前实际金额" />
        </Field>
        {calibErr && <div className="form-error">{calibErr}</div>}
      </Modal>

      {/* 分类弹窗 */}
      <Modal open={!!catModal}
             title={catModal?.mode === 'rename' ? `修改分类「${catModal.cat?.name}」` : '新建分类'}
             onClose={() => setCatModal(null)}
        footer={
          <>
            <button className="btn btn-outline" onClick={() => setCatModal(null)} disabled={catBusy}>取消</button>
            <button className="btn btn-primary" onClick={() => void submitCat()} disabled={catBusy}>
              {catBusy ? '保存中…' : '保存'}
            </button>
          </>
        }>
        <Field label="分类名称" required>
          <input className="input" value={catName} maxLength={12}
                 onChange={(e) => setCatName(e.target.value)} placeholder="最多 12 个字" />
        </Field>
        <Field label="收支类型" required>
          <div className="flex gap8">
            {(['expense', 'income'] as const).map((k) => (
              <button key={k} className={`chip ${catKind === k ? 'active' : ''}`}
                      onClick={() => setCatKind(k)}>
                {k === 'expense' ? '支出' : '收入'}
              </button>
            ))}
          </div>
        </Field>
        {catErr && <div className="form-error">{catErr}</div>}
      </Modal>

      {/* 删除分类确认 */}
      <ConfirmDialog
        open={!!deletingCat}
        title="删除分类"
        text={deletingCat ? `确定删除分类「${deletingCat.name}」吗？历史账单仍会显示该分类名称，但不能再用于新账单。` : ''}
        danger
        onConfirm={() => void deleteCat()}
        onCancel={() => setDeletingCat(null)}
      />
    </div>
  )
}
