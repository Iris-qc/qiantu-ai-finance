"""提醒中心：多类提醒共存、筛选、未读数与非法参数校验（D-2 联调用例）。"""
from datetime import date, timedelta

import pytest

from app.services.notify import upsert_notification

from .conftest import auth_header, make_bill, register


def _list(client, token, **params):
    return client.get("/api/notifications", params=params, headers=auth_header(token)).json()


def test_three_kinds_coexist_and_filter(client, user1):
    token = user1["token"]
    month = date.today().strftime("%Y-%m")
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    exp = next(c for c in cats if c["kind"] == "expense")
    # 先记本月生活费，撤掉生活费提醒，避免干扰本用例的三类断言
    inc = next(c for c in cats if c["kind"] == "income" and c["name"] == "生活费")
    make_bill(client, token, bill_type="income", amount_cents=200000,
              category_id=inc["id"])

    # 1) 预算提醒：预算 100 元，支出 90 元 → 接近上限
    client.put("/api/budgets", json={"month": month, "scope": "total",
                                     "amount_cents": 10000, "threshold_percent": 80},
               headers=auth_header(token))
    make_bill(client, token, amount_cents=9000, category_id=exp["id"])

    # 2) 异常消费提醒：单笔 499 元 → 超过绝对阈值
    make_bill(client, token, amount_cents=49900, category_id=exp["id"])

    # 3) 储蓄目标提醒：截止日期已过 → 逾期
    r = client.post("/api/goals", json={
        "name": "买相机", "target_cents": 100000, "current_cents": 0,
        "deadline": (date.today() - timedelta(days=1)).isoformat(),
    }, headers=auth_header(token))
    assert r.status_code == 201, r.text

    data = _list(client, token)
    kinds = {n["kind"] for n in data["items"]}
    assert {"budget", "anomaly", "goal"}.issubset(kinds)
    assert kinds - {"budget", "anomaly", "goal"} <= {"allowance"}
    assert data["unread_count"] == 3
    # 生活费那条是已记账状态，已读不占未读
    for n in data["items"]:
        if n["kind"] == "allowance":
            assert n["read_at"] is not None

    for kind in ("budget", "anomaly", "goal"):
        filtered = _list(client, token, kind=kind)
        assert filtered["total"] >= 1
        assert all(n["kind"] == kind for n in filtered["items"])

    # 全部已读：返回更新条数，未读数归零
    ack = client.post("/api/notifications/read-all", headers=auth_header(token)).json()
    assert ack["updated"] == 3
    assert _list(client, token)["unread_count"] == 0


def test_notification_kind_validation(client, user1):
    token = user1["token"]
    r = client.get("/api/notifications", params={"kind": "unknown"},
                   headers=auth_header(token))
    assert r.status_code == 422


def test_notification_service_rejects_illegal_fields(db_session):
    with pytest.raises(ValueError):
        upsert_notification(db_session, 1, kind="other", level="info",
                            dedup_key="k", title="t", content="c")
    with pytest.raises(ValueError):
        upsert_notification(db_session, 1, kind="budget", level="fatal",
                            dedup_key="k", title="t", content="c")
    with pytest.raises(ValueError):
        upsert_notification(db_session, 1, kind="budget", level="info",
                            dedup_key="x" * 81, title="t", content="c")


def _allowance_items(client, h):
    return client.get("/api/notifications", params={"kind": "allowance"},
                      headers=h).json()["items"]


def _inc_cat(client, h):
    cats = client.get("/api/categories", headers=h).json()
    return next(c for c in cats if c["kind"] == "income" and c["name"] == "生活费")


def _init(client, h, day=16):
    return client.put("/api/profile/init", json={
        "initial_assets_cents": 100000, "allowance_cents": 200000, "allowance_day": day,
    }, headers=h)


def test_allowance_unpaid_then_paid_keeps_both(client):
    """进窗口生成未记账未读；记账后生成已记账已读，旧的未记账那条标灰保留。"""
    from datetime import datetime
    from unittest.mock import patch
    from app.core import timeutil
    from app.services.srs9_alerts import allowance as svc

    token = register(client, username="al_unpaid_paid")["access_token"]
    h = auth_header(token)
    _init(client, h, day=16)
    at = datetime(2026, 6, 16, 12, 0, tzinfo=timeutil.app_tz())

    with patch.object(svc, "now", return_value=at):
        client.get("/api/profile", headers=h)
    items = _allowance_items(client, h)
    assert len(items) == 1
    assert items[0]["title"] == "本月生活费还没记账"
    assert items[0]["read_at"] is None

    cat = _inc_cat(client, h)
    make_bill(client, token, bill_type="income", amount_cents=200000,
              category_id=cat["id"], occurred_at="2026-06-16T10:00:00+08:00")
    with patch.object(svc, "now", return_value=at):
        client.get("/api/profile", headers=h)
    items = _allowance_items(client, h)
    assert len(items) == 2  # 历史保留，两条共存
    paid = next(n for n in items if "已记账" in n["title"])
    unpaid = next(n for n in items if "还没记账" in n["title"])
    assert paid["read_at"] is not None and paid["bill_id"] is not None
    assert unpaid["read_at"] is not None  # 标灰


