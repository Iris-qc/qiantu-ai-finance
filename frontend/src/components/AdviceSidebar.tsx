// AI 消费建议历史会话抽屉：左侧滑出、搜索、按时间分组、新建/删除会话。
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import type { ChatMsg } from '../pages/srs2_3_bookkeeping/AiAssistant'

export interface ChatSession {
  id: number
  title: string
  messages: ChatMsg[]
  createdAt: number
  updatedAt: number
}

interface Props {
  open: boolean
  sessions: ChatSession[]
  currentId: number | null
  userEmail?: string
  onClose: () => void
  onSelect: (id: number) => void
  onCreate: () => void
  onDelete: (id: number) => void
}

type Group = '今天' | '昨天' | '7天内' | '30天内' | '更早'

function groupOf(ts: number): Group {
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const d = new Date(ts)
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((today - day) / 86400000)
  if (diff <= 0) return '今天'
  if (diff === 1) return '昨天'
  if (diff <= 7) return '7天内'
  if (diff <= 30) return '30天内'
  return '更早'
}

const GROUP_ORDER: Group[] = ['今天', '昨天', '7天内', '30天内', '更早']

function dateLabel(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  const now = new Date()
  const sameYear = d.getFullYear() === now.getFullYear()
  return `${sameYear ? '' : `${d.getFullYear()}-`}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export default function AdviceSidebar({
  open, sessions, currentId, userEmail, onClose, onSelect, onCreate, onDelete,
}: Props) {
  const [keyword, setKeyword] = useState('')

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const grouped = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    const list = sessions
      .filter((s) => !q || s.title.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt)
    const map = new Map<Group, ChatSession[]>()
    for (const s of list) {
      const g = groupOf(s.updatedAt)
      const arr = map.get(g) ?? []
      arr.push(s)
      map.set(g, arr)
    }
    return map
  }, [sessions, keyword])

  if (!open) return null

  // 挂到 body，避免页面 .content 的 transform 动画让 fixed 退化成相对页面定位。
  return createPortal(
    <div className="drawer-root">
      <div className="drawer-mask" onClick={onClose} />
      <aside className="drawer-panel" role="dialog" aria-label="历史对话">
        <div className="drawer-search">
          <Icon name="search" size={16} />
          <input className="input" value={keyword} placeholder="搜索对话内容…"
                 onChange={(e) => setKeyword(e.target.value)} />
        </div>

        <div className="drawer-scroll">
          {GROUP_ORDER.map((g) => {
            const items = grouped.get(g)
            if (!items || items.length === 0) return null
            return (
              <div key={g} className="drawer-group">
                <div className="drawer-group-label">{g}</div>
                {items.map((s) => (
                  <div key={s.id} className={`drawer-item ${s.id === currentId ? 'active' : ''}`}>
                    <button type="button" className="drawer-item-main" onClick={() => onSelect(s.id)}>
                      <span className="drawer-item-title">{s.title}</span>
                      <span className="drawer-item-date">{dateLabel(s.updatedAt)}</span>
                    </button>
                    <button type="button" className="drawer-item-del" title="删除对话"
                            aria-label={`删除对话：${s.title}`}
                            onClick={() => onDelete(s.id)}>
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )
          })}
          {keyword.trim() && sessions.every((s) => !s.title.toLowerCase().includes(keyword.trim().toLowerCase())) && (
            <div className="state-box"><p>没有匹配的对话</p></div>
          )}
        </div>

        <div className="drawer-foot">
          <div className="drawer-user">
            <span className="avatar">{userEmail?.slice(0, 1).toUpperCase() ?? '?'}</span>
            <span className="ellipsis">{userEmail ?? '未登录'}</span>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={onCreate}>
            <Icon name="plus" size={14} />新建对话
          </button>
        </div>
      </aside>
    </div>,
    document.body,
  )
}
