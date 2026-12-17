"""生活费发放日提醒。

按发放周期和状态生成提醒，历史保留，用户可删除。
- 进入发放日前 LEAD_DAYS 天窗口且本周期还没记账，生成一条「本月生活费还没记账」，未读，去记账可点。
- 本周期记了生活费，生成一条「本月生活费已记账」，已读，并把本周期未记账那条标灰。
- 改发放日视为新周期，旧周期提醒全部标灰，新周期临近发放日才生成新提醒。
- 判断是否记账只看发放日当天及以后，窗口期之前记的账属于旧周期，不压制本周期提醒。
- 未记账提醒生成后一旦被用户标记已读即保持已读，后续同步不再重新点亮，红点随之消除。

去重键 allowance:user{uid}:{yyyymm}d{payday}:{unpaid|paid} 让同一周期同一状态只有一条，
状态或周期变化就生成新条。历史不删除，靠标灰表示过去式。用户删除的记录留墓碑，不会被同步复活。
"""
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.money import cents_to_yuan
from ...core.timeutil import local_date, month_days, month_start, next_month_start, now
from ...models import Bill, Notification, Profile
from ..notify import upsert_notification

# 发放日前多少天进入提醒窗口
LEAD_DAYS = 3


def _gray_out(db: Session, user_id: int, keep_keys: set[str]) -> None:
    """把不在 keep_keys 里的生活费提醒标为已读，历史一律保留。"""
    rows = db.execute(
        select(Notification).where(
            Notification.user_id == user_id,
            Notification.kind == "allowance",
            Notification.deleted_at.is_(None),
        )
    ).scalars().all()
    stamp = now()
    for n in rows:
        if n.dedup_key not in keep_keys and n.read_at is None:
            n.read_at = stamp


def sync_allowance_notification(db: Session, user_id: int, profile: Profile | None) -> None:
    """按当前发放周期的状态同步提醒，状态变化生成新条，旧条标灰保留。"""
    today = local_date(now())

    if profile is None or not profile.initialized or profile.allowance_cents <= 0:
        _gray_out(db, user_id, set())
        return

    pay_day = min(profile.allowance_day, month_days(today))
    period = f"{today.year}{today.month:02d}d{pay_day}"
    key_unpaid = f"allowance:user{user_id}:{period}:unpaid"
    key_paid = f"allowance:user{user_id}:{period}:paid"

    window_start_day = max(1, pay_day - LEAD_DAYS)
    in_window = today.day >= window_start_day

    # 只认发放日当天及以后记的账，之前记的属于旧周期
    cycle_start = month_start(today) + timedelta(days=pay_day - 1)
    latest = db.execute(
        select(Bill).where(
            Bill.user_id == user_id,
            Bill.bill_type == "income",
            Bill.category_name == "生活费",
            Bill.occurred_at >= cycle_start,
            Bill.occurred_at < next_month_start(today),
        ).order_by(Bill.occurred_at.desc())
    ).scalars().first()

    amount = cents_to_yuan(profile.allowance_cents)

    if latest is not None:
        upsert_notification(
            db, user_id, kind="allowance", level="info", dedup_key=key_paid,
            title="本月生活费已记账",
            content=(f"本月生活费 {amount} 元已记账（账单 {cents_to_yuan(latest.amount_cents)} 元），"
                     f"每月 {pay_day} 号发放。"),
            bill_id=latest.id, as_read=True,
        )
        _gray_out(db, user_id, {key_paid})
        return

    if not in_window:
        _gray_out(db, user_id, set())
        return

    # as_read=False：新建时未读；已标记已读的不再重新点亮，红点保持消除。
    # 仅当内容（金额/发放日）变化时 upsert 才会重新置未读，属合理重新提醒。
    upsert_notification(
        db, user_id, kind="allowance", level="info", dedup_key=key_unpaid,
        title="本月生活费还没记账",
        content=(f"本月生活费 {amount} 元，每月 {pay_day} 号发放。"
                 f"到账后点「去记账」一键预填，确认后计入账单。"),
        bill_id=None, as_read=False,
    )
    _gray_out(db, user_id, {key_unpaid})
