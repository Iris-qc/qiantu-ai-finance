import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { accountApi, billApi, categoryApi, profileApi } from '../../api/endpoints'
import type { AccountOut, BillListOut, BillOut, BillType, CategoryOut } from '../../api/types'
import { isApiError } from '../../api/client'
import { useToast } from '../../components/Toast'
import { useProfile } from '../../auth/ProfileContext'
import { Icon, billIcon } from '../../components/Icon'
import AiBookkeeping from './AiBookkeeping'
import {
  Card, ConfirmDialog, DirectionMoney, Empty, ErrorBox, Field, Loading, Modal,
} from '../../components/ui'
import {
  centsToYuan, formatDateTime, isoToLocalInput, localInputToIso, sanitizeYuanInput, yuanToCents,
} from '../../utils/money'

interface FormState {
  bill_type: 'income' | 'expense'
  amount: string
  category_id: string
  account_id: string
  occurred_at: string
  note: string
}

const EMPTY_FORM: FormState = { bill_type: 'expense', amount: '', category_id: '', account_id: '', occurred_at: '', note: '' }

function lastDayOfMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(y, m, 0).getDate().toString().padStart(2, '0')
}

export default function Bills() {
  const [params, setParams] = useSearchParams()
  const { toast } = useToast()
  const { profile } = useProfile()

  const [categories, setCategories] = useState<CategoryOut[]>([])
  const [accounts, setAccounts] = useState<AccountOut[]>([])
  const [data, setData] = useState<BillListOut | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [typeFilter, setTypeFilter] = useState<string>(params.get('type') || '')
  const [monthFilter, setMonthFilter] = useState<string>('')
  const [dateStart, setDateStart] = useState<string>('')
  const [dateEnd, setDateEnd] = useState<string>('')
  const [catFilter, setCatFilter] = useState<string>('')
  const [keyword, setKeyword] = useState('')
  const [draftKeyword, setDraftKeyword] = useState('')
  const [page, setPage] = useState(1)
  // 筛选变更后滚到列表，翻页和首次加载不滚
  const scrollToListRef = useRef(false)
  const listRef = useRef<HTMLDivElement>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<BillOut | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [formErr, setFormErr] = useState('')
  const [formBusy, setFormBusy] = useState(false)
  const [deleting, setDeleting] = useState<BillOut | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [viewing, setViewing] = useState<BillOut | null>(null)

  const loadCategories = useCallback(() => {
    categoryApi.list().then(setCategories).catch(() => setCategories([]))
    accountApi.list().then(setAccounts).catch(() => setAccounts([]))
  }, [])

  const load = useCallback(() => {
    setLoading(true)
    setError('')
    const q: Record<string, string | number> = { page, page_size: 10 }
    if (typeFilter) q.bill_type = typeFilter
    if (dateStart || dateEnd) {
      // 日期范围优先：可只填一端，也可两端都填
      if (dateStart) q.start = dateStart
      if (dateEnd) q.end = dateEnd
    } else if (monthFilter) {
      q.start = `${monthFilter}-01`
      q.end = `${monthFilter}-${lastDayOfMonth(monthFilter)}`
    }
    if (catFilter) q.category_id = Number(catFilter)
    if (keyword.trim()) q.keyword = keyword.trim()
    billApi.list(q)
      .then((res) => {
        setData(res)
        if (scrollToListRef.current) {
          scrollToListRef.current = false
          setTimeout(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : '加载账单失败'))
      .finally(() => setLoading(false))
  }, [page, typeFilter, monthFilter, dateStart, dateEnd, catFilter, keyword])

  useEffect(() => { loadCategories() }, [loadCategories])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    // 首页/快捷入口 ?new=1 直接打开记账弹窗；提醒入口 ?allowance=1 预填生活费
    const billParam = params.get('bill')
    if (billParam) {
      // 首页最近账单点开详情：优先从已加载列表取，取不到再按 id 请求
      const found = data?.items.find((b) => b.id === Number(billParam))
      if (found) {
        setViewing(found)
      } else {
        billApi.get(Number(billParam)).then(setViewing).catch(() => undefined)
      }
      setParams({}, { replace: true })
    } else if (params.get('allowance')) {
      // 主动拉最新分类与档案再预填，避免闭包里 state 还没就绪导致分类/金额为空
      void openAllowance()
      setParams({}, { replace: true })
    } else if (params.get('new')) {
      openCreate()
      setParams({}, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  useEffect(() => {
    // 锚点滚动：#ai-bookkeeping 到 AI 记账板块，#bill-list 到账单列表
    const hash = location.hash
    if (hash === '#ai-bookkeeping' || hash === '#bill-list') {
      const t = setTimeout(() => {
        document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        // 清掉锚点，避免刷新或再次进入时重复滚动
        window.history.replaceState(null, '', window.location.pathname + window.location.search)
      }, 120)
      return () => clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.hash])

  const expCats = useMemo(() => categories.filter((c) => c.kind === 'expense'), [categories])
  const incCats = useMemo(() => categories.filter((c) => c.kind === 'income'), [categories])
  const totalPages = data ? Math.max(Math.ceil(data.total / data.page_size), 1) : 1

  const defaultAccountId = accounts.find((a) => a.is_default)?.id ?? accounts[0]?.id ?? ''

  function openCreate() {
    setEditing(null)
    setForm({ ...EMPTY_FORM, account_id: defaultAccountId ? String(defaultAccountId) : '' })
    setFormErr('')
    setFormOpen(true)
  }

  async function openAllowance() {
    // 一键预填生活费收入草稿：金额取设置里的每月生活费，分类取「生活费」收入分类。
    // 页面刚打开时 categories/profile 可能还没加载完，这里主动各拉一次，避免预填为空。
    let freshCats: CategoryOut[] = categories
    let freshProfile = profile
    try {
      freshCats = await categoryApi.list()
    } catch { /* 用已加载的分类兜底 */ }
    if (!freshProfile) {
      try {
        freshProfile = await profileApi.get()
      } catch { /* 金额留空兜底 */ }
    }
    const cat = freshCats.find((c) => c.kind === 'income' && c.name === '生活费')
    const amount = freshProfile && freshProfile.allowance_cents > 0
      ? centsToYuan(freshProfile.allowance_cents) : ''
    setEditing(null)
    setForm({
      bill_type: 'income',
      amount,
      category_id: cat ? String(cat.id) : '',
      account_id: defaultAccountId ? String(defaultAccountId) : '',
      occurred_at: isoToLocalInput(new Date().toISOString()),
      note: '生活费',
    })
    setFormErr('')
    setFormOpen(true)
    if (!cat) toast('未找到「生活费」收入分类，请在弹窗里手动选择', 'info')
  }

  function openDetail(b: BillOut) {
    setViewing(b)
  }

  function openEdit(b: BillOut) {
    setViewing(null)
    setEditing(b)
    setForm({
      bill_type: b.bill_type === 'adjustment' ? 'expense' : b.bill_type,
      amount: (b.amount_cents / 100).toString(),
      category_id: b.category_id ? String(b.category_id) : '',
      account_id: b.account_id ? String(b.account_id) : '',
      occurred_at: isoToLocalInput(b.occurred_at),
      note: b.note ?? '',
    })
    setFormErr('')
    setFormOpen(true)
  }

  async function submitForm(e: FormEvent) {
    e.preventDefault()
    setFormErr('')
    const cents = yuanToCents(form.amount)
    if (cents === null || cents <= 0) {
      setFormErr('请输入正确的金额（元，最多两位小数，大于 0）')
      return
    }
    const catId = Number(form.category_id)
    if (!catId) {
      setFormErr('请选择分类')
      return
    }
    const payload = {
      bill_type: form.bill_type,
      amount_cents: cents,
      category_id: catId,
      account_id: form.account_id ? Number(form.account_id) : null,
      occurred_at: form.occurred_at ? localInputToIso(form.occurred_at) : null,
      note: form.note.trim() || null,
    }
    setFormBusy(true)
    try {
      if (editing) {
        await billApi.update(editing.id, payload)
        toast('账单已更新', 'success')
      } else {
        await billApi.create(payload)
        toast('记账成功', 'success')
      }
      setFormOpen(false)
      window.dispatchEvent(new CustomEvent('csaifm:refresh-notifs'))
      load()
    } catch (err) {
      setFormErr(isApiError(err) ? err.message : '保存失败，请稍后重试')
    } finally {
      setFormBusy(false)
    }
  }

  async function doDelete() {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      await billApi.remove(deleting.id)
      toast('账单已删除（资产与预算已联动重算）', 'success')
      setDeleting(null)
      window.dispatchEvent(new CustomEvent('csaifm:refresh-notifs'))
      load()
    } catch (err) {
      toast(isApiError(err) ? err.message : '删除失败', 'error')
    } finally {
      setDeleteBusy(false)
    }
  }

  // 筛选条件变化：只重新加载，不滚动（筛选区已挪进账单列表）
  function applyFilter(change: () => void) {
    change()
    setPage(1)
  }

  // 只有点「筛选」按钮才滚到账单列表
  function scrollToList() {
    scrollToListRef.current = true
  }

  function changeMonth(value: string) {
    applyFilter(() => { setMonthFilter(value); setDateStart(''); setDateEnd('') })
  }

  function changeDate(which: 'start' | 'end', value: string) {
    applyFilter(() => {
      if (which === 'start') setDateStart(value)
      else setDateEnd(value)
      setMonthFilter('')
    })
  }

  function clearDateRange() {
    applyFilter(() => { setDateStart(''); setDateEnd('') })
  }

  function resetFilters() {
    applyFilter(() => {
      setTypeFilter('')
      setMonthFilter('')
      setDateStart('')
      setDateEnd('')
      setCatFilter('')
      setKeyword('')
      setDraftKeyword('')
    })
  }

  function applyKeyword() {
    const value = draftKeyword.trim()
    applyFilter(() => { setKeyword(value); setDraftKeyword(value) })
    // 收起输入法：让搜索框失焦
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  const catOptions = typeFilter === 'income' ? incCats : typeFilter === 'expense' ? expCats : categories
  const formCatOptions = form.bill_type === 'income' ? incCats : expCats

  return (
    <div>
      {/* 操作区：筛选控件已挪进账单列表卡片 */}
      <Card>
        <div className="flex gap8 wrap">
          <button className="btn btn-primary" onClick={openCreate}>
            <Icon name="plus" size={16} />
            记一笔
          </button>
          <button className="btn btn-outline" onClick={openAllowance}>
            <Icon name="wallet" size={16} />
            生活费到账
          </button>
        </div>
      </Card>

      {/* AI 智能记账：紧接「记一笔」下方，入账成功后刷新列表 */}
      <div id="ai-bookkeeping">
        <AiBookkeeping onConfirmed={load} />
      </div>

      {/* 列表 */}
      <div id="bill-list" ref={listRef}>
      <Card title={`账单列表${data ? `（共 ${data.total} 笔）` : ''}`} icon="receipt">
        {/* 筛选区：挪进列表卡片，紧挨列表 */}
        <div className="flex gap8 wrap mb16">
          {(['', 'expense', 'income', 'adjustment'] as const).map((t) => (
            <button key={t} className={`chip ${typeFilter === t ? 'active' : ''}`}
                    onClick={() => applyFilter(() => setTypeFilter(t))}>
              {t === 'expense' && <Icon name="trending-down" size={14} />}
              {t === 'income' && <Icon name="trending-up" size={14} />}
              {t === 'adjustment' && <Icon name="scale" size={14} />}
              {t === '' ? '全部' : t === 'expense' ? '支出' : t === 'income' ? '收入' : '校准'}
            </button>
          ))}
        </div>
        <div className="flex gap8 wrap mb16">
          <div className="month-field">
            <Icon name="calendar" size={15} />
            <span className={`month-value ${monthFilter ? '' : 'is-placeholder'}`}>
              {monthFilter ? `${monthFilter.replace('-', ' 年 ')} 月` : '全部月份'}
            </span>
            <input className="month-native" type="month" value={monthFilter}
                   title="选择月份" aria-label="按月份筛选"
                   onChange={(e) => changeMonth(e.target.value)} />
            {monthFilter && (
              <button type="button" className="month-clear" aria-label="清除月份筛选"
                      onClick={() => changeMonth('')}>
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
          <div className={`date-range-field ${dateStart || dateEnd ? 'has-value' : ''}`}>
            <Icon name="calendar" size={15} />
            <input className="date-range-input" type="date" value={dateStart}
                   title="开始日期" aria-label="开始日期"
                   onChange={(e) => changeDate('start', e.target.value)} />
            <span className="date-range-sep">至</span>
            <input className="date-range-input" type="date" value={dateEnd}
                   title="结束日期" aria-label="结束日期"
                   onChange={(e) => changeDate('end', e.target.value)} />
            {(dateStart || dateEnd) && (
              <button type="button" className="month-clear" aria-label="清除日期范围"
                      onClick={clearDateRange}>
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
          <select className="select" style={{ width: 140 }} value={catFilter}
                  onChange={(e) => applyFilter(() => setCatFilter(e.target.value))} aria-label="按分类筛选">
            <option value="">全部分类</option>
            {catOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="search-field">
            <Icon name="search" size={16} />
            <input className="input" value={draftKeyword} placeholder="搜索分类或备注…"
                   onChange={(e) => setDraftKeyword(e.target.value)}
                   onKeyDown={(e) => { if (e.key === 'Enter') applyKeyword() }}
                   onBlur={() => { if (draftKeyword.trim() !== keyword) applyKeyword() }}
                   aria-label="搜索" />
            <button
              type="button"
              className={`btn btn-sm ${keyword ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => { scrollToList(); applyKeyword() }}
            >
              <Icon name="search" size={14} />
              {keyword ? '筛选中' : '筛选'}
            </button>
          </div>
          {(typeFilter || monthFilter || dateStart || dateEnd || catFilter || keyword || draftKeyword) && (
            <button className="btn btn-ghost btn-sm" onClick={resetFilters}>
              <Icon name="x" size={14} />
              清除筛选
            </button>
          )}
        </div>
        {loading ? <Loading /> : error ? <ErrorBox text={error} onRetry={load} /> :
          !data || data.items.length === 0 ? (
            <Empty text={typeFilter || monthFilter || dateStart || dateEnd || catFilter || keyword ? '没有符合筛选条件的账单' : '还没有账单，点击「记一笔」开始记账'}>
              {(typeFilter || monthFilter || dateStart || dateEnd || catFilter || keyword) && (
                <button className="btn btn-outline btn-sm" onClick={resetFilters}>清除筛选</button>
              )}
            </Empty>
          ) : (
            <>
              <div className="table-wrap desktop-only">
                <table className="table">
                  <thead>
                    <tr>
                      <th>时间</th><th>类型</th><th>分类</th><th>备注</th>
                      <th className="num">金额</th><th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((b) => (
                      <tr key={b.id} className="bill-clickable" onClick={() => openDetail(b)}>
                        <td className="small">{formatDateTime(b.occurred_at)}</td>
                        <td>
                          <span className={`badge ${b.bill_type === 'income' ? 'badge-success' : b.bill_type === 'expense' ? 'badge-danger' : 'badge-warning'}`}>
                            {b.bill_type === 'income' ? '收入' : b.bill_type === 'expense' ? '支出' : '校准'}
                          </span>
                        </td>
                        <td>
                          <span className="category-cell">
                            <Icon name={billIcon(b.bill_type, b.category_name)} size={15} />
                            {b.category_name}
                          </span>
                        </td>
                        <td className="muted ellipsis" style={{ maxWidth: 180 }}>{b.note || '—'}</td>
                        <td className="num"><DirectionMoney cents={b.amount_cents} type={b.bill_type} /></td>
                        <td className="bill-actions">
                          {b.bill_type !== 'adjustment' && (
                            <button className="btn-inline" onClick={(e) => { e.stopPropagation(); openEdit(b) }}>
                              <Icon name="edit" size={13} />编辑
                            </button>
                          )}
                          <button className="btn-inline danger" onClick={(e) => { e.stopPropagation(); setDeleting(b) }}>
                            <Icon name="trash" size={13} />删除
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {/* 移动端卡片式列表 */}
              <div className="list mobile-bills">
                {data.items.map((b) => (
                  <div key={b.id} className="bill-row bill-clickable" onClick={() => openDetail(b)}>
                    <div className={`bill-icon ${b.bill_type}`}>
                      <Icon name={billIcon(b.bill_type, b.category_name)} size={19} />
                    </div>
                    <div className="bill-main">
                      <div className="bill-name">
                        {b.category_name}
                        {b.bill_type === 'adjustment' && <span className="badge badge-warning small" style={{ marginLeft: 6 }}>校准</span>}
                      </div>
                      <div className="bill-sub">{formatDateTime(b.occurred_at)}{b.note ? ` · ${b.note}` : ''}</div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <DirectionMoney cents={b.amount_cents} type={b.bill_type} className="bill-amount" />
                      <div className="flex gap8 mt8" style={{ justifyContent: 'flex-end' }}>
                        {b.bill_type !== 'adjustment' && (
                          <button className="btn-inline" onClick={(e) => { e.stopPropagation(); openEdit(b) }}>
                            <Icon name="edit" size={13} />编辑
                          </button>
                        )}
                        <button className="btn-inline danger" onClick={(e) => { e.stopPropagation(); setDeleting(b) }}>
                          <Icon name="trash" size={13} />删除
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {/* 分页 */}
              <div className="flex-between mt16">
                <button className="btn btn-outline btn-sm" disabled={page <= 1}
                        onClick={() => setPage(page - 1)}>
                  <Icon name="chevron-left" size={15} />上一页
                </button>
                <span className="muted small">第 {data.page} / {totalPages} 页</span>
                <button className="btn btn-outline btn-sm" disabled={page >= totalPages}
                        onClick={() => setPage(page + 1)}>
                  下一页<Icon name="chevron-right" size={15} />
                </button>
              </div>
            </>
          )}
      </Card>
      </div>

      {/* 记账/编辑弹窗 */}
      <Modal open={formOpen} title={editing ? '编辑账单' : '记一笔'} onClose={() => setFormOpen(false)}
        footer={
          <>
            <button className="btn btn-outline" onClick={() => setFormOpen(false)} disabled={formBusy}>取消</button>
            <button className="btn btn-primary" onClick={submitForm} disabled={formBusy}>
              {formBusy ? '保存中…' : '保存'}
            </button>
          </>
        }>
        <div className="flex gap8 mb16">
          {(['expense', 'income'] as const).map((t) => (
            <button key={t} className={`chip ${form.bill_type === t ? 'active' : ''}`}
                    onClick={() => setForm({ ...form, bill_type: t, category_id: '' })}>
              <Icon name={t === 'expense' ? 'trending-down' : 'trending-up'} size={14} />
              {t === 'expense' ? '支出' : '收入'}
            </button>
          ))}
        </div>
        <Field label="金额（元）" required>
          <input className="input" inputMode="decimal" value={form.amount}
                 onChange={(e) => setForm({ ...form, amount: sanitizeYuanInput(e.target.value) })}
                 placeholder="例如 25.5" />
        </Field>
        <Field label="分类" required>
          <select className="select" value={form.category_id}
                  onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
            <option value="">请选择分类</option>
            {formCatOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="账户">
          <select className="select" value={form.account_id}
                  onChange={(e) => setForm({ ...form, account_id: e.target.value })}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}（¥{centsToYuan(a.balance_cents)}）</option>)}
          </select>
        </Field>
        <Field label="发生时间（留空为当前时间）">
          <input className="input" type="datetime-local" value={form.occurred_at}
                 onChange={(e) => setForm({ ...form, occurred_at: e.target.value })} />
        </Field>
        <Field label="备注（选填）">
          <input className="input" value={form.note} maxLength={200}
                 onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="最多 200 字" />
        </Field>
        {formErr && <div className="form-error">{formErr}</div>}
      </Modal>

      {/* 账单详情：点条目直接查看，编辑作为独立操作 */}
      <Modal open={!!viewing} title="账单详情" onClose={() => setViewing(null)}
        footer={
          <>
            <button className="btn btn-outline" onClick={() => setViewing(null)}>关闭</button>
            {viewing && viewing.bill_type !== 'adjustment' && (
              <button className="btn btn-primary" onClick={() => openEdit(viewing)}>
                <Icon name="edit" size={14} />编辑
              </button>
            )}
          </>
        }>
        {viewing && (
          <div className="bill-detail">
            <div className="bill-detail-amount">
              <DirectionMoney cents={viewing.amount_cents} type={viewing.bill_type} />
            </div>
            <div className="bill-detail-row">
              <span>类型</span>
              <span className={`badge ${viewing.bill_type === 'income' ? 'badge-success' : viewing.bill_type === 'expense' ? 'badge-danger' : 'badge-warning'}`}>
                {viewing.bill_type === 'income' ? '收入' : viewing.bill_type === 'expense' ? '支出' : '校准'}
              </span>
            </div>
            <div className="bill-detail-row"><span>分类</span><span>{viewing.category_name}</span></div>
            <div className="bill-detail-row"><span>时间</span><span>{formatDateTime(viewing.occurred_at)}</span></div>
            <div className="bill-detail-row"><span>备注</span><span>{viewing.note || '无'}</span></div>
            <div className="bill-detail-row"><span>来源</span><span>{viewing.source === 'manual' ? '手动记账' : viewing.source === 'nlp' ? '自然语言' : viewing.source === 'voice' ? '语音' : viewing.source === 'ocr' ? '拍照识票' : viewing.source}</span></div>
            <div className="bill-detail-row"><span>账户</span><span>{viewing.account_name || '现金'}</span></div>
          </div>
        )}
      </Modal>

      {/* 删除确认 */}
      <ConfirmDialog
        open={!!deleting}
        title="删除账单"
        text={deleting ? `确定删除「${deleting.category_name}」¥${centsToYuan(deleting.amount_cents)} 这笔账单吗？删除后资产与预算将自动重算。` : ''}
        danger
        busy={deleteBusy}
        onConfirm={() => void doDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
