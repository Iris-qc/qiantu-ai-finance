"""用户财务档案 schema。金额一律为整数分（元 × 100）。"""
from datetime import date

from pydantic import BaseModel, EmailStr, Field, field_validator


class ProfileInitIn(BaseModel):
    """首次初始化：录入可支配资产基数、每月生活费、发放日。"""
    initial_assets_cents: int = Field(ge=0, description="当前可支配资产（分）")
    allowance_cents: int = Field(ge=0, description="每月生活费金额（分）")
    allowance_day: int = Field(ge=1, le=31, description="生活费每月发放日（1-31）")


class ProfileUpdateIn(BaseModel):
    allowance_cents: int = Field(ge=0)
    allowance_day: int = Field(ge=1, le=31)


class AvatarIn(BaseModel):
    """用户头像：压缩后的 data URL，传 null 表示移除头像。"""
    avatar_url: str | None = Field(default=None, max_length=400_000)

    @field_validator("avatar_url")
    @classmethod
    def check_avatar(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        if not v.startswith("data:image/jpeg;base64,"):
            raise ValueError("头像需为 JPEG 图片")
        if len(v) > 400_000:
            raise ValueError("头像图片过大，请重新选择")
        return v


class ProfileEmailIn(BaseModel):
    email: EmailStr = Field(description="待更换的新邮箱")
    code: str = Field(pattern=r"^\d{6}$", description="发送至新邮箱的 6 位验证码")


class CalibrateIn(BaseModel):
    actual_assets_cents: int = Field(ge=0, description="用户实际手持资产（分）")


class ProfileOut(BaseModel):
    initialized: bool
    initial_assets_cents: int
    allowance_cents: int
    allowance_day: int
    current_assets_cents: int
    total_income_cents: int
    total_expense_cents: int
    adjustment_cents: int
    days_to_next_allowance: int
    next_allowance_date: date
    suggested_daily_cents: int
