"""把迁移前已有的储蓄目标接入账户体系。

按需求，储蓄目标的已存金额要计入总资产，因此为目标建立 savings 账户，
初始余额取目标的 current_cents，总资产会相应增加（这是预期行为）。

Revision ID: c9e4a7b2d6f8
Revises: b7d3e9f1a2c4
"""
from alembic import op
import sqlalchemy as sa

revision = "c9e4a7b2d6f8"
down_revision = "b7d3e9f1a2c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    goals = conn.execute(sa.text(
        "SELECT id, user_id, name, current_cents, target_cents, deadline, note "
        "FROM goals WHERE account_id IS NULL AND current_cents > 0"
    )).fetchall()
    for gid, uid, name, current, target, deadline, note in goals:
        result = conn.execute(sa.text(
            "INSERT INTO accounts (user_id, name, kind, initial_cents, target_cents, deadline, note, "
            "sort_order, is_default, created_at, updated_at) "
            "VALUES (:uid, :name, 'savings', :amt, :target, :deadline, :note, 1, false, now(), now()) "
            "RETURNING id"
        ), {"uid": uid, "name": name, "amt": int(current), "target": target,
            "deadline": deadline, "note": note})
        acc_id = result.scalar_one()
        conn.execute(sa.text("UPDATE goals SET account_id = :aid WHERE id = :gid"),
                     {"aid": acc_id, "gid": gid})


def downgrade() -> None:
    conn = op.get_bind()
    rows = conn.execute(sa.text(
        "SELECT g.id, g.account_id FROM goals g JOIN accounts a ON a.id = g.account_id "
        "WHERE a.kind = 'savings'"
    )).fetchall()
    for gid, acc_id in rows:
        conn.execute(sa.text("UPDATE goals SET account_id = NULL WHERE id = :gid"), {"gid": gid})
        conn.execute(sa.text("DELETE FROM accounts WHERE id = :aid"), {"aid": acc_id})
