"""资产账户与转账：增删改查、构成汇总、账户间转账。"""
from datetime import datetime

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...core import timeutil
from ...core.deps import get_current_user, get_db
from ...core.errors import biz_error, not_found
from ...models import Account, Goal, Transfer, User
from ...schemas.srs4_assets.account import (
    AccountIn, AccountOut, AccountUpdateIn, TransferIn, TransferOut,
)
from ...services.srs4_assets.account_service import account_balances

router = APIRouter(prefix="/accounts", tags=["accounts"])


def _own_account(db: Session, user: User, account_id: int) -> Account:
    a = db.get(Account, account_id)
    if a is None or a.user_id != user.id:
        raise not_found("账户不存在")
    return a


def _types():
    from ...core import timeutil as t
    return t


def _out(db: Session, a: Account, balances: dict[int, int]) -> AccountOut:
    return AccountOut(
        id=a.id, name=a.name, kind=a.kind, initial_cents=a.initial_cents,
        balance_cents=balances.get(a.id, a.initial_cents), target_cents=a.target_cents,
        deadline=a.deadline, note=a.note, sort_order=a.sort_order, is_default=a.is_default,
    )


@router.get("", response_model=list[AccountOut])
def list_accounts(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Account).where(Account.user_id == user.id)
        .order_by(Account.sort_order, Account.id)
    ).scalars().all()
    balances = account_balances(db, user.id)
    return [_out(db, a, balances) for a in rows]


@router.post("", response_model=AccountOut, status_code=201)
def create_account(body: AccountIn, user: User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    next_order = db.execute(
        select(func.coalesce(func.max(Account.sort_order), 0) + 1)
        .where(Account.user_id == user.id)
    ).scalar_one()
    a = Account(
        user_id=user.id, name=body.name.strip(), kind=body.kind,
        initial_cents=body.initial_cents, target_cents=body.target_cents,
        deadline=body.deadline, note=body.note, sort_order=next_order,
    )
    db.add(a)
    db.commit()
    db.refresh(a)
    return _out(db, a, account_balances(db, user.id))


@router.post("/transfer", response_model=TransferOut, status_code=201)
def transfer(body: TransferIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    src = _own_account(db, user, body.from_account_id)
    dst = _own_account(db, user, body.to_account_id)
    if src.id == dst.id:
        raise biz_error("SAME_ACCOUNT", "转出和转入不能是同一个账户")
    balances = account_balances(db, user.id)
    if balances.get(src.id, 0) < body.amount_cents:
        raise biz_error("INSUFFICIENT_BALANCE", "转出账户余额不足")
    t = Transfer(
        user_id=user.id, from_account_id=src.id, to_account_id=dst.id,
        amount_cents=body.amount_cents,
        occurred_at=timeutil.as_app_tz(body.occurred_at) if body.occurred_at else timeutil.now(),
        note=body.note,
    )
    db.add(t)
    db.flush()
    # 储蓄账户余额变化后同步对应目标的进度（转入和转出都要同步）
    new_balances = account_balances(db, user.id)
    for acc in (src, dst):
        if acc.kind == "savings":
            for g in db.execute(select(Goal).where(Goal.account_id == acc.id)).scalars().all():
                g.current_cents = max(0, new_balances.get(acc.id, 0))
    db.commit()
    db.refresh(t)
    return TransferOut(
        id=t.id, from_account_id=src.id, to_account_id=dst.id,
        from_name=src.name, to_name=dst.name, amount_cents=t.amount_cents,
        occurred_at=t.occurred_at, note=t.note,
    )


@router.get("/transfers", response_model=list[TransferOut])
def list_transfers(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Transfer).where(Transfer.user_id == user.id)
        .order_by(Transfer.occurred_at.desc()).limit(100)
    ).scalars().all()
    names = {a.id: a.name for a in db.execute(select(Account).where(Account.user_id == user.id)).scalars().all()}
    return [TransferOut(
        id=t.id, from_account_id=t.from_account_id, to_account_id=t.to_account_id,
        from_name=names.get(t.from_account_id, ""), to_name=names.get(t.to_account_id, ""),
        amount_cents=t.amount_cents, occurred_at=t.occurred_at, note=t.note,
    ) for t in rows]


@router.patch("/{account_id}", response_model=AccountOut)
def update_account(account_id: int, body: AccountUpdateIn, user: User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    a = _own_account(db, user, account_id)
    for field in ("name", "kind", "initial_cents", "target_cents", "deadline", "note", "sort_order"):
        value = getattr(body, field)
        if field == "name" and value is not None:
            value = value.strip()
        if value is not None or field in ("deadline", "note", "target_cents"):
            setattr(a, field, value)
    db.commit()
    db.refresh(a)
    # 目标账户的金额变化同步回储蓄目标，保持进度一致
    if a.kind == "savings":
        goals = db.execute(select(Goal).where(Goal.account_id == a.id)).scalars().all()
        balances = account_balances(db, user.id)
        for g in goals:
            g.current_cents = max(0, balances.get(a.id, 0))
        db.commit()
    return _out(db, a, account_balances(db, user.id))


@router.delete("/{account_id}", status_code=204)
def delete_account(account_id: int, user: User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    a = _own_account(db, user, account_id)
    if a.is_default:
        raise biz_error("DEFAULT_ACCOUNT_IMMUTABLE", "默认现金账户不能删除")
    has_bills = db.execute(select(Account.id).where(Account.id == account_id)).first()
    if has_bills:
        # 账单/转账的 account_id 由外键 SET NULL 处理，账单保留但不再归属账户
        pass
    db.delete(a)
    db.commit()
