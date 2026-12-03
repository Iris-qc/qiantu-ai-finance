"""认证：注册 / 登录（密码与邮箱验证码，均含连续失败锁定）/ 当前用户 / 验证码找回密码。"""
import logging
from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core import timeutil
from ...core.config import get_settings
from ...core.deps import get_current_user, get_db
from ...core.errors import biz_error
from ...core.security import create_access_token, hash_password, verify_password
from ...models import User
from ...schemas.srs1_identity.auth import (
    EmailCodeLoginIn, EmailCodeRequestIn, LoginIn, RegisterIn,
    ResetConfirmIn, ResetRequestIn, TokenOut,
)
from ...schemas.srs1_identity.common import UserOut
from ...services.verification import consume_code, issue_code

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth", tags=["auth"])


def _locked_message(user: User, now) -> str | None:
    if user.locked_until is not None and user.locked_until > now:
        s = get_settings()
        minutes = int((user.locked_until - now).total_seconds() // 60) + 1
        return f"连续 {s.login_max_failures} 次登录失败，账号已锁定，请 {minutes} 分钟后再试"
    return None


@router.post("/register", response_model=TokenOut, status_code=201)
def register(body: RegisterIn, db: Session = Depends(get_db)):
    exists = db.execute(select(User).where(User.username == body.username)).scalar_one_or_none()
    if exists:
        raise biz_error("USERNAME_TAKEN", "该用户名已被注册")
    normalized_email = str(body.email).lower()
    email_exists = db.execute(
        select(User).where(User.email == normalized_email)
    ).scalar_one_or_none()
    if email_exists:
        raise biz_error("EMAIL_TAKEN", "该邮箱已被其他账号绑定")
    if not consume_code(db, normalized_email, "register", body.code):
        raise biz_error("INVALID_CODE", "验证码无效或已过期，请重新发送到注册邮箱")
    user = User(username=body.username, password_hash=hash_password(body.password),
                email=normalized_email)
    db.add(user)
    db.commit()
    db.refresh(user)
    return TokenOut(access_token=create_access_token(user.id), user=UserOut.model_validate(user))


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, db: Session = Depends(get_db)):
    # 登录标识兼容用户名与注册邮箱：含 @ 按邮箱匹配，否则按用户名匹配
    identifier = body.username.strip()
    if "@" in identifier:
        stmt = select(User).where(User.email == identifier.lower())
    else:
        stmt = select(User).where(User.username == identifier)
    user = db.execute(stmt).scalar_one_or_none()
    now = timeutil.now()
    if user is not None:
        locked = _locked_message(user, now)
        if locked:
            raise biz_error("ACCOUNT_LOCKED", locked, 403)
    if user is None or not verify_password(body.password, user.password_hash):
        if user is not None:
            user.failed_login_count += 1
            if user.failed_login_count >= get_settings().login_max_failures:
                user.locked_until = now + timedelta(minutes=get_settings().login_lock_minutes)
                user.failed_login_count = 0
                db.commit()
                raise biz_error(
                    "ACCOUNT_LOCKED",
                    f"连续 {get_settings().login_max_failures} 次登录失败，账号已锁定 "
                    f"{get_settings().login_lock_minutes} 分钟",
                    403,
                )
            db.commit()
        raise biz_error("BAD_CREDENTIALS", "用户名或密码错误", 401)
    user.failed_login_count = 0
    user.locked_until = None
    db.commit()
    return TokenOut(access_token=create_access_token(user.id), user=UserOut.model_validate(user))


@router.post("/email-code/request", status_code=202)
def request_email_code(body: EmailCodeRequestIn, db: Session = Depends(get_db)):
    """发送邮箱验证码：验证码登录发给已绑定邮箱，更换邮箱发给待绑定的新邮箱。"""
    email = str(body.email).lower()
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if body.purpose == "login":
        if user is None:
            raise biz_error("EMAIL_NOT_FOUND", "该邮箱未绑定账号", 404)
        locked = _locked_message(user, timeutil.now())
        if locked:
            raise biz_error("ACCOUNT_LOCKED", locked, 403)
    elif user is not None:
        raise biz_error("EMAIL_TAKEN", "该邮箱已被其他账号绑定")
    return issue_code(db, email, body.purpose)


@router.post("/email-code/login", response_model=TokenOut)
def login_by_code(body: EmailCodeLoginIn, db: Session = Depends(get_db)):
    """邮箱验证码登录：验证码正确即视为本人，不依赖密码。"""
    email = str(body.email).lower()
    user = db.execute(select(User).where(User.email == email)).scalar_one_or_none()
    if user is None:
        raise biz_error("EMAIL_NOT_FOUND", "该邮箱未绑定账号", 404)
    locked = _locked_message(user, timeutil.now())
    if locked:
        raise biz_error("ACCOUNT_LOCKED", locked, 403)
    if not consume_code(db, email, "login", body.code):
        raise biz_error("INVALID_CODE", "验证码无效或已过期，请重新获取")
    user.failed_login_count = 0
    user.locked_until = None
    db.commit()
    return TokenOut(access_token=create_access_token(user.id), user=UserOut.model_validate(user))


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return user


@router.post("/password-reset/request", status_code=202)
def request_reset(body: ResetRequestIn, db: Session = Depends(get_db)):
    normalized_email = str(body.email).lower()
    user = db.execute(select(User).where(User.email == normalized_email)).scalar_one_or_none()
    if user is None:
        raise biz_error("EMAIL_NOT_FOUND", "该邮箱未注册", 404)
    return issue_code(db, normalized_email, "reset")


@router.post("/password-reset/confirm")
def confirm_reset(body: ResetConfirmIn, db: Session = Depends(get_db)):
    normalized_email = str(body.email).lower()
    user = db.execute(select(User).where(User.email == normalized_email)).scalar_one_or_none()
    if user is None:
        raise biz_error("EMAIL_NOT_FOUND", "该邮箱未注册", 404)
    if not consume_code(db, normalized_email, "reset", body.code):
        raise biz_error("INVALID_CODE", "验证码无效或已过期，请重新获取")
    user.password_hash = hash_password(body.new_password)
    user.failed_login_count = 0
    user.locked_until = None
    db.commit()
    return {"message": "密码已重置，请使用新密码登录"}
