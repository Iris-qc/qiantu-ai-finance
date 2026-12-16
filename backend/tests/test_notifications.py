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
    assert kinds == {"budget", "anomaly", "goal"}
    assert data["total"] == 3
    assert data["unread_count"] == 3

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


def test_allowance_reminder_on_payday(client):
    """发放日当天未记生活费 → 生成未读提醒；记了当月生活费 → 提醒保留并标记已记账已读。"""
    from unittest.mock import patch

    from app.core import timeutil

    token = register(client, username="allowance_user")["access_token"]
    h = auth_header(token)
    today = timeutil.now().date()
    client.put("/api/profile/init", json={
        "initial_assets_cents": 100000,
        "allowance_cents": 200000,
        "allowance_day": today.day,
    }, headers=h)

    from app.services.srs9_alerts import allowance as allowance_svc
    fake_now = __import__("datetime").datetime(
        today.year, today.month, today.day, 12, 0, tzinfo=timeutil.app_tz())
    with patch.object(allowance_svc, "now", return_value=fake_now):
        r = client.get("/api/profile", headers=h)
        assert r.status_code == 200
        items = client.get("/api/notifications", params={"kind": "allowance"}, headers=h).json()["items"]
        assert len(items) == 1
        assert "生活费" in items[0]["title"]

        cats = client.get("/api/categories", headers=h).json()
        cat = next(c for c in cats if c["kind"] == "income" and c["name"] == "生活费")
        make_bill(client, token, bill_type="income", amount_cents=200000,
                  category_id=cat["id"])
        rest = client.get("/api/notifications", params={"kind": "allowance"}, headers=h).json()["items"]
        # 提醒常驻：记账后变"已记账"，标记已读（不占未读），并指向该笔账单
        assert len(rest) == 1
        assert "已记账" in rest[0]["title"]
        assert rest[0]["read_at"] is not None
        assert rest[0]["bill_id"] is not None


def test_allowance_window_starts_early_and_survives_payday(client):
    """发放日前3天起提醒，过了发放日未记账仍保留，记账后撤销。"""
    from datetime import datetime
    from unittest.mock import patch

    from app.core import timeutil
    from app.services.srs9_alerts import allowance as allowance_svc

    token = register(client, username="allowance_window")["access_token"]
    h = auth_header(token)
    client.put("/api/profile/init", json={
        "initial_assets_cents": 100000,
        "allowance_cents": 200000,
        "allowance_day": 16,
    }, headers=h)

    def fake_now(day):
        return datetime(2026, 6, day, 12, 0, tzinfo=timeutil.app_tz())

    def items():
        return client.get("/api/notifications", params={"kind": "allowance"},
                          headers=h).json()["items"]

    # 发放日前4天：还没进窗口，不提醒
    with patch.object(allowance_svc, "now", return_value=fake_now(12)):
        client.get("/api/profile", headers=h)
    assert items() == []

    # 发放日前3天：进入窗口，生成提醒
    with patch.object(allowance_svc, "now", return_value=fake_now(13)):
        client.get("/api/profile", headers=h)
    got = items()
    assert len(got) == 1
    assert "生活费" in got[0]["title"]
    assert "16" in got[0]["content"]

    # 发放日后几天仍未记账：提醒继续保留
    with patch.object(allowance_svc, "now", return_value=fake_now(20)):
        client.get("/api/profile", headers=h)
    assert len(items()) == 1

    # 记了本月生活费：提醒保留并标记已记账已读
    cats = client.get("/api/categories", headers=h).json()
    cat = next(c for c in cats if c["kind"] == "income" and c["name"] == "生活费")
    make_bill(client, token, bill_type="income", amount_cents=200000,
              category_id=cat["id"], occurred_at="2026-06-16T10:00:00+08:00")
    got = items()
    assert len(got) == 1
    assert "已记账" in got[0]["title"]
    assert got[0]["read_at"] is not None


