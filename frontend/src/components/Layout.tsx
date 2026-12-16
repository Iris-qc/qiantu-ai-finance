import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useProfile } from '../auth/ProfileContext'
import { notificationApi } from '../api/endpoints'
import { centsToYuan } from '../utils/money'
import { BrandMark, Icon } from './Icon'
import type { IconName } from './Icon'
import NavDrawer from './NavDrawer'
import type { NavGroup } from './NavDrawer'
import MoreSheet from './MoreSheet'
import type { MoreItem } from './MoreSheet'

interface NavItem {
  to: string
  label: string
  icon: IconName
  mobile: boolean
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: '记账',
    items: [
      { to: '/', label: '首页', icon: 'home', mobile: true },
      { to: '/bills', label: '账单', icon: 'receipt', mobile: true },
      { to: '/budgets', label: '预算', icon: 'wallet', mobile: false },
      { to: '/analytics', label: '分析', icon: 'chart', mobile: true },
    ],
  },
  {
    label: '规划',
    items: [
      { to: '/ai', label: 'AI 助手', icon: 'sparkles', mobile: true },
      { to: '/accounts', label: '资产账户', icon: 'wallet', mobile: false },
      { to: '/goals', label: '储蓄目标', icon: 'target', mobile: false },
    ],
  },
  {
    label: '管理',
    items: [
      { to: '/notifications', label: '提醒', icon: 'bell', mobile: false },
      { to: '/reports', label: '报告', icon: 'file-text', mobile: false },
      { to: '/settings', label: '设置', icon: 'settings', mobile: true },
    ],
  },
]

const NAV = NAV_GROUPS.flatMap((g) => g.items)

function todayLabel() {
  const d = new Date()
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${weekdays[d.getDay()]}`
}

function useUnread() {
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    let cancelled = false
    const load = () => {
      notificationApi.list()
        .then((r) => { if (!cancelled) setUnread(r.unread_count) })
        .catch(() => { /* 顶部角标失败不打扰 */ })
    }
    load()
    window.addEventListener('csaifm:refresh-notifs', load)
    return () => {
      cancelled = true
      window.removeEventListener('csaifm:refresh-notifs', load)
    }
  }, [])
  return unread
}

export default function Layout() {
  const { user, logout } = useAuth()
  const { profile } = useProfile()
  const location = useLocation()
  const navigate = useNavigate()
  const unread = useUnread()
  const current = NAV.find((n) => n.to === location.pathname)
  const initial = user?.username.slice(0, 1).toUpperCase() ?? '?'
  const avatar = user?.avatar_url ? <img src={user.avatar_url} alt="" /> : initial
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)

  // 抽屉里展示全部功能，提醒带未读角标
  const drawerGroups: NavGroup[] = NAV_GROUPS.map((g) => ({
    label: g.label,
    items: g.items.map((n) => ({
      ...n,
      badge: n.to === '/notifications' && unread > 0 ? unread : undefined,
    })),
  }))

  // 底部栏未展示的功能收进「更多」，当前页在其中的话「更多」高亮
  const moreItems: MoreItem[] = NAV.filter((n) => !n.mobile).map((n) => ({
    to: n.to,
    label: n.label,
    icon: n.icon,
    badge: n.to === '/notifications' && unread > 0 ? unread : undefined,
  }))
  const inMore = moreItems.some((n) => n.to === location.pathname)

  // 切换页面后回到顶部，避免从首页快捷入口进入 AI 助手时停在半屏
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [location.pathname])

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <BrandMark size={38} />
          <div>
            <div className="brand-name">钱途</div>
            <div className="brand-sub">大学生智能财务</div>
          </div>
        </div>

        <nav className="side-nav" aria-label="主导航">
          {NAV_GROUPS.map((group) => (
            <div className="side-group" key={group.label}>
              <p className="side-group-label">{group.label}</p>
              {group.items.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  end={n.to === '/'}
                  className={({ isActive }) => `side-link ${isActive ? 'active' : ''}`}
                >
                  <span className="nav-icon"><Icon name={n.icon} size={19} /></span>
                  <span>{n.label}</span>
                  {n.to === '/notifications' && unread > 0 && (
                    <span className="badge badge-danger nav-badge">{unread > 99 ? '99+' : unread}</span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="side-user">
          <div className="avatar">{avatar}</div>
          <div className="side-user-info">
            <div className="side-user-name">{user?.username}</div>
            <div className="side-user-sub">
              {profile?.initialized
                ? `资产 ¥${centsToYuan(profile.current_assets_cents)}`
                : '资料未初始化'}
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            title="退出登录"
            aria-label="退出登录"
            onClick={() => { logout(); navigate('/login') }}
          >
            <Icon name="logout" size={18} />
          </button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-heading">
            <h1 className="page-title">{current?.label ?? '钱途'}</h1>
            <span className="topbar-date">{todayLabel()}</span>
          </div>
          <div className="topbar-right">
            <button
              type="button"
              className="icon-btn topbar-menu"
              aria-label="全部功能"
              title="全部功能"
              onClick={() => setDrawerOpen(true)}
            >
              <Icon name="menu" size={19} />
            </button>
            <button
              type="button"
              className={`icon-btn topbar-ai ${location.pathname === '/ai' ? 'active' : ''}`}
              aria-label="AI 助手"
              title="AI 助手"
              onClick={() => navigate('/ai')}
            >
              <Icon name="sparkles" size={19} />
            </button>
            <button
              type="button"
              className="icon-btn bell"
              aria-label={unread > 0 ? `提醒，${unread} 条未读` : '提醒'}
              onClick={() => navigate('/notifications')}
            >
              <Icon name="bell" size={19} />
              {unread > 0 && (
                <span className="badge badge-danger bell-badge">{unread > 99 ? '99+' : unread}</span>
              )}
            </button>
            <div className="topbar-user-wrap">
              <span className="topbar-avatar" aria-hidden="true">{avatar}</span>
              <span className="topbar-user">{user?.username}</span>
            </div>
          </div>
        </header>

        <main className="content">
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav" aria-label="移动端导航">
        {/* 「设置」放在「更多」右侧，作为最后一个入口 */}
        {NAV.filter((n) => n.mobile && n.to !== '/settings').map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === '/'}
            className={({ isActive }) => `bottom-link ${isActive ? 'active' : ''}`}
          >
            <span className="bottom-icon"><Icon name={n.icon} size={20} /></span>
            <span className="bottom-label">{n.label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          className={`bottom-link ${inMore ? 'active' : ''}`}
          aria-label="更多功能"
          onClick={() => setMoreOpen(true)}
        >
          <span className="bottom-icon"><Icon name="more-horizontal" size={20} /></span>
          <span className="bottom-label">更多</span>
        </button>
        {NAV.filter((n) => n.to === '/settings').map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            className={({ isActive }) => `bottom-link ${isActive ? 'active' : ''}`}
          >
            <span className="bottom-icon"><Icon name={n.icon} size={20} /></span>
            <span className="bottom-label">{n.label}</span>
          </NavLink>
        ))}
      </nav>

      <MoreSheet
        open={moreOpen}
        items={moreItems}
        currentPath={location.pathname}
        onClose={() => setMoreOpen(false)}
      />

      <NavDrawer
        open={drawerOpen}
        groups={drawerGroups}
        currentPath={location.pathname}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  )
}
