"""邮箱验证码：找回密码 / 更换邮箱 / 验证码登录共用一条链路。"""
import logging
import secrets
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core import timeutil
from ..core.config import get_settings
from ..core.errors import biz_error
from ..core.security import hash_code, verify_code
from ..models import PasswordResetCode
from .providers import mail

logger = logging.getLogger(__name__)

_SUBJECTS = {
    "reset": "CSAIFM 找回密码验证码",
    "register": "CSAIFM 注册验证码",
    "bind": "CSAIFM 更换邮箱验证码",
    "login": "CSAIFM 登录验证码",
}


def issue_code(db: Session, email: str, purpose: str) -> dict:
    """生成验证码并存哈希；配置 SMTP 时真实发信，否则明确返回演示验证码。"""
    s = get_settings()
    code = f"{secrets.randbelow(1000000):06d}"
    db.add(PasswordResetCode(
        email=email, code_hash=hash_code(code), purpose=purpose,
        expires_at=timeutil.now() + timedelta(minutes=s.reset_code_minutes),
    ))
    db.commit()
    body = (f"你的验证码是 {code}，{s.reset_code_minutes} 分钟内有效。"
            "若非本人操作请忽略。")
    if s.has_smtp:
        try:
            mail.send_mail(email, _SUBJECTS.get(purpose, "CSAIFM 验证码"), body)
            return {"dev_mode": False,
                    "message": f"验证码已发送至 {email}，{s.reset_code_minutes} 分钟内有效"}
        except Exception as exc:
            logger.error("发送验证码邮件失败: %s", exc)
            raise biz_error("MAIL_SEND_FAILED", "验证码邮件发送失败，请稍后重试", 503)
    logger.warning("【演示】未配置 SMTP，验证码 %s（邮箱 %s，用途 %s）未真实发送", code, email, purpose)
    return {
        "dev_mode": True, "dev_code": code,
        "message": "邮件服务未配置，验证码未真实发送，请直接使用下方验证码完成验证",
    }


def consume_code(db: Session, email: str, purpose: str, code: str) -> bool:
    """校验并作废一条验证码；失败返回 False，不抛异常。"""
    row = db.execute(
        select(PasswordResetCode)
        .where(PasswordResetCode.email == email,
               PasswordResetCode.purpose == purpose,
               PasswordResetCode.used.is_(False))
        .order_by(PasswordResetCode.id.desc())
    ).scalars().first()
    if row is None or row.expires_at < timeutil.now() or not verify_code(code, row.code_hash):
        return False
    row.used = True
    db.commit()
    return True
