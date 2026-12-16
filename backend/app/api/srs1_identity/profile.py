"""用户财务档案：初始化 / 修改生活费配置 / 资产校准。"""
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core import timeutil
from ...core.deps import get_current_user, get_db
from ...core.errors import biz_error
from ...core.money import cents_to_yuan
from ...models import Account, Bill, Profile, User
from ...schemas.srs1_identity.common import UserOut
from ...schemas.srs1_identity.profile import (
    AvatarIn, CalibrateIn, ProfileEmailIn, ProfileInitIn, ProfileOut, ProfileUpdateIn,
)
from ...schemas.srs1_identity.auth import RegisterIn
from ...services.assets import ADJUSTMENT_CATEGORY, asset_breakdown, current_assets
from ...services.srs9_alerts.allowance import sync_allowance_notification
from ...services.verification import consume_code

router = APIRouter(prefix="/profile", tags=["profile"])


def _get_or_create_profile(db: Session, user_id: int) -> Profile:
    p = db.execute(select(Profile).where(Profile.user_id == user_id)).scalar_one_or_none()
    if p is None:
        p = Profile(user_id=user_id)
        db.add(p)
        db.flush()
    return p


def _to_out(db: Session, user_id: int, p: Profile) -> ProfileOut:
    b = asset_breakdown(db, user_id)
    base = p.initial_assets_cents if p.initialized else 0
    cur = current_assets(db, user_id)
    today = timeutil.now().date()
    days = timeutil.days_to_next_allowance(p.allowance_day, today)
    nxt = timeutil.next_allowance_date(p.allowance_day, today)
    suggested = cur // max(days, 1) if p.initialized and cur > 0 else 0
    return ProfileOut(
        initialized=p.initialized, initial_assets_cents=base, allowance_cents=p.allowance_cents,
        allowance_day=p.allowance_day, current_assets_cents=cur,
        total_income_cents=b["income"], total_expense_cents=b["expense"],
        adjustment_cents=b["adjustment"], days_to_next_allowance=days,
        next_allowance_date=nxt, suggested_daily_cents=suggested,
    )


@router.get("", response_model=ProfileOut)
def get_profile(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = _get_or_create_profile(db, user.id)
    # 打开首页时同步「该记生活费」提醒（只提示，不改账）
    sync_allowance_notification(db, user.id, p)
    db.commit()
    return _to_out(db, user.id, p)


@router.put("/init", response_model=ProfileOut)
def init_profile(body: ProfileInitIn, user: User = Depends(get_current_user),
                 db: Session = Depends(get_db)):
    p = _get_or_create_profile(db, user.id)
    if p.initialized:
        raise biz_error("ALREADY_INITIALIZED",
                        "财务资料已初始化，资产基数不可重复设置；如资产有偏差请使用「资产校准」", 409)
    p.initialized = True
    p.initial_assets_cents = body.initial_assets_cents
    p.allowance_cents = body.allowance_cents
    p.allowance_day = body.allowance_day
    # 首次初始化时建立默认现金账户，资产基数作为它的初始余额
    has_account = db.execute(
        select(Account.id).where(Account.user_id == user.id)
    ).first()
    if has_account is None:
        db.add(Account(
            user_id=user.id, name="现金", kind="cash",
            initial_cents=body.initial_assets_cents, sort_order=0, is_default=True,
        ))
    db.commit()
    return _to_out(db, user.id, p)


@router.put("", response_model=ProfileOut)
def update_profile(body: ProfileUpdateIn, user: User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    """修改生活费金额与发放日（发放日只用于周期计算，不会自动增加资产）。"""
    p = _get_or_create_profile(db, user.id)
    p.allowance_cents = body.allowance_cents
    p.allowance_day = body.allowance_day
    # 发放日变更后立即重算提醒，不等下次打开首页
    sync_allowance_notification(db, user.id, p)
    db.commit()
    return _to_out(db, user.id, p)


@router.post("/calibrate", response_model=ProfileOut)
def calibrate(body: CalibrateIn, user: User = Depends(get_current_user),
              db: Session = Depends(get_db)):
    """资产校准：按用户录入的实际资产生成一条可追溯的校准账单，并重算资产。"""
    p = _get_or_create_profile(db, user.id)
    if not p.initialized:
        raise biz_error("NOT_INITIALIZED", "请先完成财务资料初始化", 409)
    cur = current_assets(db, user.id)
    delta = body.actual_assets_cents - cur
    if delta == 0:
        raise biz_error("NO_CHANGE", f"当前资产已是 {cents_to_yuan(cur)} 元，无需校准")
    default_account = db.execute(
        select(Account).where(Account.user_id == user.id, Account.is_default.is_(True))
    ).scalars().first()
    bill = Bill(
        user_id=user.id, bill_type="adjustment", amount_cents=delta,
        category_id=None, category_name=ADJUSTMENT_CATEGORY,
        account_id=default_account.id if default_account else None,
        occurred_at=timeutil.now(), source="manual",
        note=f"资产校准：用户录入实际资产 {cents_to_yuan(body.actual_assets_cents)} 元"
             f"（原计算值 {cents_to_yuan(cur)} 元，差额 {cents_to_yuan(delta)} 元）",
    )
    db.add(bill)
    db.commit()
    return _to_out(db, user.id, p)


@router.put("/avatar", response_model=UserOut)
def update_avatar(body: AvatarIn, user: User = Depends(get_current_user),
                  db: Session = Depends(get_db)):
    """更新或移除用户头像，并把旧头像收进「历史头像」（最近 6 张，可随时换回）。"""
    new_url = body.avatar_url
    old_url = user.avatar_url
    history = [h for h in (user.avatar_history or []) if isinstance(h, str)]
    if old_url and old_url != new_url:
        # 旧头像置顶；换回某张历史头像时把它从历史里移出，避免重复
        history = [old_url] + [h for h in history if h != old_url]
    history = [h for h in history if h != new_url][:6]
    user.avatar_history = history
    user.avatar_url = new_url
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.put("/email", response_model=dict)
def change_email(body: ProfileEmailIn, user: User = Depends(get_current_user),
                 db: Session = Depends(get_db)):
    """更换邮箱：必须凭发往新邮箱的验证码，防止误绑他人邮箱。"""
    email = str(body.email).lower()
    if email == user.email:
        return {"message": "邮箱未变化"}
    email_exists = db.execute(
        select(User).where(User.email == email, User.id != user.id)
    ).scalar_one_or_none()
    if email_exists:
        raise biz_error("EMAIL_TAKEN", "该邮箱已被其他账号绑定")
    if not consume_code(db, email, "bind", body.code):
        raise biz_error("INVALID_CODE", "验证码无效或已过期，请重新发送到新邮箱")
    user.email = email
    db.commit()
    return {"message": "邮箱已更新"}
