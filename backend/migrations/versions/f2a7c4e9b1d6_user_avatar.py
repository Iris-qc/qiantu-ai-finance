"""用户头像

Revision ID: f2a7c4e9b1d6
Revises: e7b2d4c9a156
"""
from alembic import op
import sqlalchemy as sa

revision = "f2a7c4e9b1d6"
down_revision = "e7b2d4c9a156"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("avatar_url", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "avatar_url")
