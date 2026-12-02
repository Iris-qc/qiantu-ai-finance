"""异常消费识别（设计 6.11）。

口径（与详细设计一致）：
- 规则 A：单笔支出 > 单笔绝对阈值（默认 300 元）。
- 规则 B：规则 A 未命中时，近 30 天有效样本 ≥ 5 笔且金额 > 3 倍近 30 天单笔均值。
- 规则 C：当日支出 > 2 倍近 30 天日均支出，且当日支出 > 100 元；与 A、B 相互独立。
- 样本窗口按「该笔账单发生时间」向前回溯，只取历史账单，不引入其后的数据；
  历史不足时相对规则不生效，仅保留绝对阈值判定。
- 提醒按 (anomaly:bill:{账单ID} / anomaly:day:{日期}) 去重，条件解除即删除。
"""
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...core.config import get_settings
from ...core.money import cents_to_yuan
from ...core.timeutil import app_tz, local_date
from ...models import Bill
from ..notify import clear_notification, upsert_notification


@dataclass(frozen=True)
class ExpenseStats:
    """近窗口支出样本：笔数与单笔均值。"""

    count: int
    avg_single: int


@dataclass(frozen=True)
class DailyStats:
    """近窗口日均支出。"""

    avg_daily: int


def _day_start(dt: datetime) -> datetime:
    return dt.astimezone(app_tz()).replace(hour=0, minute=0, second=0, microsecond=0)


def _recent_expense_stats(db: Session, user_id: int, at: datetime,
                          exclude_bill_id: int | None) -> ExpenseStats:
    """[at - 窗口天数, at) 内的支出笔数与单笔均值；可排除当前账单。"""
    s = get_settings()
    since = at - timedelta(days=s.anomaly_window_days)
    q = select(
        func.count(Bill.id),
        func.coalesce(func.avg(Bill.amount_cents), 0),
    ).where(
        Bill.user_id == user_id,
        Bill.bill_type == "expense",
        Bill.occurred_at >= since,
        Bill.occurred_at < at,
    )
    if exclude_bill_id is not None:
        q = q.where(Bill.id != exclude_bill_id)
    cnt, avg = db.execute(q).one()
    return ExpenseStats(count=int(cnt), avg_single=int(float(avg)))


def _recent_daily_stats(db: Session, user_id: int, begin: datetime,
                        end: datetime) -> DailyStats:
    """[begin, end) 内的日均支出（end 为当日零点，即近似排除当日）。"""
    total = int(db.execute(
        select(func.coalesce(func.sum(Bill.amount_cents), 0)).where(
            Bill.user_id == user_id, Bill.bill_type == "expense",
            Bill.occurred_at >= begin, Bill.occurred_at < end,
        )
    ).scalar_one())
    days = max((end - begin).days, 1)
    return DailyStats(avg_daily=total // days)


def _day_total(db: Session, user_id: int, day: datetime) -> int:
    """指定自然日（业务时区）的支出合计。"""
    day_start = _day_start(day)
    day_end = day_start + timedelta(days=1)
    return int(db.execute(
        select(func.coalesce(func.sum(Bill.amount_cents), 0)).where(
            Bill.user_id == user_id, Bill.bill_type == "expense",
            Bill.occurred_at >= day_start, Bill.occurred_at < day_end,
        )
    ).scalar_one())


def evaluate_bill(db: Session, bill: Bill) -> None:
    """账单新增/修改后评估异常；与账单写入同一事务，随账单一起提交/回滚。"""
    if bill.bill_type != "expense":
        return
    s = get_settings()
    user_id = bill.user_id
    key_bill = f"anomaly:bill:{bill.id}"
    key_day = f"anomaly:day:{local_date(bill.occurred_at)}"

    # —— 规则 A：单笔绝对阈值 ——
    triggered = bill.amount_cents > s.anomaly_single_cents
    reason = ""
    if triggered:
        reason = (f"单笔金额 {cents_to_yuan(bill.amount_cents)} 元"
                  f"超过单笔阈值 {cents_to_yuan(s.anomaly_single_cents)} 元")
    else:
        # —— 规则 B：单笔相对近期均值（A 未命中时才判定）——
        stats = _recent_expense_stats(db, user_id, bill.occurred_at, exclude_bill_id=bill.id)
        if (stats.count >= s.anomaly_single_min_samples and stats.avg_single > 0
                and bill.amount_cents > int(stats.avg_single * s.anomaly_single_factor)):
            triggered = True
            reason = (f"单笔金额 {cents_to_yuan(bill.amount_cents)} 元超过近 "
                      f"{s.anomaly_window_days} 天单笔均值（{cents_to_yuan(stats.avg_single)} 元）的 "
                      f"{s.anomaly_single_factor:g} 倍")

    if triggered:
        upsert_notification(
            db, user_id, kind="anomaly", level="danger", dedup_key=key_bill,
            title="异常消费提醒：单笔金额偏高",
            content=f"「{bill.category_name}」账单 {cents_to_yuan(bill.amount_cents)} 元"
                    f"（{local_date(bill.occurred_at)}）被识别为异常消费：{reason}。"
                    f"请核对是否为误记或冲动消费。",
            bill_id=bill.id,
        )
    else:
        clear_notification(db, user_id, key_bill)

    # —— 规则 C：当日相对日均（与 A、B 相互独立）——
    day_start = _day_start(bill.occurred_at)
    day_total = _day_total(db, user_id, bill.occurred_at)
    daily = _recent_daily_stats(
        db, user_id,
        day_start - timedelta(days=s.anomaly_window_days),
        day_start,
    )
    if (daily.avg_daily > 0 and day_total > s.anomaly_daily_floor_cents
            and day_total > int(daily.avg_daily * s.anomaly_daily_factor)):
        upsert_notification(
            db, user_id, kind="anomaly", level="warning", dedup_key=key_day,
            title="异常消费提醒：当日消费明显偏高",
            content=f"{local_date(bill.occurred_at)} 当日支出已达 {cents_to_yuan(day_total)} 元，"
                    f"超过近 {s.anomaly_window_days} 天日均"
                    f"（约 {cents_to_yuan(daily.avg_daily)} 元）的 "
                    f"{s.anomaly_daily_factor:g} 倍，请注意控制当日消费。",
            bill_id=bill.id,
        )
    else:
        clear_notification(db, user_id, key_day)


def cleanup_for_deleted_bill(db: Session, bill: Bill) -> None:
    """删除账单后清除其触发的提醒（若日提醒仍被其它账单支撑则保留）。

    调用方必须先删除账单并 flush，再调用本方法；bill 为删除前的快照，
    只需 id / user_id / bill_type / occurred_at 四个字段。
    """
    clear_notification(db, bill.user_id, f"anomaly:bill:{bill.id}")
    if bill.bill_type != "expense":
        return
    s = get_settings()
    day_start = _day_start(bill.occurred_at)
    day_total = _day_total(db, bill.user_id, bill.occurred_at)
    daily = _recent_daily_stats(
        db, bill.user_id, day_start - timedelta(days=s.anomaly_window_days), day_start,
    )
    if not (daily.avg_daily > 0 and day_total > s.anomaly_daily_floor_cents
            and day_total > int(daily.avg_daily * s.anomaly_daily_factor)):
        clear_notification(db, bill.user_id, f"anomaly:day:{local_date(bill.occurred_at)}")
