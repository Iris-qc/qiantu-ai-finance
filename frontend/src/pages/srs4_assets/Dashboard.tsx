import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { accountApi, analyticsApi, billApi, budgetApi, notificationApi } from '../../api/endpoints'
import type { AccountKind, AccountOut, BudgetOverviewOut, ProfileOut, SummaryOut, TransferOut } from '../../api/types'
import type { IconName } from '../../components/Icon'
import { useProfile } from '../../auth/ProfileContext'
import { Card, DirectionMoney, Empty, ErrorBox, Field, Loading, Modal, Money, ProgressBar, Stat } from '../../components/ui'
import { Icon, billIcon } from '../../components/Icon'
import { centsToYuan, formatDateTime, thisMonth, todayStr, yuanToCents } from '../../utils/money'
import { monthLabel } from '../../utils/date'

export default function Dashboard() {
  const { profile, loading, error, refresh } = useProfile()
  const navigate = useNavigate()
  const [summary, setSummary] = useState<SummaryOut | null>(null)
  const [budget, setBudget] = useState<BudgetOverviewOut | null>(null)
  const [recent, setRecent] = useState<Awaited<ReturnType<typeof billApi.list>> | null>(null)
  const [unread, setUnread] = useState(0)
  const [listErr, setListErr] = useState('')
  const [accounts, setAccounts] = useState<AccountOut[]>([])
  const [transfers, setTransfers] = useState<TransferOut[]>([])
  const [accountOpen, setAccountOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [acctForm, setAcctForm] = useState({ name: '', kind: 'cash' as AccountKind, initial: '', target: '', deadline: '' })
  const [transferForm, setTransferForm] = useState({ from: '', to: '', amount: '', note: '' })
  const [acctErr, setAcctErr] = useState('')
  const [acctBusy, setAcctBusy] = useState(false)

  useEffect(() => {
    const month = thisMonth()
    const start = `${month}-01`
    let cancelled = false
    const load = () => {
      Promise.all([
        analyticsApi.summary(start, todayStr()),
        budgetApi.overview(month),
        billApi.list({ page: 1, page_size: 5 }),
        notificationApi.list(),
        accountApi.list(),
        accountApi.transfers(),
      ])
        .then(([s, b, r, n, acc, tr]) => {
          if (cancelled) return
          setSummary(s)
          setBudget(b)
          setRecent(r)
          setUnread(n.unread_count)
          setAccounts(acc)
          setTransfers(tr)
          setListErr('')
        })
        .catch((e) => { if (!cancelled) setListErr(e instanceof Error ? e.message : '加载失败') })
    }
    load()
    // 账单变动后同步刷新，无需退出重进
    window.addEventListener('csaifm:data-changed', load)
    return () => {
      cancelled = true
      window.removeEventListener('csaifm:data-changed', load)
    }
  }, [])

  const KIND_LABEL: Record<AccountKind, string> = {
    cash: '现金', bank: '银行卡', alipay: '支付宝', wechat: '微信', savings: '储蓄目标', other: '其他',
  }
  const KIND_ICON: Record<AccountKind, IconName> = {
    cash: 'coins', bank: 'credit-card', alipay: 'wallet', wechat: 'message-circle', savings: 'piggy-bank', other: 'wallet',
  }
  const groups: { kind: AccountKind; label: string; items: AccountOut[] }[] = (
    ['cash', 'bank', 'alipay', 'wechat', 'savings', 'other'] as AccountKind[]
  ).map((kind) => ({ kind, label: KIND_LABEL[kind], items: accounts.filter((a) => a.kind === kind) }))
    .filter((g) => g.items.length > 0)

  function reloadAccounts() {
    Promise.all([accountApi.list(), accountApi.transfers()])
      .then(([acc, tr]) => { setAccounts(acc); setTransfers(tr) })
      .catch(() => undefined)
  }

  async function saveAccount() {
    setAcctErr('')
    if (!acctForm.name.trim()) { setAcctErr('请输入账户名称'); return }
    const initial = yuanToCents(acctForm.initial)
    if (initial === null || initial < 0) { setAcctErr('初始余额格式不正确'); return }
    setAcctBusy(true)
    try {
      await accountApi.create({
        name: acctForm.name.trim(),
        kind: acctForm.kind,
        initial_cents: initial,
        target_cents: acctForm.kind === 'savings' && acctForm.target ? yuanToCents(acctForm.target) : null,
        deadline: acctForm.kind === 'savings' && acctForm.deadline ? acctForm.deadline : null,
      })
      setAccountOpen(false)
      setAcctForm({ name: '', kind: 'cash', initial: '', target: '', deadline: '' })
      reloadAccounts()
    } catch (e) { setAcctErr(e instanceof Error ? e.message : '添加失败') }
    finally { setAcctBusy(false) }
  }

  async function doTransfer() {
    setAcctErr('')
    const from = Number(transferForm.from)
    const to = Number(transferForm.to)
    const amount = yuanToCents(transferForm.amount)
    if (!from || !to || from === to) { setAcctErr('请选择转出和转入账户'); return }
    if (amount === null || amount <= 0) { setAcctErr('请输入正确的金额'); return }
    setAcctBusy(true)
    try {
      await accountApi.transfer({ from_account_id: from, to_account_id: to, amount_cents: amount, note: transferForm.note || undefined })
      setTransferOpen(false)
      setTransferForm({ from: '', to: '', amount: '', note: '' })
      reloadAccounts()
    } catch (e) { setAcctErr(e instanceof Error ? e.message : '转账失败') }
    finally { setAcctBusy(false) }
  }

  async function removeAccount(a: AccountOut) {
    if (a.is_default) return
    if (!window.confirm(`确定删除账户「${a.name}」吗？该账户下的账单会保留但不再归属账户。`)) return
    try {
      await accountApi.remove(a.id)
      reloadAccounts()
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '删除失败')
    }
  }

  if (loading) return <Loading />
  if (error) return <ErrorBox text={error} onRetry={() => void refresh()} />
  const p = profile as ProfileOut

  const totalBudget = budget?.items.find((b) => b.scope === 'total')
  const f = budget?.forecast
  const ringTone = totalBudget?.status === 'exceeded'
    ? 'ring-danger'
    : totalBudget?.status === 'approaching' ? 'ring-warning' : 'ring-success'

  return (
    <div>
      {/* 资产横幅 */}
      <section className="hero">
        <div className="hero-top">
          <div>
            <div className="hero-label">当前总资产</div>
            <div className="hero-value">¥{centsToYuan(p.current_assets_cents)}</div>
          </div>
          <span className="hero-pill">
            <Icon name="shield" size={13} />
            数据仅本人可见
          </span>
        </div>
        <div className="hero-grid">
          <div className="hero-item">
            <span className="hero-item-icon"><Icon name="clock" size={17} /></span>
            <div>
              <div className="l">距离下次生活费</div>
              <div className="v">{p.days_to_next_allowance} 天</div>
            </div>
          </div>
          <div className="hero-item">
            <span className="hero-item-icon"><Icon name="calendar" size={17} /></span>
            <div>
              <div className="l">发放日</div>
              <div className="v">{p.next_allowance_date}</div>
            </div>
          </div>
          <div className="hero-item">
            <span className="hero-item-icon"><Icon name="piggy-bank" size={17} /></span>
            <div>
              <div className="l">建议每日支出</div>
              <div className="v">≤ ¥{centsToYuan(p.suggested_daily_cents)}</div>
            </div>
          </div>
        </div>
      </section>

      {/* 资产构成 */}
      <Card
        title="资产构成"
        icon="wallet"
        extra={
          <div className="flex gap8">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => { setAcctErr(''); setTransferOpen(true) }}>
              <Icon name="repeat" size={13} />转账
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => { setAcctErr(''); setAccountOpen(true) }}>
              <Icon name="plus" size={13} />加账户
            </button>
          </div>
        }
      >
        {groups.length === 0 ? (
          <Empty text="还没有资产账户，点「加账户」创建现金、银行卡等账户" />
        ) : (
          <div className="asset-groups">
            {groups.map((g) => (
              <div key={g.kind} className="asset-group">
                <div className="asset-group-head">
                  <span><Icon name={KIND_ICON[g.kind]} size={14} />{g.label}</span>
                  <span className="strong">¥{centsToYuan(g.items.reduce((s, a) => s + a.balance_cents, 0))}</span>
                </div>
                {g.items.map((a) => (
                  <div key={a.id} className="asset-account-row">
                    <span className="asset-account-name">
                      {a.name}
                      {a.is_default && <span className="badge badge-muted small" style={{ marginLeft: 6 }}>默认</span>}
                    </span>
                    <span className="asset-account-balance">¥{centsToYuan(a.balance_cents)}</span>
                    {a.kind === 'savings' && a.target_cents != null && a.target_cents > 0 && (
                      <span className="small muted">目标 ¥{centsToYuan(a.target_cents)}</span>
                    )}
                    {!a.is_default && (
                      <button type="button" className="btn-inline danger" onClick={() => void removeAccount(a)}>
                        <Icon name="trash" size={12} />删
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        {transfers.length > 0 && (
          <div className="asset-transfer-log">
            <div className="small muted mb8">最近转账</div>
            {transfers.slice(0, 5).map((t) => (
              <div key={t.id} className="asset-transfer-row">
                <span>{t.from_name} → {t.to_name}</span>
                <span>¥{centsToYuan(t.amount_cents)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {unread > 0 && (
        <button type="button" className="notice-banner" onClick={() => navigate('/notifications')}>
          <Icon name="bell" size={17} />
          <span className="grow">你有 {unread} 条未读提醒，点击查看预算与消费异常</span>
          <Icon name="chevron-right" size={16} />
        </button>
      )}

      {/* 快捷操作 */}
      <div className="quick-actions">
        <button type="button" className="quick-action primary" onClick={() => navigate('/bills?new=1')}>
          <span className="quick-icon"><Icon name="plus" size={19} /></span>
          <span>
            <strong>记一笔</strong>
            <small>记录收入或支出</small>
          </span>
        </button>
        <button type="button" className="quick-action" onClick={() => navigate('/bills#ai-bookkeeping')}>
          <span className="quick-icon"><Icon name="sparkles" size={19} /></span>
          <span>
            <strong>AI 智能记账</strong>
            <small>一句话生成账单</small>
          </span>
        </button>
        <button type="button" className="quick-action" onClick={() => navigate('/budgets')}>
          <span className="quick-icon"><Icon name="wallet" size={19} /></span>
          <span>
            <strong>预算管理</strong>
            <small>查看本月预算进度</small>
          </span>
        </button>
        <button type="button" className="quick-action" onClick={() => navigate('/reports')}>
          <span className="quick-icon"><Icon name="file-text" size={19} /></span>
          <span>
            <strong>生成报告</strong>
            <small>月度 / 学期 / 自定义</small>
          </span>
        </button>
      </div>

      {/* 本月收支 */}
      <div className="grid grid-2 mb16">
        <Stat label={`本月收入（${monthLabel(thisMonth())}）`} tone="in"
              icon="trending-up"
              value={summary ? <Money cents={summary.income_cents} /> : '—'}
              sub={summary && summary.prev_income_cents !== null && summary.prev_income_cents !== undefined
                ? `上期 ¥${centsToYuan(summary.prev_income_cents)}` : '上月数据不足或暂无'} />
        <Stat label="本月支出" tone="out"
              icon="trending-down"
              value={summary ? <Money cents={summary.expense_cents} /> : '—'}
              sub={summary && summary.prev_expense_cents !== null && summary.prev_expense_cents !== undefined
                ? `上期 ¥${centsToYuan(summary.prev_expense_cents)}` : '上月数据不足或暂无'} />
      </div>

      {/* 预算进度 */}
      <Card title="本月总预算" icon="wallet" extra={<Link to="/budgets" className="small">预算管理 →</Link>}>
        {budget === null ? (
          <p className="muted small">加载中…</p>
        ) : totalBudget ? (
          <>
            <div className="budget-summary">
              <div
                className={`budget-ring ${ringTone}`}
                style={{ '--pct': `${Math.min(totalBudget.usage_percent, 100)}%` } as CSSProperties}
              >
                <div className="budget-ring-inner">
                  <strong>{totalBudget.usage_percent}%</strong>
                  <span>已使用</span>
                </div>
              </div>
              <div className="budget-summary-main">
                <div className="flex-between mb8">
                  <span className="muted small">
                    已用 <Money cents={totalBudget.spent_cents} /> / <Money cents={totalBudget.amount_cents} />
                  </span>
                  <span className={`badge ${totalBudget.status === 'exceeded' ? 'badge-danger' : totalBudget.status === 'approaching' ? 'badge-warning' : 'badge-success'}`}>
                    {totalBudget.status === 'exceeded' ? '已超支' : totalBudget.status === 'approaching' ? '接近上限' : '正常'}
                  </span>
                </div>
                <ProgressBar percent={totalBudget.usage_percent} status={totalBudget.status} height={10} />
                {f && (
                  f.insufficient_data ? (
                    <p className="small muted mt8">{f.notice ?? '数据不足，暂无法预测月底支出'}</p>
                  ) : (
                    <p className="small muted mt8">
                      月底预测：约 <span className="strong">¥{centsToYuan(f.predicted_cents)}</span>
                      {' '}· 风险：<span className={`strong ${f.risk === 'high' ? 'risk-high' : f.risk === 'potential' ? 'risk-potential' : ''}`}>{f.risk_label}</span>
                    </p>
                  )
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex-between">
            <p className="muted small">本月还未设置总预算</p>
            <Link to="/budgets" className="btn btn-outline btn-sm">去设置</Link>
          </div>
        )}
      </Card>

      {/* 最近账单 */}
      <Card title="最近账单" icon="receipt" extra={<Link to="/bills" className="small">全部账单 →</Link>}>
        {listErr ? (
          <ErrorBox text={listErr} onRetry={() => window.location.reload()} />
        ) : recent === null ? (
          <Loading />
        ) : recent.items.length === 0 ? (
          <Empty text="还没有账单，点击上方「记一笔」开始记账">
            <button className="btn btn-primary btn-sm" onClick={() => navigate('/bills?new=1')}>记第一笔</button>
          </Empty>
        ) : (
          <div className="list">
            {recent.items.map((b) => (
              <div key={b.id} className="bill-row">
                <div className={`bill-icon ${b.bill_type}`}>
                  <Icon name={billIcon(b.bill_type, b.category_name)} size={19} />
                </div>
                <div className="bill-main">
                  <div className="bill-name">{b.category_name}</div>
                  <div className="bill-sub">{formatDateTime(b.occurred_at)}{b.note ? ` · ${b.note}` : ''}</div>
                </div>
                <DirectionMoney cents={b.amount_cents} type={b.bill_type} className="bill-amount" />
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* 添加账户 */}
      <Modal open={accountOpen} title="添加资产账户" onClose={() => setAccountOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setAccountOpen(false)} disabled={acctBusy}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void saveAccount()} disabled={acctBusy}>
              {acctBusy ? '保存中…' : '添加'}
            </button>
          </>
        }>
        <Field label="账户类型" required>
          <select className="select" value={acctForm.kind}
                  onChange={(e) => setAcctForm({ ...acctForm, kind: e.target.value as AccountKind })}>
            {(Object.keys(KIND_LABEL) as AccountKind[]).map((k) => (
              <option key={k} value={k}>{KIND_LABEL[k]}</option>
            ))}
          </select>
        </Field>
        <Field label="账户名称" required>
          <input className="input" value={acctForm.name} maxLength={40}
                 onChange={(e) => setAcctForm({ ...acctForm, name: e.target.value })}
                 placeholder={acctForm.kind === 'savings' ? '例如 换新手机' : '例如 招行借记卡'} />
        </Field>
        <Field label="当前余额（元）">
          <input className="input" inputMode="decimal" value={acctForm.initial}
                 onChange={(e) => setAcctForm({ ...acctForm, initial: e.target.value })} placeholder="0.00" />
        </Field>
        {acctForm.kind === 'savings' && (
          <>
            <Field label="目标金额（元）">
              <input className="input" inputMode="decimal" value={acctForm.target}
                     onChange={(e) => setAcctForm({ ...acctForm, target: e.target.value })} placeholder="例如 3000" />
            </Field>
            <Field label="截止日期">
              <input className="input" type="date" value={acctForm.deadline}
                     onChange={(e) => setAcctForm({ ...acctForm, deadline: e.target.value })} />
            </Field>
          </>
        )}
        {acctErr && <div className="form-error">{acctErr}</div>}
      </Modal>

      {/* 转账 */}
      <Modal open={transferOpen} title="账户间转账" onClose={() => setTransferOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setTransferOpen(false)} disabled={acctBusy}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void doTransfer()} disabled={acctBusy}>
              {acctBusy ? '处理中…' : '确认转账'}
            </button>
          </>
        }>
        <Field label="转出账户" required>
          <select className="select" value={transferForm.from}
                  onChange={(e) => setTransferForm({ ...transferForm, from: e.target.value })}>
            <option value="">请选择</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}（¥{centsToYuan(a.balance_cents)}）</option>)}
          </select>
        </Field>
        <Field label="转入账户" required>
          <select className="select" value={transferForm.to}
                  onChange={(e) => setTransferForm({ ...transferForm, to: e.target.value })}>
            <option value="">请选择</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="金额（元）" required>
          <input className="input" inputMode="decimal" value={transferForm.amount}
                 onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })} placeholder="例如 200" />
        </Field>
        <Field label="备注（选填）">
          <input className="input" value={transferForm.note} maxLength={200}
                 onChange={(e) => setTransferForm({ ...transferForm, note: e.target.value })} placeholder="例如 存入目标" />
        </Field>
        {acctErr && <div className="form-error">{acctErr}</div>}
      </Modal>
    </div>
  )
}
