import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { notificationApi } from '../../api/endpoints'
import type { NotificationListOut } from '../../api/types'
import { useToast } from '../../components/Toast'
import { Icon } from '../../components/Icon'
import type { IconName } from '../../components/Icon'
import { Card, ConfirmDialog, Empty, ErrorBox, Loading } from '../../components/ui'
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
  const [manageMode, setManageMode] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [confirmIds, setConfirmIds] = useState<number[] | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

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

  useEffect(() => { setSelected(new Set()) }, [page, kindFilter, unreadOnly])

  function toggleUnread() {
    setUnreadOnly(!unreadOnly)
    setPage(1)
  }

  function changeKind(kind: string) {
    setKindFilter(kind)
    setPage(1)
  }

  function toggleManage() {
    setManageMode(!manageMode)
    setSelected(new Set())
  }

  function toggleSelect(id: number) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function markRead(id: number) {
    try {
      await notificationApi.markRead(id)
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

  async function doDelete(ids: number[]) {
    setDeleteBusy(true)
    try {
      if (ids.length === 1) await notificationApi.remove(ids[0])
      else await notificationApi.removeBatch(ids)
      toast('已删除提醒', 'success')
      setConfirmIds(null)
      setSelected(new Set())
      if (data && data.items.length <= ids.length && page > 1) setPage(page - 1)
      else load()
      window.dispatchEvent(new CustomEvent('csaifm:refresh-notifs'))
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败', 'error')
    } finally {
      setDeleteBusy(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))
  const allChecked = !!data && data.items.length > 0 && data.items.every((n) => selected.has(n.id))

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
          <div className="flex gap8 wrap">
            {!manageMode && !!data && data.unread_count > 0 && (
              <button className="btn btn-outline btn-sm" onClick={() => void markAll()}>
                <Icon name="check" size={14} />
                全部标为已读
              </button>
            )}
            <button className={`btn btn-sm ${manageMode ? 'btn-primary' : 'btn-outline'}`}
                    onClick={toggleManage}>
              <Icon name={manageMode ? 'check' : 'square'} size={14} />
              {manageMode ? '完成管理' : '批量管理'}
            </button>
          </div>
        </div>
        {manageMode && (
          <div className="flex gap8 wrap flex-between mt16">
            <label className="flex gap8" style={{ alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={allChecked}
                     onChange={() => setSelected(allChecked ? new Set() : new Set(data?.items.map((n) => n.id) ?? []))} />
              <span className="small muted">全选本页</span>
            </label>
            <button className="btn btn-danger btn-sm" disabled={selected.size === 0}
                    onClick={() => setConfirmIds([...selected])}>
              <Icon name="trash" size={14} />
              删除所选（{selected.size}）
            </button>
          </div>
        )}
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
                    {manageMode && (
                      <input type="checkbox" checked={selected.has(n.id)}
                             onChange={() => toggleSelect(n.id)} style={{ marginRight: 8 }} />
                    )}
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
                      {/* 生活费未读那条可去记账；已读（含已记账/历史）灰掉不可点 */}
                      {n.kind === 'allowance' && (
                        <button className="btn btn-outline btn-sm" disabled={!unread}
                                title={unread ? '一键预填生活费' : '已处理'}
                                onClick={() => {
                                  void markRead(n.id)
                                  navigate('/bills?allowance=1')
                                }}>
                          <Icon name="wallet" size={13} />去记账
                        </button>
                      )}
                      {unread ? (
                        <button className="btn-inline" onClick={() => void markRead(n.id)}>
                          <Icon name="check" size={13} />标为已读
                        </button>
                      ) : (
                        <span className="small muted">已读</span>
                      )}
                      <button className="btn-inline" title="删除这条提醒"
                              onClick={() => setConfirmIds([n.id])}>
                        <Icon name="trash" size={13} />删除
                      </button>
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

      {confirmIds !== null && (
        <ConfirmDialog
          open
          title="删除提醒"
          text={`确定删除选中的 ${confirmIds.length} 条提醒吗？删除后不会再出现。`}
          confirmText="删除"
          danger
          busy={deleteBusy}
          onCancel={() => setConfirmIds(null)}
          onConfirm={() => void doDelete(confirmIds)}
        />
      )}
    </div>
  )
}
