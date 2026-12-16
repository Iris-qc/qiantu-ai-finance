"""账户与转账 schema。金额一律为整数分。"""
from datetime import date, datetime

from pydantic import BaseModel, Field, field_validator

KINDS = (
    "cash", "credit_card", "debit_card", "fund", "stock", "investment",
    "virtual", "liability", "receivable", "savings", "other",
    "bank", "alipay", "wechat",  # 旧数据兼容，界面不再提供
)
KIND_PATTERN = "^(" + "|".join(KINDS) + ")$"


class AccountIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    kind: str = Field(pattern=KIND_PATTERN)
    initial_cents: int = Field(default=0, ge=0)
    target_cents: int | None = Field(default=None, ge=0)
    deadline: date | None = None
    note: str | None = Field(default=None, max_length=200)

    @field_validator("name", "note")
    @classmethod
    def strip_text(cls, v: str | None) -> str | None:
        return v.strip() or None if v is not None else None


class AccountUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=40)
    kind: str | None = Field(default=None, pattern=KIND_PATTERN)
    initial_cents: int | None = Field(default=None, ge=0)
    target_cents: int | None = Field(default=None, ge=0)
    deadline: date | None = None
    note: str | None = Field(default=None, max_length=200)
    sort_order: int | None = None


class AccountOut(BaseModel):
    model_config = {"from_attributes": True}
    id: int
    name: str
    kind: str
    initial_cents: int
    balance_cents: int
    target_cents: int | None
    deadline: date | None
    note: str | None
    sort_order: int
    is_default: bool


class TransferIn(BaseModel):
    from_account_id: int
    to_account_id: int
    amount_cents: int = Field(gt=0)
    occurred_at: datetime | None = None
    note: str | None = Field(default=None, max_length=200)


class TransferOut(BaseModel):
    model_config = {"from_attributes": True}
    id: int
    from_account_id: int
    to_account_id: int
    from_name: str = ""
    to_name: str = ""
    amount_cents: int
    occurred_at: datetime
    note: str | None
