"""认证：注册 / 登录（含连续失败锁定）/ 当前用户 / 邮箱验证码找回密码（扩展需求）。"""
import logging
import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core import timeutil
from ...core.config import get_settings
from ...core.deps import get_current_user, get_db
from ...core.errors import biz_error
from ...core.security import create_access_token, hash_code, hash_password, verify_code, verify_password
from ...models import PasswordResetCode, User
from ...schemas.srs1_identity.auth import LoginIn, RegisterIn, ResetConfirmIn, ResetRequestIn, TokenOut
from ...schemas.srs1_identity.common import UserOut
from ...services.providers import mail

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth", tags=["auth"])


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
    user = User(username=body.username, password_hash=hash_password(body.password),
                email=normalized_email)
    db.add(user)
    db.commit()
    db.refresh(user)
    return TokenOut(access_token=create_access_token(user.id), user=UserOut.model_validate(user))


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, db: Session = Depends(get_db)):
    s = get_settings()
    # 登录标识兼容用户名与注册邮箱：含 @ 按邮箱匹配，否则按用户名匹配
    identifier = body.username.strip()
    if "@" in identifier:
        stmt = select(User).where(User.email == identifier.lower())
    else:
        stmt = select(User).where(User.username == identifier)
    user = db.execute(stmt).scalar_one_or_none()
    now = timeutil.now()
    if user is not None and user.locked_until is not None and user.locked_until > now:
        raise biz_error(
            "ACCOUNT_LOCKED",
            f"连续 {s.login_max_failures} 次登录失败，账号已锁定，请 "
            f"{int((user.locked_until - now).total_seconds() // 60) + 1} 分钟后再试",
            403,
        )
    if user is None or not verify_password(body.password, user.password_hash):
        if user is not None:
            user.failed_login_count += 1
            if user.failed_login_count >= s.login_max_failures:
                user.locked_until = now + timedelta(minutes=s.login_lock_minutes)
                user.failed_login_count = 0
                db.commit()
                raise biz_error(
                    "ACCOUNT_LOCKED",
                    f"连续 {s.login_max_failures} 次登录失败，账号已锁定 "
                    f"{s.login_lock_minutes} 分钟",
                    403,
                )
            db.commit()
        raise biz_error("BAD_CREDENTIALS", "用户名或密码错误", 401)
    user.failed_login_count = 0
    user.locked_until = None
    db.commit()
    return TokenOut(access_token=create_access_token(user.id), user=UserOut.model_validate(user))


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return user


def _send_reset_code(db: Session, email: str) -> dict:
    """生成验证码并尽力发送。SMTP 已配置则真实发信；未配置时进入演示模式，
    明确告知未真实发信并把验证码随响应返回，保证找回密码流程在本地可完整演示。"""
    s = get_settings()
    code = f"{secrets.randbelow(1000000):06d}"
    db.add(PasswordResetCode(
        email=email, code_hash=hash_code(code),
        expires_at=timeutil.now() + timedelta(minutes=s.reset_code_minutes),
    ))
    db.commit()
    if s.has_smtp:
        try:
            mail.send_mail(
                email, "CSAIFM 找回密码验证码",
                f"你的验证码是 {code}，{s.reset_code_minutes} 分钟内有效。若非本人操作请忽略。",
            )
            return {"dev_mode": False,
                    "message": "验证码已发送至你的邮箱，5 分钟内有效"}
        except Exception as e:
            logger.error("发送验证码邮件失败: %s", e)
            raise biz_error("MAIL_SEND_FAILED", "验证码邮件发送失败，请稍后重试", 503)
    # 演示环境：未配置 SMTP，不冒充发信成功，验证码直接回传并同步写入日志
    logger.warning("【演示】未配置 SMTP，验证码 %s（邮箱 %s）未真实发送", code, email)
    return {
        "dev_mode": True, "dev_code": code,
        "message": "演示模式：邮件服务未配置，验证码未真实发送，请直接使用下方验证码完成演示",
    }


@router.post("/password-reset/request", status_code=202)
def request_reset(body: ResetRequestIn, db: Session = Depends(get_db)):
    normalized_email = str(body.email).lower()
    user = db.execute(select(User).where(User.email == normalized_email)).scalar_one_or_none()
    if user is None:
        raise biz_error("EMAIL_NOT_FOUND", "该邮箱未注册", 404)
    return _send_reset_code(db, normalized_email)


@router.post("/password-reset/confirm")
def confirm_reset(body: ResetConfirmIn, db: Session = Depends(get_db)):
    normalized_email = str(body.email).lower()
    user = db.execute(select(User).where(User.email == normalized_email)).scalar_one_or_none()
    if user is None:
        raise biz_error("EMAIL_NOT_FOUND", "该邮箱未注册", 404)
    row = db.execute(
        select(PasswordResetCode)
        .where(PasswordResetCode.email == normalized_email, PasswordResetCode.used.is_(False))
        .order_by(PasswordResetCode.id.desc())
    ).scalars().first()
    if row is None or row.expires_at < timeutil.now() or not verify_code(body.code, row.code_hash):
        raise biz_error("INVALID_CODE", "验证码无效或已过期，请重新获取")
    row.used = True
    user.password_hash = hash_password(body.new_password)
    user.failed_login_count = 0
    user.locked_until = None
    db.commit()
    return {"message": "密码已重置，请使用新密码登录"}
