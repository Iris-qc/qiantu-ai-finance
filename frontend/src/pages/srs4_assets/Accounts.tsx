import { useCallback, useEffect, useState } from 'react'
import { accountApi } from '../../api/endpoints'
import type { AccountKind, AccountOut, TransferOut } from '../../api/types'
import { useProfile } from '../../auth/ProfileContext'
import type { IconName } from '../../components/Icon'
import { Icon } from '../../components/Icon'
import { Card, Empty, ErrorBox, Field, Loading, Modal, Stat } from '../../components/ui'
import { centsToYuan, yuanToCents } from '../../utils/money'

// 固定账户类型，顺序与参考图一致；旧类型仅用于历史数据显示
const KINDS: { kind: AccountKind; label: string; hint: string; icon: IconName }[] = [
  { kind: 'cash', label: '现金', hint: '现金账户', icon: 'coins' },
  { kind: 'credit_card', label: '信用卡', hint: '花呗、白条也可记在这里', icon: 'credit-card' },
  { kind: 'debit_card', label: '储蓄卡', hint: '储蓄卡账户', icon: 'credit-card' },
  { kind: 'fund', label: '基金账户', hint: '基金账户', icon: 'trending-up' },
  { kind: 'stock', label: '股票账户', hint: '股票账户', icon: 'chart' },
  { kind: 'investment', label: '一般投资产品', hint: '银行理财等', icon: 'briefcase' },
  { kind: 'virtual', label: '虚拟账户', hint: '支付宝、微信钱包、饭卡、公交卡', icon: 'smartphone' },
  { kind: 'savings', label: '储蓄目标', hint: '为某个目标存钱', icon: 'piggy-bank' },
  { kind: 'other', label: '其他', hint: '其他账户', icon: 'wallet' },
]

const KIND_LABEL: Record<string, string> = {
  cash: '现金', credit_card: '信用卡', debit_card: '储蓄卡', fund: '基金账户',
  stock: '股票账户', investment: '一般投资产品', virtual: '虚拟账户', savings: '储蓄目标',
  other: '其他', bank: '银行卡', alipay: '支付宝', wechat: '微信',
}
const KIND_ICON: Record<string, IconName> = {
  cash: 'coins', credit_card: 'credit-card', debit_card: 'credit-card', fund: 'trending-up',
  stock: 'chart', investment: 'briefcase', virtual: 'smartphone', savings: 'piggy-bank',
  other: 'wallet', bank: 'credit-card', alipay: 'smartphone', wechat: 'smartphone',
}
const KIND_NAME_HINT: Record<string, string> = {
  cash: '例如 日常现金', credit_card: '例如 招行信用卡', debit_card: '例如 招行借记卡',
  fund: '例如 余额宝基金', stock: '例如 华泰证券', investment: '例如 银行理财',
  virtual: '例如 支付宝 / 微信零钱 / 饭卡', savings: '例如 换新手机', other: '例如 自定义账户',
  bank: '例如 招行借记卡', alipay: '例如 支付宝', wechat: '例如 微信零钱',
}

