"""账户余额与资产构成。

账户余额 = initial_cents + Σ(该账户收入) - Σ(该账户支出) + Σ(转入) - Σ(转出)。
总资产 = Σ账户余额。未初始化用户返回空列表与 0。
"""
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...models import Account, Bill, Transfer


def account_balances(db: Session, user_id: int) -> dict[int, int]:
    """返回 {account_id: 余额(分)}。"""
    accounts = db.execute(
        select(Account).where(Account.user_id == user_id)
    ).scalars().all()
    if not accounts:
        return {}
    ids = [a.id for a in accounts]

    income = dict(db.execute(
        select(Bill.account_id, func.coalesce(func.sum(Bill.amount_cents), 0))
        .where(Bill.user_id == user_id, Bill.bill_type == "income", Bill.account_id.in_(ids))
        .group_by(Bill.account_id)
    ).all())
    expense = dict(db.execute(
        select(Bill.account_id, func.coalesce(func.sum(Bill.amount_cents), 0))
        .where(Bill.user_id == user_id, Bill.bill_type == "expense", Bill.account_id.in_(ids))
        .group_by(Bill.account_id)
    ).all())
    adjustment = dict(db.execute(
        select(Bill.account_id, func.coalesce(func.sum(Bill.amount_cents), 0))
        .where(Bill.user_id == user_id, Bill.bill_type == "adjustment", Bill.account_id.in_(ids))
        .group_by(Bill.account_id)
    ).all())
    transfer_in = dict(db.execute(
        select(Transfer.to_account_id, func.coalesce(func.sum(Transfer.amount_cents), 0))
        .where(Transfer.user_id == user_id, Transfer.to_account_id.in_(ids))
        .group_by(Transfer.to_account_id)
    ).all())
    transfer_out = dict(db.execute(
        select(Transfer.from_account_id, func.coalesce(func.sum(Transfer.amount_cents), 0))
        .where(Transfer.user_id == user_id, Transfer.from_account_id.in_(ids))
        .group_by(Transfer.from_account_id)
    ).all())
    return {
        a.id: int(a.initial_cents) + int(income.get(a.id, 0)) - int(expense.get(a.id, 0))
        + int(adjustment.get(a.id, 0)) + int(transfer_in.get(a.id, 0)) - int(transfer_out.get(a.id, 0))
        for a in accounts
    }


def total_assets(db: Session, user_id: int) -> int:
    return sum(account_balances(db, user_id).values())
