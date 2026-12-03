// 移动端底部「更多」面板：收纳底部导航栏未展示的功能入口。
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import type { IconName } from './Icon'

export interface MoreItem {
  to: string
  label: string
  icon: IconName
  badge?: number
}

interface Props {
  open: boolean
  items: MoreItem[]
  currentPath: string
  onClose: () => void
}

export default function MoreSheet({ open, items, currentPath, onClose }: Props) {
  const navigate = useNavigate()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="sheet-root">
      <div className="sheet-mask" onClick={onClose} />
      <div className="sheet-panel" role="dialog" aria-label="更多功能">
        <div className="sheet-head">
          <span className="sheet-title">更多功能</span>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="sheet-grid">
          {items.map((n) => (
            <button
              type="button"
              key={n.to}
              className={`sheet-item ${currentPath === n.to ? 'active' : ''}`}
              onClick={() => { navigate(n.to); onClose() }}
            >
              <span className="sheet-item-icon">
                <Icon name={n.icon} size={21} />
                {n.badge ? (
                  <span className="badge badge-danger sheet-item-badge">{n.badge > 99 ? '99+' : n.badge}</span>
                ) : null}
              </span>
              <span className="sheet-item-label">{n.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
