"""notification soft delete

为提醒增加软删除列，用户删除后留墓碑，避免同步再次生成同一条提醒。

Revision ID: d5f7a9c1b3e2
Revises: c9e4a7b2d6f8
Create Date: 2026-12-17
"""
from alembic import op
import sqlalchemy as sa

revision = "d5f7a9c1b3e2"
down_revision = "c9e4a7b2d6f8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("notifications", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("notifications", "deleted_at")
