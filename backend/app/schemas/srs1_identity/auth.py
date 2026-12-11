"""认证相关 schema。"""
import re
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

PASSWORD_RE = re.compile(r"^[A-Za-z0-9_!@#$%^*()+.-]{8,20}$")


class RegisterIn(BaseModel):
    username: str = Field(description="唯一用户名，支持中文，长度不限，注册后不可修改")
    password: str = Field(description="8-20 位，需同时包含字母和数字")
    email: EmailStr = Field(description="注册邮箱，合法格式且全局唯一，用于找回密码与验证码登录")
    code: str = Field(pattern=r"^\d{6}$", description="发往注册邮箱的 6 位验证码")

    @field_validator("username")
    @classmethod
    def check_username(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("用户名不能为空")
        return v

    @field_validator("password")
    @classmethod
    def check_password(cls, v: str) -> str:
        if not PASSWORD_RE.match(v):
            raise ValueError("密码需为 8-20 位，仅限字母、数字及 _!@#$%^*()+.-")
        if not re.search(r"[A-Za-z]", v) or not re.search(r"[0-9]", v):
            raise ValueError("密码需同时包含字母和数字")
        return v


class AvailabilityOut(BaseModel):
    """注册前的即时查重结果：None 表示本次没有查这一项。"""
    username_available: bool | None = None
    email_available: bool | None = None


class LoginIn(BaseModel):
    username: str
    password: str


class EmailCodeRequestIn(BaseModel):
    email: EmailStr
    purpose: Literal["register", "login", "bind"] = Field(description="register=注册验证；login=验证码登录；bind=更换邮箱")


class EmailCodeLoginIn(BaseModel):
    email: EmailStr
    code: str = Field(pattern=r"^\d{6}$", description="6 位数字验证码")


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: "UserOut"


class ResetRequestIn(BaseModel):
    email: EmailStr


class ResetConfirmIn(BaseModel):
    email: EmailStr
    code: str = Field(pattern=r"^\d{6}$", description="6 位数字验证码")
    new_password: str

    @field_validator("new_password")
    @classmethod
    def check_password(cls, v: str) -> str:
        if not PASSWORD_RE.match(v):
            raise ValueError("密码需为 8-20 位，仅限字母、数字及 _!@#$%^*()+.-")
        if not re.search(r"[A-Za-z]", v) or not re.search(r"[0-9]", v):
            raise ValueError("密码需同时包含字母和数字")
        return v


from .common import UserOut  # noqa: E402

TokenOut.model_rebuild()
