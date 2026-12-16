"""生活费发放日提醒。

从发放日前 LEAD_DAYS 天起，到本次发放周期内记入生活费收入为止，保留一条提醒。

关键规则
- 去重键带发放日：用户改发放日即开启新周期，旧键提醒被清理，新周期重新评估。
- "是否已记账"只看当前周期窗口（发放日往前 LEAD_DAYS 天起），窗口之前的账属于旧周期，
  不再压制新周期提醒。典型场景：1 号发放已记账，改到 30 号后临近 30 号仍会重新提醒。
- 提醒只提示，不自动改账。
"""
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...core.money import cents_to_yuan
from ...core.timeutil import local_date, month_days, month_start, next_month_start, now
from ...models import Bill, Notification, Profile
from ..notify import clear_notification, upsert_notification

# 发放日前多少天进入提醒窗口
LEAD_DAYS = 3


def _dedup_key(user_id: int, pay_day: int) -> str:
    """去重键带发放日：发放日变化即视为新周期。"""
    return f"allowance:user{user_id}:d{pay_day}"


def _clear_stale(db: Session, user_id: int, keep_key: str | None) -> None:
    """清理生活费提醒。keep_key=None 表示全清；否则只保留该键那条。"""
    q = select(Notification).where(
        Notification.user_id == user_id,
        Notification.kind == "allowance",
    )
    if keep_key is not None:
        q = q.where(Notification.dedup_key != keep_key)
    for n in db.execute(q).scalars().all():
        db.delete(n)


def sync_allowance_notification(db: Session, user_id: int, profile: Profile | None) -> None:
    """按当前发放周期的记账状态与窗口，同步唯一一条生活费提醒。"""
    today = local_date(now())

    if profile is None or not profile.initialized or profile.allowance_cents <= 0:
        _clear_stale(db, user_id, None)
        return

    # 发放日超过当月天数时取当月最后一天，与 timeutil.next_allowance_date 口径一致
    pay_day = min(profile.allowance_day, month_days(today))
    window_start_day = max(1, pay_day - LEAD_DAYS)
    key = _dedup_key(user_id, profile.allowance_day)
    _clear_stale(db, user_id, key)

    # 只统计当前周期窗口内记的生活费收入：窗口起点之前的账属于旧周期，不压制本次提醒。
    # 例如 1 号发放已记账，改到 30 号后窗口起点是 27 号，1 号那笔不算，临近 30 号会重新提醒。
    cycle_start = month_start(today) + timedelta(days=window_start_day - 1)
    recorded = db.execute(
        select(func.count(Bill.id)).where(
            Bill.user_id == user_id,
            Bill.bill_type == "income",
            Bill.category_name == "生活费",
            Bill.occurred_at >= cycle_start,
            Bill.occurred_at < next_month_start(today),
        )
    ).scalar_one()
    if recorded:
        clear_notification(db, user_id, key)
        return

    if today.day < window_start_day:
        clear_notification(db, user_id, key)
        return

    upsert_notification(
        db, user_id,
        kind="allowance", level="info", dedup_key=key,
        title="本月生活费还没记账",
        content=(f"本月生活费 {cents_to_yuan(profile.allowance_cents)} 元，"
                 f"每月 {pay_day} 号发放。到账后点「去记账」一键预填，确认后计入账单。"),
    )
