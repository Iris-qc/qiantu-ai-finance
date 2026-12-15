from datetime import datetime

from sqlalchemy import BigInteger, Boolean, Date, DateTime, ForeignKey, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from ...db.session import Base


class Account(Base):
    """资产账户：现金 / 银行卡 / 支付宝 / 微信 / 储蓄目标 / 其他。

    账户余额 = initial_cents + Σ(该账户收入) - Σ(该账户支出) + Σ(转入) - Σ(转出)。
    kind='savings' 的账户即储蓄目标账户，target_cents/deadline 用于进度展示；
    总资产 = Σ账户余额，与旧的初始资产 + Σ收入 - Σ支出 + Σ校准口径一致。
    """
    __tablename__ = "accounts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    name: Mapped[str] = mapped_column(String(40), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)  # cash|bank|alipay|wechat|savings|other
    initial_cents: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    target_cents: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    deadline: Mapped[datetime | None] = mapped_column(Date, nullable=True)
    note: Mapped[str | None] = mapped_column(String(200))
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
