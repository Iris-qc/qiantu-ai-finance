// AI 助手页：消费建议多会话对话 + 历史侧边栏。
// 会话与消息存服务端（按账号），换设备登录看到同一份历史。
// 智能记账板块已移至账单页「记一笔」下方（见 AiBookkeeping.tsx）。
import { useCallback, useEffect, useRef, useState } from 'react'
import { aiApi } from '../../api/endpoints'
import type { AdviceOut, ChatSessionSummary } from '../../api/types'
import { isApiError } from '../../api/client'
import { useToast } from '../../components/Toast'
import { useAuth } from '../../auth/AuthContext'
import { Icon } from '../../components/Icon'
import { Card, Loading } from '../../components/ui'
import AdviceSidebar from '../../components/AdviceSidebar'
import type { ChatSession } from '../../components/AdviceSidebar'

export interface ChatMsg {
  role: 'user' | 'bot'
  text: string
  basis?: { label: string; value: string }[]
  warnings?: string[]
  disclaimer?: string
  mode?: string
  at?: number
}

function msgTime(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function toTs(iso: string): number {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? Date.now() : t
}

function toSession(s: ChatSessionSummary): ChatSession {
  return {
    id: s.id, title: s.title, messages: [],
    createdAt: toTs(s.created_at), updatedAt: toTs(s.updated_at),
  }
}

export default function AiAssistant() {
  const { toast } = useToast()
  const { user } = useAuth()

  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [currentId, setCurrentId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [adviceBusy, setAdviceBusy] = useState(false)
  const chatBoxRef = useRef<HTMLDivElement>(null)

  const loadDetail = useCallback(async (id: number) => {
    const d = await aiApi.adviceSession(id)
    const msgs: ChatMsg[] = d.messages.map((m) => ({
      role: m.role,
      text: m.text,
      basis: m.basis ?? undefined,
      warnings: m.warnings ?? undefined,
      disclaimer: m.disclaimer ?? undefined,
      mode: m.mode ?? undefined,
      at: toTs(m.created_at),
    }))
    setSessions((prev) => prev.map((s) => (s.id === id
      ? { ...s, title: d.title, messages: msgs, updatedAt: toTs(d.updated_at) }
      : s)))
  }, [])

  // 换账号时重置；同时把浏览器里存的旧记录一次性搬到服务端
  useEffect(() => {
    if (!user) return
    let cancelled = false
    const syncKey = `csaifm:advice-sessions:${user.id}:synced`
    const storageKey = `csaifm:advice-sessions:${user.id}`
    const legacyKey = `csaifm:advice:${user.id}`

    async function migrateLocal() {
      if (localStorage.getItem(syncKey)) return
      const raw = localStorage.getItem(storageKey)
      const legacy = localStorage.getItem(legacyKey)
      try {
        if (raw) {
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed)) {
            for (const s of parsed) {
              const msgs = Array.isArray(s?.messages) ? s.messages : []
              if (msgs.length === 0) continue
              await aiApi.importAdviceSession({
                title: typeof s.title === 'string' ? s.title : null,
                messages: msgs.slice(0, 300).map((m: ChatMsg) => ({
                  role: m.role === 'bot' ? 'bot' : 'user',
                  text: String(m.text ?? '').slice(0, 8000) || '（空）',
                  basis: m.basis ?? null,
                  warnings: m.warnings ?? null,
                  disclaimer: m.disclaimer ?? null,
                  mode: m.mode ?? null,
                })),
              })
            }
          }
        } else if (legacy) {
          const msgs = JSON.parse(legacy)
          if (Array.isArray(msgs) && msgs.length > 0) {
            await aiApi.importAdviceSession({
              messages: msgs.slice(0, 300).map((m: ChatMsg) => ({
                role: m.role === 'bot' ? 'bot' : 'user',
                text: String(m.text ?? '').slice(0, 8000) || '（空）',
                basis: m.basis ?? null,
                warnings: m.warnings ?? null,
                disclaimer: m.disclaimer ?? null,
                mode: m.mode ?? null,
              })),
            })
          }
        }
        localStorage.setItem(syncKey, '1')
        localStorage.removeItem(storageKey)
        localStorage.removeItem(legacyKey)
      } catch {
        // 迁移失败不阻塞正常使用，下次进入再试
      }
    }

    async function init() {
      setLoading(true)
      setSessions([])
      setCurrentId(null)
      try {
        await migrateLocal()
        const list = await aiApi.adviceSessions()
        if (cancelled) return
        const mapped = list.map(toSession)
        setSessions(mapped)
        if (mapped.length > 0) {
          setCurrentId(mapped[0].id)
          await loadDetail(mapped[0].id)
        }
      } catch (err) {
        if (!cancelled) {
          toast(isApiError(err) ? err.message : '历史记录加载失败', 'error')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void init()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id])

  const current = sessions.find((s) => s.id === currentId)
  const chat = current?.messages ?? []

  useEffect(() => {
    if (chatBoxRef.current) chatBoxRef.current.scrollTop = chatBoxRef.current.scrollHeight
  }, [chat, adviceBusy])

  function createSession() {
    // 不预先建空会话：首次提问时由后端创建并回填标题
    setCurrentId(null)
    setQuestion('')
    setSidebarOpen(false)
  }

  function selectSession(id: number) {
    setCurrentId(id)
    setSidebarOpen(false)
    if (!sessions.find((s) => s.id === id)?.messages.length) {
      loadDetail(id).catch(() => toast('对话内容加载失败', 'error'))
    }
  }

  async function deleteSession(id: number) {
    try {
      await aiApi.deleteAdviceSession(id)
      const rest = sessions.filter((s) => s.id !== id)
      setSessions(rest)
      if (id === currentId) {
        const next = rest[0] ?? null
        setCurrentId(next?.id ?? null)
        if (next) await loadDetail(next.id)
      }
      toast('对话已删除', 'success')
    } catch (err) {
      toast(isApiError(err) ? err.message : '删除失败', 'error')
    }
  }

  async function askAdvice(preset?: string) {
    const q = (preset ?? question).trim()
    if (!q || adviceBusy) return
    const targetId = currentId
    setQuestion('')

    const userMsg: ChatMsg = { role: 'user', text: q, at: Date.now() }
    if (targetId != null) {
      setSessions((prev) => prev.map((s) => (s.id === targetId
        ? { ...s, messages: [...s.messages, userMsg], updatedAt: Date.now() }
        : s)))
    }

    setAdviceBusy(true)
    try {
      const r: AdviceOut = await aiApi.advice(q, targetId ?? undefined)
      const botMsg: ChatMsg = {
        role: 'bot', text: r.answer, basis: r.basis, warnings: r.warnings,
        disclaimer: r.disclaimer, mode: r.mode, at: Date.now(),
      }
      if (targetId != null) {
        setSessions((prev) => prev.map((s) => (s.id === r.session_id
          ? {
              ...s, title: r.session_title,
              messages: [...s.messages, botMsg], updatedAt: Date.now(),
            }
          : s)))
      } else {
        const created: ChatSession = {
          id: r.session_id, title: r.session_title, messages: [userMsg, botMsg],
          createdAt: Date.now(), updatedAt: Date.now(),
        }
        setSessions((prev) => [created, ...prev])
        setCurrentId(r.session_id)
      }
    } catch (err) {
      const text = isApiError(err) ? err.message : '回答失败，请稍后重试'
      if (targetId != null) {
        setSessions((prev) => prev.map((s) => (s.id === targetId
          ? { ...s, messages: [...s.messages, { role: 'bot', text }] }
          : s)))
      }
      toast(text, 'error')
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
        onSelect={selectSession}
        onCreate={createSession}
        onDelete={(id) => void deleteSession(id)}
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
        {loading ? (
          <Loading />
        ) : (
          <>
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
                    {m.at && <div className="chat-msg-time">{msgTime(m.at)}</div>}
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
          </>
        )}
      </Card>
    </div>
  )
}
