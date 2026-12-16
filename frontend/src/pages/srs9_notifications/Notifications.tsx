import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { notificationApi } from '../../api/endpoints'
import type { NotificationListOut } from '../../api/types'
import { useToast } from '../../components/Toast'
import { Icon } from '../../components/Icon'
import type { IconName } from '../../components/Icon'
import { Card, Empty, ErrorBox, Loading } from '../../components/ui'
import { formatDateTime } from '../../utils/money'

const KIND_LABEL: Record<string, string> = {
  budget: '预算', anomaly: '异常消费', goal: '储蓄目标', allowance: '生活费',
}
const KIND_ICON: Record<string, IconName> = {
  budget: 'wallet', anomaly: 'alert-triangle', goal: 'target', allowance: 'coins',
}
const LEVEL_BADGE: Record<string, string> = {
  info: 'badge-info', warning: 'badge-warning', danger: 'badge-danger',
}
const PAGE_SIZE = 20

export default function Notifications() {
  const { toast } = useToast()
  const navigate = useNavigate()
  const [data, setData] = useState<NotificationListOut | null>(null)
  const [kindFilter, setKindFilter] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(() => {
    setLoading(true)
    setError('')
    notificationApi.list({
      unread_only: unreadOnly || undefined,
      kind: kindFilter || undefined,
      page,
      page_size: PAGE_SIZE,
    })
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : '加载提醒失败'))
      .finally(() => setLoading(false))
  }, [unreadOnly, kindFilter, page])

  useEffect(() => { load() }, [load])

  function toggleUnread() {
    setUnreadOnly(!unreadOnly)
    setPage(1)
  }

  function changeKind(kind: string) {
    setKindFilter(kind)
    setPage(1)
  }

  async function markRead(id: number) {
    try {
      await notificationApi.markRead(id)
      // 只看未读时，当前页可能被清空，回到上一页
      if (unreadOnly && data && data.items.length === 1 && page > 1) setPage(page - 1)
      else load()
      window.dispatchEvent(new CustomEvent('csaifm:refresh-notifs'))
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error')
    }
  }

  async function markAll() {
    try {
      await notificationApi.markAllRead()
      toast('已全部标记为已读', 'success')
      if (page > 1) setPage(1)
      else load()
      window.dispatchEvent(new CustomEvent('csaifm:refresh-notifs'))
    } catch (err) {
      toast(err instanceof Error ? err.message : '操作失败', 'error')
    }
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))

  return (
    <div>
      <Card>
        <div className="flex gap8 wrap flex-between">
          <div className="flex gap8 wrap">
            <button className={`chip ${unreadOnly ? 'active' : ''}`} onClick={toggleUnread}>
              <Icon name="bell" size={13} />
              只看未读
            </button>
            {(['', 'budget', 'anomaly', 'goal', 'allowance'] as const).map((k) => (
              <button key={k} className={`chip ${kindFilter === k ? 'active' : ''}`}
                      onClick={() => changeKind(k)}>
                {k === '' ? '全部' : KIND_LABEL[k]}
              </button>
            ))}
          </div>
          {!!data && data.unread_count > 0 && (
            <button className="btn btn-outline btn-sm" onClick={() => void markAll()}>
              <Icon name="check" size={14} />
              全部标为已读
            </button>
          )}
        </div>
      </Card>

      {loading ? <Loading /> : error ? <ErrorBox text={error} onRetry={load} /> :
        !data || data.items.length === 0 ? (
          <Empty text={unreadOnly ? '没有未读提醒' : '暂无提醒'} />
        ) : (
          <Card title={`提醒列表（${data.unread_count} 条未读 · 共 ${data.total} 条）`} icon="bell">
            <div className="list">
              {data.items.map((n) => {
                const unread = !n.read_at
                return (
                  <div key={n.id} className={`bill-row notification-row ${unread ? 'is-unread' : 'is-read'}`}>
                    <div className={`bill-icon ${n.kind === 'anomaly' ? 'out' : 'adj'}`}>
                      <Icon name={KIND_ICON[n.kind] ?? 'bell'} size={18} />
                    </div>
                    <div className="bill-main">
                      <div className="bill-name">
                        {n.title}
                        <span className={`badge ${LEVEL_BADGE[n.level] ?? 'badge-muted'}`}>
                          {KIND_LABEL[n.kind] ?? n.kind}
                        </span>
                      </div>
                      <div className="bill-sub">{n.content}</div>
                      <div className="bill-sub">{formatDateTime(n.created_at)}</div>
                    </div>
                    <div className="bill-actions">
                      {n.kind === 'allowance' && !n.title.includes('已记账') && (
                        <button className="btn btn-outline btn-sm" onClick={() => {
                          void markRead(n.id)
                          navigate('/bills?allowance=1')
                        }}>
                          <Icon name="wallet" size={13} />去记账
                        </button>
                      )}
                      {n.kind === 'allowance' && n.title.includes('已记账') && n.bill_id && (
                        <button className="btn btn-outline btn-sm" onClick={() => {
                          void markRead(n.id)
                          navigate(`/bills?bill=${n.bill_id}#bill-list`)
                        }}>
                          <Icon name="receipt" size={13} />查看账单
                        </button>
                      )}
                      {unread ? (
                        <button className="btn-inline" onClick={() => void markRead(n.id)}>
                          <Icon name="check" size={13} />标为已读
                        </button>
                      ) : (
                        <span className="small muted">已读</span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            {totalPages > 1 && (
              <div className="flex-between mt16">
                <span className="small muted">第 {page} / {totalPages} 页</span>
                <div className="flex gap8">
                  <button className="btn btn-outline btn-sm" disabled={page <= 1}
                          onClick={() => setPage(page - 1)}>上一页</button>
                  <button className="btn btn-outline btn-sm" disabled={page >= totalPages}
                          onClick={() => setPage(page + 1)}>下一页</button>
                </div>
              </div>
            )}
          </Card>
        )}
    </div>
  )
}