export default function Accounts() {
  const { profile } = useProfile()
  const [accounts, setAccounts] = useState<AccountOut[]>([])
  const [transfers, setTransfers] = useState<TransferOut[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState<number | null>(null)

  const [accountOpen, setAccountOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [acctForm, setAcctForm] = useState({ name: '', kind: 'cash' as AccountKind, initial: '', target: '', deadline: '' })
  const [transferForm, setTransferForm] = useState({ from: '', to: '', amount: '', note: '' })
  const [acctErr, setAcctErr] = useState('')
  const [acctBusy, setAcctBusy] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    setError('')
    Promise.all([accountApi.list(), accountApi.transfers()])
      .then(([acc, tr]) => { setAccounts(acc); setTransfers(tr) })
      .catch((e) => setError(e instanceof Error ? e.message : '加载失败'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    load()
    window.addEventListener('csaifm:data-changed', load)
    return () => window.removeEventListener('csaifm:data-changed', load)
  }, [load])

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
      load()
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
      load()
      window.dispatchEvent(new CustomEvent('csaifm:data-changed'))
    } catch (e) { setAcctErr(e instanceof Error ? e.message : '转账失败') }
    finally { setAcctBusy(false) }
  }

  async function removeAccount(a: AccountOut) {
    if (a.is_default) return
    if (!window.confirm(`确定删除账户「${a.name}」吗？该账户下的账单会保留但不再归属账户。`)) return
    try {
      await accountApi.remove(a.id)
      setExpanded(null)
      load()
      window.dispatchEvent(new CustomEvent('csaifm:data-changed'))
    } catch (e) {
      window.alert(e instanceof Error ? e.message : '删除失败')
    }
  }

  const accountTotal = accounts.reduce((s, a) => s + a.balance_cents, 0)

  return (
    <div>
      <section className="hero account-hero">
        <div className="hero-top">
          <div>
            <div className="hero-label">账户总资产</div>
            <div className="hero-value">¥{centsToYuan(profile?.current_assets_cents ?? accountTotal)}</div>
          </div>
          <span className="hero-pill"><Icon name="shield" size={13} />数据仅本人可见</span>
        </div>
        <div className="flex gap8 mt16">
          <button type="button" className="btn btn-outline" onClick={() => { setAcctErr(''); setTransferOpen(true) }}>
            <Icon name="repeat" size={14} />转账
          </button>
          <button type="button" className="btn btn-primary" onClick={() => { setAcctErr(''); setAccountOpen(true) }}>
            <Icon name="plus" size={14} />加账户
          </button>
        </div>
      </section>

      <div className="grid grid-2 mb16">
        <Stat label="账户数量" icon="wallet" value={`${accounts.length} 个`} sub="含现金与储蓄目标" />
        <Stat label="账户合计" icon="coins" value={`¥${centsToYuan(accountTotal)}`} sub="各账户余额相加" />
      </div>

      <Card title="我的账户" icon="wallet">
        {loading ? <Loading /> : error ? <ErrorBox text={error} onRetry={load} /> : accounts.length === 0 ? (
          <Empty text="还没有账户，点「加账户」创建现金、银行卡等账户" />
        ) : (
          <div className="acct-list">
            {accounts.map((a) => {
              const isOpen = expanded === a.id
              return (
                <div key={a.id} className={`acct-item ${isOpen ? 'open' : ''}`}>
                  <button type="button" className="acct-item-main" onClick={() => setExpanded(isOpen ? null : a.id)}>
                    <span className="acct-item-icon"><Icon name={KIND_ICON[a.kind] ?? 'wallet'} size={19} /></span>
                    <span className="acct-item-info">
                      <span className="acct-item-name">
                        {a.name}
                        {a.is_default && <span className="badge badge-muted small" style={{ marginLeft: 6 }}>默认</span>}
                      </span>
                      <span className="acct-item-kind">{KIND_LABEL[a.kind] ?? a.kind}</span>
                    </span>
                    <span className="acct-item-balance">¥{centsToYuan(a.balance_cents)}</span>
                    <Icon name={isOpen ? 'x' : 'chevron-right'} size={15} />
                  </button>
                  {isOpen && (
                    <div className="acct-item-detail">
                      <div className="acct-detail-row"><span>类型</span><span>{KIND_LABEL[a.kind] ?? a.kind}</span></div>
                      <div className="acct-detail-row"><span>初始余额</span><span>¥{centsToYuan(a.initial_cents)}</span></div>
                      <div className="acct-detail-row"><span>当前余额</span><span>¥{centsToYuan(a.balance_cents)}</span></div>
                      {a.kind === 'savings' && a.target_cents != null && a.target_cents > 0 && (
                        <div className="acct-detail-row"><span>目标金额</span><span>¥{centsToYuan(a.target_cents)}</span></div>
                      )}
                      {a.deadline && <div className="acct-detail-row"><span>截止日期</span><span>{a.deadline}</span></div>}
                      {a.note && <div className="acct-detail-row"><span>备注</span><span>{a.note}</span></div>}
                      {!a.is_default && (
                        <div className="acct-detail-actions">
                          <button type="button" className="btn-inline danger" onClick={() => void removeAccount(a)}>
                            <Icon name="trash" size={13} />删除账户
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {transfers.length > 0 && (
        <Card title="最近转账" icon="repeat">
          <div className="asset-transfer-log">
            {transfers.slice(0, 10).map((t) => (
              <div key={t.id} className="asset-transfer-row">
                <span>{t.from_name} → {t.to_name}</span>
                <span>¥{centsToYuan(t.amount_cents)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 添加账户 */}
      <Modal open={accountOpen} title="添加账户" onClose={() => setAccountOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setAccountOpen(false)} disabled={acctBusy}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void saveAccount()} disabled={acctBusy}>
              {acctBusy ? '保存中…' : '添加'}
            </button>
          </>
        }>
        <Field label="账户类型" required>
          <div className="kind-grid">
            {KINDS.map((k) => (
              <button type="button" key={k.kind}
                      className={`kind-option ${acctForm.kind === k.kind ? 'active' : ''}`}
                      onClick={() => setAcctForm({ ...acctForm, kind: k.kind })}>
                <Icon name={k.icon} size={18} />
                <span>{k.label}</span>
              </button>
            ))}
          </div>
          <p className="form-hint">{KINDS.find((k) => k.kind === acctForm.kind)?.hint}</p>
        </Field>
        <Field label="账户名称" required>
          <input className="input" value={acctForm.name} maxLength={40}
                 onChange={(e) => setAcctForm({ ...acctForm, name: e.target.value })}
                 placeholder={KIND_NAME_HINT[acctForm.kind] ?? '例如 自定义账户'} />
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
