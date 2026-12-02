"""提醒中心：三类提醒共存、筛选、未读数与非法参数校验（D-2 联调用例）。"""
from datetime import date, timedelta

import pytest

from app.services.notify import upsert_notification

from .conftest import auth_header, make_bill


def _list(client, token, **params):
    return client.get("/api/notifications", params=params, headers=auth_header(token)).json()


def test_three_kinds_coexist_and_filter(client, user1):
    token = user1["token"]
    month = date.today().strftime("%Y-%m")
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    exp = next(c for c in cats if c["kind"] == "expense")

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
