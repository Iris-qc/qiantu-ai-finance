"""储蓄目标：设置 / 进度 / 建议储蓄额 / 风险提醒。"""
from fastapi import APIRouter, Depends
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ...core.deps import get_current_user, get_db
from ...core.errors import not_found
from ...models import Account, Goal, User
from ...schemas.srs8_goals.goal import GoalIn, GoalListOut, GoalOut, GoalUpdateIn
from ...services import goals as goal_svc
from ...services.srs4_assets.account_service import account_balances

router = APIRouter(prefix="/goals", tags=["goals"])


def _to_out(db: Session, g: Goal) -> GoalOut:
    m = goal_svc.goal_metrics(g, goal_svc.allowance_for(db, g.user_id))
    return GoalOut(
        id=g.id, name=g.name, target_cents=g.target_cents, current_cents=g.current_cents,
        account_id=g.account_id, deadline=g.deadline, note=g.note, created_at=g.created_at, **m,
    )


@router.get("", response_model=GoalListOut)
def list_goals(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Goal).where(Goal.user_id == user.id).order_by(Goal.deadline)
    ).scalars().all()
    # 时间自然流逝（临近截止/逾期）时也要生成或清除提醒，不依赖用户手动改动目标
    allowance = goal_svc.allowance_for(db, user.id)
    for g in rows:
        goal_svc.sync_goal_notification(db, g, goal_svc.goal_metrics(g, allowance))
    db.commit()
    return GoalListOut(items=[_to_out(db, g) for g in rows])


@router.post("", response_model=GoalOut, status_code=201)
def create_goal(body: GoalIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    # 每个储蓄目标对应一个 savings 账户，初始余额取创建时填写的已存金额
    next_order = db.execute(
        select(func.coalesce(func.max(Account.sort_order), 0) + 1)
        .where(Account.user_id == user.id)
    ).scalar_one()
    acc = Account(
        user_id=user.id, name=body.name.strip(), kind="savings",
        initial_cents=body.current_cents, target_cents=body.target_cents,
        deadline=body.deadline, note=body.note, sort_order=next_order,
    )
    db.add(acc)
    db.flush()
    g = Goal(user_id=user.id, name=body.name.strip(), target_cents=body.target_cents,
             current_cents=body.current_cents, deadline=body.deadline, note=body.note,
             account_id=acc.id)
    db.add(g)
    db.flush()
    goal_svc.sync_goal_notification(db, g, goal_svc.goal_metrics(g, goal_svc.allowance_for(db, user.id)))
    db.commit()
    return _to_out(db, g)


@router.patch("/{goal_id}", response_model=GoalOut)
def update_goal(goal_id: int, body: GoalUpdateIn, user: User = Depends(get_current_user),
                db: Session = Depends(get_db)):
    g = db.get(Goal, goal_id)
    if g is None or g.user_id != user.id:
        raise not_found("储蓄目标不存在")
    if body.name is not None:
        g.name = body.name.strip()
    if body.target_cents is not None:
        g.target_cents = body.target_cents
    if body.current_cents is not None:
        g.current_cents = body.current_cents
        # 手动改已存金额时，调整储蓄账户初始余额使账户余额对齐
        if g.account_id is not None:
            acc = db.get(Account, g.account_id)
            if acc is not None:
                from ...models import Transfer
                moved = int(db.execute(
                    select(func.coalesce(func.sum(Transfer.amount_cents), 0))
                    .where(Transfer.to_account_id == acc.id)
                ).scalar_one() or 0) - int(db.execute(
                    select(func.coalesce(func.sum(Transfer.amount_cents), 0))
                    .where(Transfer.from_account_id == acc.id)
                ).scalar_one() or 0)
                acc.initial_cents = max(0, body.current_cents - moved)
    if body.deadline is not None:
        g.deadline = body.deadline
    if body.note is not None:
        g.note = body.note
    # 目标改动同步到对应储蓄账户
    if g.account_id is not None:
        acc = db.get(Account, g.account_id)
        if acc is not None:
            if body.name is not None:
                acc.name = body.name.strip()
            if body.target_cents is not None:
                acc.target_cents = body.target_cents
            if "deadline" in body.model_fields_set:
                acc.deadline = body.deadline
            if body.note is not None:
                acc.note = body.note
    db.flush()
    goal_svc.sync_goal_notification(db, g, goal_svc.goal_metrics(g, goal_svc.allowance_for(db, user.id)))
    db.commit()
    return _to_out(db, g)


@router.delete("/{goal_id}", status_code=204)
def delete_goal(goal_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    g = db.get(Goal, goal_id)
    if g is None or g.user_id != user.id:
        raise not_found("储蓄目标不存在")
    from ...services.notify import clear_notification
    from ...models import Transfer
    clear_notification(db, user.id, f"goal:{g.id}")
    account_id = g.account_id
    if account_id is not None:
        db.execute(delete(Transfer).where(Transfer.user_id == user.id,
                                          (Transfer.from_account_id == account_id) | (Transfer.to_account_id == account_id)))
    db.delete(g)
    if account_id is not None:
        acc = db.get(Account, account_id)
        if acc is not None and acc.user_id == user.id:
            db.delete(acc)
    db.commit()
