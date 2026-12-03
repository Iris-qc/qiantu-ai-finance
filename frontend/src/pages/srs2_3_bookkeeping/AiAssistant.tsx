// AI 助手页：消费建议多会话对话 + 历史侧边栏。
// 智能记账板块已移至账单页「记一笔」下方（见 AiBookkeeping.tsx）。
import { useCallback, useEffect, useRef, useState } from 'react'
import { aiApi } from '../../api/endpoints'
import type { AdviceOut } from '../../api/types'
import { isApiError } from '../../api/client'
import { useToast } from '../../components/Toast'
import { useAuth } from '../../auth/AuthContext'
import { Icon } from '../../components/Icon'
import { Card } from '../../components/ui'
import AdviceSidebar from '../../components/AdviceSidebar'
import type { ChatSession } from '../../components/AdviceSidebar'

export interface ChatMsg {
  role: 'user' | 'bot'
  text: string
  basis?: { label: string; value: string }[]
  warnings?: string[]
  disclaimer?: string
  mode?: string
}

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/** 用第一条用户提问作为会话标题 */
function makeTitle(messages: ChatMsg[]): string {
  const first = messages.find((m) => m.role === 'user')
  const text = first?.text ?? '新对话'
  return text.length > 22 ? `${text.slice(0, 22)}…` : text
}