def test_allowance_window_starts_early(client):
    """发放日前4天不提醒，前3天起提醒，发放日后未记账仍是同一条。"""
    from datetime import datetime
    from unittest.mock import patch
    from app.core import timeutil
    from app.services.srs9_alerts import allowance as svc

    token = register(client, username="al_window")["access_token"]
    h = auth_header(token)
    _init(client, h, day=16)

    def at(day):
        return datetime(2026, 6, day, 12, 0, tzinfo=timeutil.app_tz())

    with patch.object(svc, "now", return_value=at(12)):
        client.get("/api/profile", headers=h)
    assert _allowance_items(client, h) == []

    with patch.object(svc, "now", return_value=at(13)):
        client.get("/api/profile", headers=h)
    got = _allowance_items(client, h)
    assert len(got) == 1 and "16" in got[0]["content"]

    with patch.object(svc, "now", return_value=at(20)):
        client.get("/api/profile", headers=h)
    assert len(_allowance_items(client, h)) == 1  # 同周期同状态幂等


def test_allowance_day_change_grays_old_and_recreates(client):
    """改发放日：旧周期标灰保留，新周期临近时生成新的一条未读提醒。"""
    from datetime import datetime
    from unittest.mock import patch
    from app.core import timeutil
    from app.services.srs9_alerts import allowance as svc

    token = register(client, username="al_day_change")["access_token"]
    h = auth_header(token)
    _init(client, h, day=16)
    at16 = datetime(2026, 6, 16, 12, 0, tzinfo=timeutil.app_tz())

    with patch.object(svc, "now", return_value=at16):
        client.get("/api/profile", headers=h)
    assert len(_allowance_items(client, h)) == 1

    # 改成 25 号：16 号不在窗口(22 起)，旧提醒标灰保留，无新提醒
    with patch.object(svc, "now", return_value=at16):
        r = client.put("/api/profile", json={"allowance_cents": 200000,
                                             "allowance_day": 25}, headers=h)
    assert r.status_code == 200
    old = _allowance_items(client, h)
    assert len(old) == 1 and old[0]["read_at"] is not None

    # 临近 25 号：生成新的一条未读，旧的仍保留
    at24 = datetime(2026, 6, 24, 12, 0, tzinfo=timeutil.app_tz())
    with patch.object(svc, "now", return_value=at24):
        client.get("/api/profile", headers=h)
    items = _allowance_items(client, h)
    assert len(items) == 2
    assert any(n["read_at"] is None and "25" in n["content"] for n in items)


def test_allowance_old_record_does_not_block_new_cycle(client):
    """16号已记账，改到19号后临近应重新提醒，16号那笔不算19号周期。"""
    from datetime import datetime
    from unittest.mock import patch
    from app.core import timeutil
    from app.services.srs9_alerts import allowance as svc

    token = register(client, username="al_new_cycle")["access_token"]
    h = auth_header(token)
    _init(client, h, day=16)
    cat = _inc_cat(client, h)
    at16 = datetime(2026, 6, 16, 12, 0, tzinfo=timeutil.app_tz())

    # 16 号记了生活费
    with patch.object(svc, "now", return_value=at16):
        make_bill(client, token, bill_type="income", amount_cents=200000,
                  category_id=cat["id"], occurred_at="2026-06-16T10:00:00+08:00")
        client.get("/api/profile", headers=h)
    assert any("已记账" in n["title"] for n in _allowance_items(client, h))

    # 改到 19 号
    with patch.object(svc, "now", return_value=at16):
        client.put("/api/profile", json={"allowance_cents": 200000,
                                         "allowance_day": 19}, headers=h)
    # 临近 19 号（16 号起进窗口）
    at17 = datetime(2026, 6, 17, 12, 0, tzinfo=timeutil.app_tz())
    with patch.object(svc, "now", return_value=at17):
        client.get("/api/profile", headers=h)
    items = _allowance_items(client, h)
    assert any(n["read_at"] is None and "还没记账" in n["title"] and "19" in n["content"]
               for n in items)


def test_allowance_delete_not_resurrect_and_limit(client, db_session):
    """用户删除的提醒不被同步复活；超过 50 条上限时清理最旧的。"""
    from datetime import datetime
    from unittest.mock import patch
    from app.core import timeutil
    from app.services.srs9_alerts import allowance as svc
    from app.services.notify import upsert_notification
    from app.models import Notification, User
    from sqlalchemy import func, select

    token = register(client, username="al_delete")["access_token"]
    h = auth_header(token)
    _init(client, h, day=16)
    at = datetime(2026, 6, 16, 12, 0, tzinfo=timeutil.app_tz())
    with patch.object(svc, "now", return_value=at):
        client.get("/api/profile", headers=h)
    items = _allowance_items(client, h)
    nid = items[0]["id"]

    # 单条删除后不再显示，再同步也不复活
    assert client.delete(f"/api/notifications/{nid}", headers=h).status_code == 200
    assert _allowance_items(client, h) == []
    with patch.object(svc, "now", return_value=at):
        client.get("/api/profile", headers=h)
    assert _allowance_items(client, h) == []

    # 造 55 条，验证上限 50（连同上一条墓碑共 56 条，活跃数应为 50）
    uid = db_session.execute(select(User.id).where(User.username == "al_delete")).scalar_one()
    for i in range(55):
        upsert_notification(db_session, uid, kind="goal", level="info",
                            dedup_key=f"bulk:{i}", title="t", content="c")
    db_session.commit()
    cnt = db_session.execute(select(func.count(Notification.id)).where(
        Notification.user_id == uid, Notification.deleted_at.is_(None)
    )).scalar_one()
    assert cnt == 50
