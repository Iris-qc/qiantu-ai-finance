// 网页版（PWA）更新提示：检测到新版本后等用户确认再刷新，避免"没提示就静默更新"。
// 原生 App 不走这里——它的更新由 UpdatePrompt 走应用内下载安装。
import { useEffect, useState } from 'react'

import { Capacitor } from '@capacitor/core'
import { Modal } from './ui'

type WaitingWorker = ServiceWorker & { state?: string }

export default function PwaUpdatePrompt() {
  const [waiting, setWaiting] = useState<WaitingWorker | null>(null)

  useEffect(() => {
    if (Capacitor.isNativePlatform() || !('serviceWorker' in navigator)) return
    let cancelled = false

    navigator.serviceWorker.ready.then((registration) => {
      if (cancelled) return
      // 页面加载时已有新 worker 在等待
      if (registration.waiting) setWaiting(registration.waiting)
      // 运行期间发现新版本
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing
        if (!installing) return
        installing.addEventListener('statechange', () => {
          if (!cancelled && installing.state === 'installed' && navigator.serviceWorker.controller) {
            setWaiting(installing)
          }
        })
      })
    }).catch(() => { /* 不支持 SW 时忽略 */ })

    return () => { cancelled = true }
  }, [])

  if (!waiting) return null

  const apply = () => {
    const worker = waiting
    // 激活后自动刷新页面，让用户看到新版
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
    worker.postMessage({ type: 'SKIP_WAITING' })
    setWaiting(null)
  }

  return (
    <Modal
      open
      title="发现新版本"
      onClose={() => setWaiting(null)}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={() => setWaiting(null)}>稍后</button>
          <button type="button" className="btn btn-primary" onClick={apply}>刷新到新版</button>
        </>
      }
    >
      <p className="muted">网页版有新版本可用。点击「刷新到新版」后立即生效，账单数据保存在服务器不会丢失。</p>
    </Modal>
  )
}
