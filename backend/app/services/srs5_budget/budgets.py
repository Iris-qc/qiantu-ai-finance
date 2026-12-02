"""预算与超支预测。

口径（与《详细设计说明书》6.2 一致）：
- 预算使用率 = 目标月份该范围已支出 ÷ 预算金额 × 100%（四舍五入取整，禁止浮点）。
- 状态：usage < 阈值 → normal；阈值 ≤ usage ≤ 100% → approaching；> 100% → exceeded。
- 月底预测：预测期末消费 = 已支出 + 日均支出 × 剩余天数；日均支出 = 已支出 ÷ 已过天数。
- 风险：预测 ≤ 预算 → none；预算 < 预测 ≤ 预算×1.2 → potential；预测 > 预算×1.2 → high；
  未设置总预算 → no_budget；当月记账天数不足 3 天 → insufficient_data（predicted/avg 置 0）。
  优先级：no_budget > insufficient_data > 其余三档。
- 提醒去重：同一预算同一状态只有一条提醒，状态回落（低于阈值）即删除。
"""
from dataclasses import dataclass
from datetime import date, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...core.config import get_settings
from ...core.money import cents_to_yuan
from ...core.timeutil import app_tz, local_date, month_start, next_month_start, now
from ...models import Bill, Budget
from ..notify import clear_notification, upsert_notification

RISK_LABELS = {
    "none": "无超支风险",
    "potential": "潜在超支风险",
    "high": "高超支风险",
    "no_budget": "未设置总预算",
    "insufficient_data": "数据不足，暂无法预测",
}

# 判定结果（对应设计 6.2.2.4 的 BudgetUsage；valid=False 表示入参不可用）
@dataclass(frozen=True)
class BudgetUsage:
    spent_cents: int
    usage: int
    status: str
    valid: bool = True


def month_key(d: date) -> str:
    return d.strftime("%Y-%m")


def _percent(numerator: int, denominator: int) -> int:
    """整数百分比，四舍五入（避免浮点误差与 Python 的银行家舍入）。"""
    if denominator <= 0:
        return 0
    return (numerator * 200 + denominator) // (denominator * 2)


def _round_div(numerator: int, denominator: int) -> int:
    """整数除法，四舍五入。"""
    if denominator <= 0:
        return 0
    return (numerator * 2 + denominator) // (denominator * 2)


def _spent_for_scope(db: Session, user_id: int, ms: datetime, budget: Budget) -> int:
    me = next_month_start(ms)
    q = select(func.coalesce(func.sum(Bill.amount_cents), 0)).where(
        Bill.user_id == user_id,
        Bill.bill_type == "expense",
        Bill.occurred_at >= ms,
        Bill.occurred_at < me,
    )
    if budget.scope == "category":
        q = q.where(Bill.category_id == budget.category_id)
    return int(db.execute(q).scalar_one())


def budget_usage(db: Session, user_id: int, ms: datetime, budget: Budget) -> BudgetUsage:
    """按预算自身的范围口径统计目标月份支出，给出使用率与状态。只读。"""
    if budget is None:
        return BudgetUsage(0, 0, "normal", False)
    spent = _spent_for_scope(db, user_id, ms, budget)
    usage = _percent(spent, budget.amount_cents)
    threshold = budget.threshold_percent or get_settings().budget_default_threshold
    if usage > 100:
        status = "exceeded"
    elif usage >= threshold:
        status = "approaching"
    else:
        status = "normal"
    return BudgetUsage(spent, usage, status, True)


def _sync_budget_notification(db: Session, user_id: int, budget: Budget,
                              usage: BudgetUsage) -> None:
    """同步该预算的提醒。

    只为「当月」预算写提醒：历史月份的预算即使重算，也不在提醒中心留下过期的
    超支提示；这是相对设计文档 6.2.2.6.2 的有意收窄，避免历史提醒长期残留。
    """
    if month_key(budget.month_start) != month_key(now().date()):
        return
    key = f"budget:{budget.id}"
    label = "总预算" if budget.scope == "total" else f"「{budget.category_name or '分类'}」分类预算"
    if usage.status == "normal":
        clear_notification(db, user_id, key)
        return

    threshold = budget.threshold_percent or get_settings().budget_default_threshold
    level = "warning" if usage.status == "approaching" else "danger"
    title = "预算即将用尽" if usage.status == "approaching" else "预算已超支"
    content = (f"{label}（{month_key(budget.month_start)}）：额度 {cents_to_yuan(budget.amount_cents)} 元，"
               f"已支出 {cents_to_yuan(usage.spent_cents)} 元，使用率 {usage.usage}%"
               f"（预警阈值 {threshold}%）。")
    upsert_notification(
        db, user_id, kind="budget", level=level, dedup_key=key,
        title=title, content=content,
    )


