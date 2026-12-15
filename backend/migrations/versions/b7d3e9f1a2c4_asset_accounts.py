"""资产账户体系：accounts / transfers 表，账单与目标关联账户。

Revision ID: b7d3e9f1a2c4
Revises: a3c8f1d6e742
"""
from alembic import op
import sqlalchemy as sa

revision = "b7d3e9f1a2c4"
down_revision = "a3c8f1d6e742"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "accounts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("initial_cents", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("target_cents", sa.BigInteger(), nullable=True),
        sa.Column("deadline", sa.Date(), nullable=True),
        sa.Column("note", sa.String(200), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_accounts_user_id", "accounts", ["user_id"])
    op.create_table(
        "transfers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("from_account_id", sa.Integer(), sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("to_account_id", sa.Integer(), sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False),
        sa.Column("amount_cents", sa.BigInteger(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("note", sa.String(200), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_transfers_user_id", "transfers", ["user_id"])
    op.create_index("ix_transfers_occurred_at", "transfers", ["occurred_at"])
    op.add_column("bills", sa.Column("account_id", sa.Integer(), sa.ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True))
    op.create_index("ix_bills_account_id", "bills", ["account_id"])
    op.add_column("goals", sa.Column("account_id", sa.Integer(), sa.ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True))
    op.create_index("ix_goals_account_id", "goals", ["account_id"])

    # 数据回填：给每个已有档案的用户建一个默认现金账户，初始余额取原 initial_assets_cents，
    # 历史账单全部归到这个账户，保证总资产口径不变。
    conn = op.get_bind()
    profiles = conn.execute(sa.text(
        "SELECT user_id, initial_assets_cents, initialized FROM profiles"
    )).fetchall()
    for user_id, initial_cents, initialized in profiles:
        base = int(initial_cents) if initialized else 0
        result = conn.execute(sa.text(
            "INSERT INTO accounts (user_id, name, kind, initial_cents, sort_order, is_default, "
            "created_at, updated_at) VALUES (:uid, '现金', 'cash', :base, 0, true, now(), now()) "
            "RETURNING id"
        ), {"uid": user_id, "base": base})
        account_id = result.scalar_one()
        conn.execute(sa.text("UPDATE bills SET account_id = :aid WHERE user_id = :uid"),
                     {"aid": account_id, "uid": user_id})


def downgrade() -> None:
    op.drop_index("ix_goals_account_id", table_name="goals")
    op.drop_column("goals", "account_id")
    op.drop_index("ix_bills_account_id", table_name="bills")
    op.drop_column("bills", "account_id")
    op.drop_index("ix_transfers_occurred_at", table_name="transfers")
    op.drop_index("ix_transfers_user_id", table_name="transfers")
    op.drop_table("transfers")
    op.drop_index("ix_accounts_user_id", table_name="accounts")
    op.drop_table("accounts")
