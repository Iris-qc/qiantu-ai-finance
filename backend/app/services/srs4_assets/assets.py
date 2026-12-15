"""资产计算：总资产 = Σ账户余额 + 未归属账户账单的净额。

账户余额 = 初始余额 + 该账户收入 - 该账户支出 + 转入 - 转出；
未归属账户的账单（历史数据或 AI 草稿未指定账户）按净额计入，保证总额不丢失。
"""
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...models import Bill, Profile
from .account_service import account_balances, total_assets

ADJUSTMENT_CATEGORY = "资产校准"


def asset_breakdown(db: Session, user_id: int) -> dict:
    rows = db.execute(
        select(Bill.bill_type, func.coalesce(func.sum(Bill.amount_cents), 0))
        .where(Bill.user_id == user_id)
        .group_by(Bill.bill_type)
    ).all()
    by_type = dict(rows)
    return {
        "income": int(by_type.get("income", 0)),
        "expense": int(by_type.get("expense", 0)),
        "adjustment": int(by_type.get("adjustment", 0)),
    }


def current_assets(db: Session, user_id: int) -> int:
    if account_balances(db, user_id):
        unassigned = db.execute(
            select(Bill.bill_type, func.coalesce(func.sum(Bill.amount_cents), 0))
            .where(Bill.user_id == user_id, Bill.account_id.is_(None))
            .group_by(Bill.bill_type)
        ).all()
        u = dict(unassigned)
        extra = int(u.get("income", 0)) - int(u.get("expense", 0)) + int(u.get("adjustment", 0))
        return int(total_assets(db, user_id)) + extra
    profile = db.execute(select(Profile).where(Profile.user_id == user_id)).scalar_one_or_none()
    if profile is None:
        return 0
    b = asset_breakdown(db, user_id)
    base = profile.initial_assets_cents if profile.initialized else 0
    return base + b["income"] - b["expense"] + b["adjustment"]