def sync_budget_for_month(db: Session, user_id: int, month: date) -> None:
    """账单变更后重算该月全部预算并同步提醒。与账单写入处于同一事务。"""
    ms = month_start(month)
    budgets = db.execute(
        select(Budget).where(Budget.user_id == user_id, Budget.month_start == ms.date())
    ).scalars().all()
    for b in budgets:
        usage = budget_usage(db, user_id, ms, b)
        _sync_budget_notification(db, user_id, b, usage)


def _expense_days(db: Session, user_id: int, ms: datetime, me: datetime) -> int:
    """目标月份内有支出记账的自然日数（按业务时区）。"""
    rows = db.execute(
        select(Bill.occurred_at).where(
            Bill.user_id == user_id, Bill.bill_type == "expense",
            Bill.occurred_at >= ms, Bill.occurred_at < me,
        )
    ).scalars().all()
    return len({local_date(x) for x in rows})


def forecast(db: Session, user_id: int, month: date) -> dict:
    """月底超支预测（基于当月已支出与消费速率）。"""
    ms = month_start(month)
    me = next_month_start(month)
    days_total = (me.astimezone(app_tz()).date() - ms.astimezone(app_tz()).date()).days
    spent = int(db.execute(
        select(func.coalesce(func.sum(Bill.amount_cents), 0)).where(
            Bill.user_id == user_id, Bill.bill_type == "expense",
            Bill.occurred_at >= ms, Bill.occurred_at < me,
        )
    ).scalar_one())

    today = now().date()
    if ms.astimezone(app_tz()).date() > today:  # 未来月份
        days_elapsed, days_remaining = 0, days_total
    elif me.astimezone(app_tz()).date() <= today:  # 已过去的月份
        days_elapsed, days_remaining = days_total, 0
    else:
        days_elapsed = today.day
        days_remaining = days_total - today.day

    avg_daily = _round_div(spent, days_elapsed)
    predicted = spent + avg_daily * days_remaining

    total_budget = db.execute(
        select(Budget).where(
            Budget.user_id == user_id, Budget.month_start == ms.date(), Budget.scope == "total"
        )
    ).scalar_one_or_none()

    s = get_settings()
    insufficient = False
    notice = None
    if total_budget is None:
        risk, risk_label = "no_budget", RISK_LABELS["no_budget"]
        budget_cents = None
    else:
        budget_cents = total_budget.amount_cents
        # 仅当月需要判断样本是否充足：当月记账覆盖不足 3 天时不做外推。
        if month_key(ms.date()) == month_key(today):
            insufficient = _expense_days(db, user_id, ms, me) < 3
        if insufficient:
            risk, risk_label = "insufficient_data", RISK_LABELS["insufficient_data"]
            avg_daily, predicted = 0, 0
            notice = "本月记账不足 3 天，数据不足，暂无法预测月底支出"
        elif predicted <= total_budget.amount_cents:
            risk, risk_label = "none", RISK_LABELS["none"]
        elif predicted <= int(total_budget.amount_cents * s.forecast_high_risk_factor + 0.5):
            risk, risk_label = "potential", RISK_LABELS["potential"]
        else:
            risk, risk_label = "high", RISK_LABELS["high"]

    return {
        "days_total": days_total, "days_elapsed": days_elapsed, "days_remaining": days_remaining,
        "avg_daily_cents": avg_daily, "spent_cents": spent, "predicted_cents": predicted,
        "budget_cents": budget_cents, "risk": risk, "risk_label": risk_label,
        "insufficient_data": insufficient, "notice": notice,
    }


def overview(db: Session, user_id: int, month: date) -> dict:
    """组装该月全部预算项与支出预测，供前端整屏渲染。只读。"""
    ms = month_start(month)
    budgets = db.execute(
        select(Budget).where(Budget.user_id == user_id, Budget.month_start == ms.date())
        .order_by(Budget.scope.desc(), Budget.id)
    ).scalars().all()
    items = []
    for b in budgets:
        usage = budget_usage(db, user_id, ms, b)
        items.append({
            "id": b.id, "scope": b.scope, "category_id": b.category_id,
            "category_name": b.category_name, "amount_cents": b.amount_cents,
            "spent_cents": usage.spent_cents, "usage_percent": usage.usage,
            "threshold_percent": b.threshold_percent, "status": usage.status,
            "remaining_cents": max(b.amount_cents - usage.spent_cents, 0),
        })
    return {"month": month_key(month), "items": items, "forecast": forecast(db, user_id, month)}
