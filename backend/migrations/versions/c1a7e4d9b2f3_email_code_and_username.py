"""邮箱验证码用途 + 用户名不限长（支持中文）

Revision ID: c1a7e4d9b2f3
Revises: af33fd254bd3
"""
from alembic import op
import sqlalchemy as sa

revision = "c1a7e4d9b2f3"
down_revision = "af33fd254bd3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "password_reset_codes",
        sa.Column("purpose", sa.String(length=20), nullable=False, server_default="reset"),
    )
    op.alter_column("users", "username", type_=sa.Text(), existing_type=sa.String(length=20))


def downgrade() -> None:
    op.alter_column("users", "username", type_=sa.String(length=20), existing_type=sa.Text())
    op.drop_column("password_reset_codes", "purpose")
