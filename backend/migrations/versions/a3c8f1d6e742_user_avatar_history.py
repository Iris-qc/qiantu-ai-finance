"""用户历史头像

Revision ID: a3c8f1d6e742
Revises: f2a7c4e9b1d6
"""
from alembic import op
import sqlalchemy as sa

revision = "a3c8f1d6e742"
down_revision = "f2a7c4e9b1d6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("avatar_history", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "avatar_history")
