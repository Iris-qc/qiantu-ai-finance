"""生活费发放日提醒。

发放日当天若本月还没有记过「生活费」收入，生成一条提醒；一旦记了当月生活费
收入就撤掉提醒。提醒只提示，不自动改账。
"""
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...core.money import cents_to_yuan
from ...core.timeutil import local_date, month_days, month_start, next_month_start, now
from ...models import Bill, Profile
from ..notify import clear_notification, upsert_notification


def _dedup_key(user_id: int, d) -> str:
    return f"allowance:user{user_id}:{d.strftime('%Y-%m')}"


def sync_allowance_notification(db: Session, user_id: int, profile: Profile | None) -> None:
    """在发放日同步当月提醒；未初始化或未设生活费则不生成。"""
    today = local_date(now())
    key = _dedup_key(user_id, today)
    if profile is None or not profile.initialized or profile.allowance_cents <= 0:
        clear_notification(db, user_id, key)
        return

    # 发放日超过当月天数时取当月最后一天，与 timeutil.next_allowance_date 口径一致
    pay_day = min(profile.allowance_day, month_days(today))
    if today.day != pay_day:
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

    upsert_notification(
        db, user_id,
        kind="allowance", level="info", dedup_key=key,
        title="今天该记生活费收入了",
        content=(f"按你的设置，本月生活费为 {cents_to_yuan(profile.allowance_cents)} 元。"
                 "在账单页点「生活费到账」可一键预填，确认后才会计入资产和账单。"),
    )
