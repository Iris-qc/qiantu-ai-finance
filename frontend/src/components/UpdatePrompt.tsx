// App 更新提示：启动后自动检查一次，也支持设置页手动触发（csaifm:check-update 事件）
import { useCallback, useEffect, useRef, useState } from 'react'

import { useToast } from './Toast'
import { Modal, ProgressBar } from './ui'
import {
  checkForUpdate,
  checkForUpdateStrict,
  downloadAndInstall,
  isNativeApp,
  NeedInstallPermissionError,
  openInstallPermissionSettings,
} from '../utils/appUpdate'
import type { LatestAppInfo } from '../utils/appUpdate'

export default function UpdatePrompt() {
  const { toast } = useToast()
  const [latest, setLatest] = useState<LatestAppInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [ratio, setRatio] = useState(-1)
  const [err, setErr] = useState('')
  const autoChecked = useRef(false)

  // 启动后延迟检查，避开首屏接口请求高峰。
  // 失败不能永久放弃：首次失败后隔 15 秒重试一次，否则用户永远看不到新版本提示。
  useEffect(() => {
    if (!isNativeApp() || autoChecked.current) return
    autoChecked.current = true
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const run = () => {
      checkForUpdate()
        .then((r) => { if (r) setLatest(r.latest) })
        .catch(() => {
          // 自动检查静默重试，不打扰用户；手动检查会展示具体原因
          if (!retryTimer) retryTimer = setTimeout(run, 15000)
        })
    }
    const timer = setTimeout(run, 2000)
    return () => {
      clearTimeout(timer)
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [])

  // 设置页「检查更新」按钮
  useEffect(() => {
    const handler = () => {
      if (!isNativeApp()) {
        toast('网页版刷新页面即为最新版本', 'info')
        return
      }
      checkForUpdateStrict()
        .then((r) => {
          if (r) setLatest(r.latest)
          else toast('已是最新版本', 'success')
        })
        .catch((e) => toast(e instanceof Error ? e.message : '检查更新失败，请稍后重试', 'error'))
    }
    window.addEventListener('csaifm:check-update', handler)
    return () => window.removeEventListener('csaifm:check-update', handler)
  }, [toast])

  const runDownload = useCallback(async (info: LatestAppInfo) => {
    setErr('')
    setBusy(true)
    setRatio(-1)
    try {
      await downloadAndInstall(info, setRatio)
      toast('安装包已下载，请在系统弹窗中完成安装', 'success')
      setLatest(null)
    } catch (e) {
      if (e instanceof NeedInstallPermissionError) {
        setErr('需要允许「钱途」安装应用。已打开设置页，授权后返回再点一次「立即更新」。')
        await openInstallPermissionSettings().catch(() => { /* 用户可能取消 */ })
      } else {
        setErr(e instanceof Error ? e.message : '下载失败，请重试')
      }
    } finally {
      setBusy(false)
      setRatio(-1)
    }
  }, [toast])

  if (!latest) return null

  const noteLines = (latest.notes || '')
    .split(/[|\n]/)
    .map((s) => s.trim())
    .filter(Boolean)

  return (
    <Modal
      open
      title={latest.force ? '需要更新后才能继续使用' : '发现新版本'}
      onClose={() => { if (!latest.force && !busy) setLatest(null) }}
      footer={
        <>
          {!latest.force && (
            <button type="button" className="btn btn-outline" disabled={busy}
                    onClick={() => setLatest(null)}>
              稍后
            </button>
          )}
          <button type="button" className="btn btn-primary" disabled={busy}
                  onClick={() => void runDownload(latest)}>
            {busy ? '下载中…' : '立即更新'}
          </button>
        </>
      }
    >
      <p className="muted">
        新版本 <strong>{latest.version_name}</strong>
        {latest.version_code > 0 && <span className="small">（版本号 {latest.version_code}）</span>}
      </p>

      {noteLines.length > 0 && (
        <ul className="update-notes">
          {noteLines.map((line) => <li key={line}>{line}</li>)}
        </ul>
      )}

      {busy && (
        <div className="mt16">
          <ProgressBar percent={ratio >= 0 ? ratio * 100 : 0} />
          <p className="small muted mt8">
            {ratio >= 0 ? `正在下载 ${Math.round(ratio * 100)}%` : '正在下载安装包…'}
          </p>
        </div>
      )}

      {err && <div className="form-error mt16">{err}</div>}

      <p className="small muted mt16">
        下载完成后系统会弹出安装界面，点击「安装」即可覆盖升级，数据不会丢失。
      </p>
    </Modal>
  )
}
