// 移动端全局导航抽屉：展示与平板侧边栏一致的全部功能入口。
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from './Icon'
import type { IconName } from './Icon'

export interface NavGroup {
  label: string
  items: { to: string; label: string; icon: IconName; badge?: number }[]
}

interface Props {
  open: boolean
  groups: NavGroup[]
  currentPath: string
  onClose: () => void
}

export default function NavDrawer({ open, groups, currentPath, onClose }: Props) {
  const navigate = useNavigate()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="drawer-root">
      <div className="drawer-mask" onClick={onClose} />
      <aside className="drawer-panel nav-drawer" role="dialog" aria-label="全部功能">
        <div className="nav-drawer-head">
          <span className="brand-name">钱途</span>
          <button type="button" className="icon-btn" aria-label="关闭菜单" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </div>
        <nav className="drawer-scroll">
          {groups.map((group) => (
            <div className="drawer-group" key={group.label}>
              <div className="drawer-group-label">{group.label}</div>
              {group.items.map((n) => (
                <button
                  type="button"
                  key={n.to}
                  className={`nav-drawer-item ${currentPath === n.to ? 'active' : ''}`}
                  onClick={() => { navigate(n.to); onClose() }}
                >
                  <span className="nav-icon"><Icon name={n.icon} size={19} /></span>
                  <span>{n.label}</span>
                  {n.badge ? <span className="badge badge-danger nav-badge">{n.badge > 99 ? '99+' : n.badge}</span> : null}
                </button>
              ))}
            </div>
          ))}
        </nav>
      </aside>
    </div>
  )
}