def test_allowance_day_change_recomputes_immediately(client):
    """调整发放日后立即重算提醒，不等下次打开首页。"""
    from datetime import datetime
    from unittest.mock import patch

    from app.core import timeutil
    from app.services.srs9_alerts import allowance as allowance_svc

    token = register(client, username="allowance_day_change")["access_token"]
    h = auth_header(token)
    client.put("/api/profile/init", json={
        "initial_assets_cents": 100000,
        "allowance_cents": 200000,
        "allowance_day": 16,
    }, headers=h)

    fake_now = datetime(2026, 6, 16, 12, 0, tzinfo=timeutil.app_tz())

    def items():
        return client.get("/api/notifications", params={"kind": "allowance"},
                          headers=h).json()["items"]

    with patch.object(allowance_svc, "now", return_value=fake_now):
        client.get("/api/profile", headers=h)
    assert len(items()) == 1

    # 发放日改到 25 号：窗口变为 22 号起，16 号不该再提醒
    with patch.object(allowance_svc, "now", return_value=fake_now):
        r = client.put("/api/profile", json={"allowance_cents": 200000,
                                             "allowance_day": 25}, headers=h)
    assert r.status_code == 200
    assert items() == []

    # 发放日改回 17 号：窗口变为 14 号起，16 号应重新提醒
    with patch.object(allowance_svc, "now", return_value=fake_now):
        client.put("/api/profile", json={"allowance_cents": 200000,
                                         "allowance_day": 17}, headers=h)
    assert len(items()) == 1
    assert "17" in items()[0]["content"]


def test_allowance_clears_legacy_monthly_keys(client, db_session):
    """升级后旧版按月去重键的提醒应被清理，只保留一条新键提醒。"""
    from datetime import datetime
    from unittest.mock import patch

    from app.core import timeutil
    from app.services.srs9_alerts import allowance as allowance_svc
    from app.services.notify import upsert_notification

    token = register(client, username="allowance_legacy")["access_token"]
    h = auth_header(token)
    client.put("/api/profile/init", json={
        "initial_assets_cents": 100000,
        "allowance_cents": 200000,
        "allowance_day": 16,
    }, headers=h)

    # 用旧版去重键先造一条（旧版固定键，新版应清理）
    from app.models import User
    from sqlalchemy import select
    u = db_session.execute(select(User).where(User.username == "allowance_legacy")).scalar_one()
    upsert_notification(db_session, u.id, kind="allowance", level="info",
                        dedup_key=f"allowance:user{u.id}",
                        title="旧提醒", content="旧内容")
    db_session.commit()

    fake_now = datetime(2026, 6, 16, 12, 0, tzinfo=timeutil.app_tz())
    with patch.object(allowance_svc, "now", return_value=fake_now):
        client.get("/api/profile", headers=h)

    data = client.get("/api/notifications", params={"kind": "allowance"}, headers=h).json()
    assert data["total"] == 1
    assert "旧提醒" not in {n["title"] for n in data["items"]}


def test_allowance_old_record_does_not_block_new_cycle(client):
    """月初旧周期记过账，发放日改到月末后临近新发放日仍应重新提醒。"""
    from datetime import datetime
    from unittest.mock import patch

    from app.core import timeutil
    from app.services.srs9_alerts import allowance as allowance_svc

    token = register(client, username="allowance_new_cycle")["access_token"]
    h = auth_header(token)
    client.put("/api/profile/init", json={
        "initial_assets_cents": 100000,
        "allowance_cents": 200000,
        "allowance_day": 1,
    }, headers=h)

    def items():
        return client.get("/api/notifications", params={"kind": "allowance"},
                          headers=h).json()["items"]

    # 场景：某月 1 号发放，用户已记当月生活费（构成旧周期记录）
    cats = client.get("/api/categories", headers=h).json()
    cat = next(c for c in cats if c["kind"] == "income" and c["name"] == "生活费")
    make_bill(client, token, bill_type="income", amount_cents=200000,
              category_id=cat["id"], occurred_at="2026-06-01T10:00:00+08:00")

    # 把发放日从 1 号改到 30 号；当前时间仍是 6 月，1 号那笔账落在窗口(27 号)之前
    fake_now = datetime(2026, 6, 2, 12, 0, tzinfo=timeutil.app_tz())
    with patch.object(allowance_svc, "now", return_value=fake_now):
        r = client.put("/api/profile", json={"allowance_cents": 200000,
                                             "allowance_day": 30}, headers=h)
    assert r.status_code == 200

    # 临近 30 号（27 号起进入窗口）：应重新出现提醒，内容含新发放日 30
    near = datetime(2026, 6, 27, 12, 0, tzinfo=timeutil.app_tz())
    with patch.object(allowance_svc, "now", return_value=near):
        client.get("/api/profile", headers=h)
    got = items()
    assert len(got) >= 1
    assert "30" in got[0]["content"]

    # 新周期（27 号之后）记了生活费：提醒保留并标记已记账已读
    make_bill(client, token, bill_type="income", amount_cents=200000,
              category_id=cat["id"], occurred_at="2026-06-28T10:00:00+08:00")
    with patch.object(allowance_svc, "now", return_value=near):
        client.get("/api/profile", headers=h)
    got = items()
    assert len(got) == 1
    assert "已记账" in got[0]["title"]
    assert got[0]["read_at"] is not None