export default function AiAssistant() {
  const { toast } = useToast()
  const { user } = useAuth()
  const storageKey = `csaifm:advice-sessions:${user?.id ?? 'anonymous'}`
  const legacyKey = `csaifm:advice:${user?.id ?? 'anonymous'}`

  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [currentId, setCurrentId] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [adviceBusy, setAdviceBusy] = useState(false)
  const chatBoxRef = useRef<HTMLDivElement>(null)

  // 首次加载：读多会话；兼容迁移旧的单会话记录
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSessions(parsed)
          setCurrentId(parsed[0].id)
          return
        }
      }
      const legacy = localStorage.getItem(legacyKey)
      if (legacy) {
        const msgs = JSON.parse(legacy)
        if (Array.isArray(msgs) && msgs.length > 0) {
          const s: ChatSession = {
            id: newId(), title: makeTitle(msgs), messages: msgs,
            createdAt: Date.now(), updatedAt: Date.now(),
          }
          setSessions([s])
          setCurrentId(s.id)
          localStorage.removeItem(legacyKey)
          return
        }
      }
      setSessions([])
      setCurrentId('')
    } catch {
      setSessions([])
      setCurrentId('')
    }
  }, [storageKey, legacyKey])

  // 持久化
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(sessions)) } catch { /* 隐私模式忽略 */ }
  }, [sessions, storageKey])

  const current = sessions.find((s) => s.id === currentId)
  const chat = current?.messages ?? []

  useEffect(() => {
    if (chatBoxRef.current) chatBoxRef.current.scrollTop = chatBoxRef.current.scrollHeight
  }, [chat, adviceBusy])

  const updateMessages = useCallback((id: string, fn: (msgs: ChatMsg[]) => ChatMsg[]) => {
    setSessions((prev) => prev.map((s) => s.id === id
      ? { ...s, messages: fn(s.messages), title: s.title, updatedAt: Date.now() }
      : s))
  }, [])

  function createSession() {
    const s: ChatSession = {
      id: newId(), title: '新对话', messages: [], createdAt: Date.now(), updatedAt: Date.now(),
    }
    setSessions((prev) => [s, ...prev])
    setCurrentId(s.id)
    setQuestion('')
    setSidebarOpen(false)
  }

  function deleteSession(id: string) {
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id)
      if (id === currentId) {
        setCurrentId(next[0]?.id ?? '')
      }
      return next
    })
    toast('对话已删除', 'success')
  }

  async function askAdvice(preset?: string) {
    const q = (preset ?? question).trim()
    if (!q || adviceBusy) return
    let targetId = currentId
    if (!targetId || !current) {
      const s: ChatSession = {
        id: newId(), title: makeTitle([{ role: 'user', text: q }]), messages: [],
        createdAt: Date.now(), updatedAt: Date.now(),
      }
      setSessions((prev) => [s, ...prev])
      setCurrentId(s.id)
      targetId = s.id
    }
    setQuestion('')
    const userMsg: ChatMsg = { role: 'user', text: q }
    const isFirst = (current?.messages.length ?? 0) === 0
    setSessions((prev) => prev.map((s) => s.id === targetId
      ? {
          ...s,
          title: isFirst ? makeTitle([userMsg]) : s.title,
          messages: [...s.messages, userMsg],
          updatedAt: Date.now(),
        }
      : s))
    setAdviceBusy(true)
    try {
      const r: AdviceOut = await aiApi.advice(q)
      const botMsg: ChatMsg = {
        role: 'bot', text: r.answer, basis: r.basis, warnings: r.warnings,
        disclaimer: r.disclaimer, mode: r.mode,
      }
      updateMessages(targetId, (msgs) => [...msgs, botMsg])
    } catch (err) {
      updateMessages(targetId, (msgs) => [...msgs, {
        role: 'bot', text: isApiError(err) ? err.message : '回答失败，请稍后重试',
      }])
    } finally {
      setAdviceBusy(false)
    }
  }

  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
      <AdviceSidebar
        open={sidebarOpen}
        sessions={sessions}
        currentId={currentId}
        userEmail={user?.email ?? undefined}
        onClose={() => setSidebarOpen(false)}
        onSelect={(id) => { setCurrentId(id); setSidebarOpen(false) }}
        onCreate={createSession}
        onDelete={deleteSession}
      />

      <Card title="AI 消费建议" icon="message-circle" extra={
        <div className="flex gap8">
          <button className="btn btn-outline btn-sm" onClick={() => setSidebarOpen(true)}>
            <Icon name="menu" size={14} />历史
          </button>
          <button className="btn btn-outline btn-sm" onClick={createSession}>
            <Icon name="plus" size={14} />新建
          </button>
        </div>
      }>
        <div ref={chatBoxRef} className="chat mb16" style={{ maxHeight: 520, overflowY: 'auto' }}>
          {chat.length === 0 && (
            <div className="state-box">
              <div className="empty-icon"><Icon name="message-circle" size={24} /></div>
              <p>问点关于消费的问题吧</p>
              <div className="suggestion-chips">
                {[
                  '这个月还能买 500 元的鞋吗？',
                  '本月哪类支出最多？',
                  '如何提高储蓄速度？',
                ].map((s) => (
                  <button key={s} type="button" className="chip" onClick={() => void askAdvice(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {chat.map((m, i) => (
            <div key={i} className={`chat-row ${m.role}`}>
              {m.role === 'bot' && (
                <div className="chat-avatar"><Icon name="sparkles" size={16} /></div>
              )}
              <div className={`chat-msg ${m.role === 'user' ? 'chat-user' : 'chat-bot'}`}>
                {m.mode && (
                  <span className={`badge ${m.mode === 'demo' ? 'badge-warning' : 'badge-success'}`} style={{ marginBottom: 6 }}>
                    {m.mode === 'demo' ? '本地规则' : '外部服务'}
                  </span>
                )}
                <div>{m.text}</div>
                {m.basis && m.basis.length > 0 && (
                  <div className="chat-basis small mt8">
                    <div className="strong">依据（均来自系统实际数据）：</div>
                    {m.basis.map((b, x) => (
                      <div key={x}>· {b.label}：{b.value}</div>
                    ))}
                  </div>
                )}
                {m.warnings && m.warnings.length > 0 && m.warnings.map((w, x) => (
                  <div key={x} className="chat-warning small mt8">
                    <Icon name="alert-triangle" size={13} />
                    {w}
                  </div>
                ))}
                {m.disclaimer && <div className="small muted mt8">{m.disclaimer}</div>}
              </div>
            </div>
          ))}
          {adviceBusy && (
            <div className="chat-row bot">
              <div className="chat-avatar"><Icon name="sparkles" size={16} /></div>
              <div className="chat-msg chat-bot chat-thinking">
                <span className="spinner" />
                思考中…
              </div>
            </div>
          )}
        </div>
        <div className="chat-input-row">
          <input className="input" value={question} maxLength={500}
                 placeholder="输入你的财务问题…"
                 onChange={(e) => setQuestion(e.target.value)}
                 onKeyDown={(e) => { if (e.key === 'Enter' && !adviceBusy) void askAdvice() }} />
          <button className="btn btn-primary" disabled={adviceBusy || !question.trim()}
                  onClick={() => void askAdvice()}>
            <Icon name="send" size={15} />
            提问
          </button>
        </div>
      </Card>
    </div>
  )
}
