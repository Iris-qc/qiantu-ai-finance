"""生活费发放日提醒。

从发放日前 LEAD_DAYS 天起，到本月记入生活费收入为止，期间始终保留一条提醒。
一旦记了当月生活费收入就撤掉。提醒只提示，不自动改账。

新规则解决两个问题
- 发放日当天没打开应用，隔天提醒就没了
- 调整发放日后提醒直接消失

去重键固定为 allowance:user{id}，每月复用同一条，避免按月键带来的跨月残留。
"""
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...core.money import cents_to_yuan
from ...core.timeutil import local_date, month_days, month_start, next_month_start, now
from ...models import Bill, Notification, Profile
from ..notify import clear_notification, upsert_notification

# 发放日前多少天进入提醒窗口
LEAD_DAYS = 3


def _dedup_key(user_id: int) -> str:
    return f"allowance:user{user_id}"


def _clear_stale(db: Session, user_id: int, keep_key: str) -> None:
    """清理历史遗留的按月去重键，避免升级后同一用户残留多条生活费提醒。"""
    stale = db.execute(
        select(Notification).where(
            Notification.user_id == user_id,
            Notification.kind == "allowance",
            Notification.dedup_key != keep_key,
        )
    ).scalars().all()
    for n in stale:
        db.delete(n)


def sync_allowance_notification(db: Session, user_id: int, profile: Profile | None) -> None:
    """按当月记账状态与发放日窗口，同步唯一一条生活费提醒。"""
    today = local_date(now())
    key = _dedup_key(user_id)
    _clear_stale(db, user_id, key)

    if profile is None or not profile.initialized or profile.allowance_cents <= 0:
        clear_notification(db, user_id, key)
        return

    # 本月是否已记生活费收入（按分类名匹配，含用户自定义的同名收入分类）
    recorded = db.execute(
        select(func.count(Bill.id)).where(
            Bill.user_id == user_id,
            Bill.bill_type == "income",
            Bill.category_name == "生活费",
            Bill.occurred_at >= month_start(today),
            Bill.occurred_at < next_month_start(today),
        )
    ).scalar_one()
    if recorded:
        clear_notification(db, user_id, key)
        return

    # 发放日超过当月天数时取当月最后一天，与 timeutil.next_allowance_date 口径一致
    pay_day = min(profile.allowance_day, month_days(today))
    # 发放日很靠前时从月初开始提醒，保证窗口不落到上个月
    window_start = max(1, pay_day - LEAD_DAYS)
    if today.day < window_start:
        clear_notification(db, user_id, key)
        return

    upsert_notification(
        db, user_id,
        kind="allowance", level="info", dedup_key=key,
        title="本月生活费还没记账",
        content=(f"本月生活费 {cents_to_yuan(profile.allowance_cents)} 元，"
                 f"每月 {pay_day} 号发放。到账后点「去记账」一键预填，确认后计入账单。"),
    )
