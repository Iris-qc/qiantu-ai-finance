"""储蓄目标、异常消费提醒、报告与 PDF。"""
from datetime import date, timedelta

from app.services import reports as report_svc

from .conftest import auth_header, make_bill


def test_goal_metrics(client, user1):
    token = user1["token"]
    r = client.post("/api/goals", json={
        "name": "买电脑", "target_cents": 400000, "current_cents": 100000,
        "deadline": (date.today() + timedelta(days=30)).isoformat(),
    }, headers=auth_header(token))
    assert r.status_code == 201
    g = r.json()
    assert g["progress_percent"] == 25
    assert g["remaining_cents"] == 300000
    assert g["days_left"] == 30
    assert g["suggested_daily_cents"] == 10000  # 300000/30
    # 更新已存金额
    r = client.patch(f"/api/goals/{g['id']}", json={"current_cents": 200000},
                     headers=auth_header(token))
    assert r.json()["progress_percent"] == 50
    # 逾期目标
    r = client.post("/api/goals", json={
        "name": "过期目标", "target_cents": 100000, "current_cents": 0,
        "deadline": (date.today() - timedelta(days=1)).isoformat(),
    }, headers=auth_header(token))
    assert r.json()["risk"] == "overdue"
    # 目标逾期产生提醒
    ns = client.get("/api/notifications", headers=auth_header(token)).json()
    assert any(n["kind"] == "goal" for n in ns["items"])


def test_anomaly_single_bill(client, user1):
    token = user1["token"]
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    # 超过 300 元单笔阈值
    r = make_bill(client, token, amount_cents=49900, categories=cats)
    assert r.status_code == 201
    ns = client.get("/api/notifications", headers=auth_header(token)).json()
    anoms = [n for n in ns["items"] if n["kind"] == "anomaly"]
    assert len(anoms) >= 1
    assert any(n["bill_id"] == r.json()["id"] for n in anoms)

    # 小金额不触发
    make_bill(client, token, amount_cents=500, categories=cats)
    ns = client.get("/api/notifications", headers=auth_header(token)).json()
    assert len([n for n in ns["items"] if n["kind"] == "anomaly"]) == len(anoms)


def test_anomaly_dedup_on_repeat(client, user1):
    token = user1["token"]
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    r = make_bill(client, token, amount_cents=49900, categories=cats)
    bill_id = r.json()["id"]
    ns = client.get("/api/notifications", headers=auth_header(token)).json()
    nid = next(n["id"] for n in ns["items"] if n["kind"] == "anomaly" and n["bill_id"] == bill_id)
    assert client.post(f"/api/notifications/{nid}/read", headers=auth_header(token)).status_code == 200
    # 多次编辑同一笔账单不产生重复提醒；内容未变时保持已读状态
    for _ in range(2):
        client.patch(f"/api/bills/{bill_id}", json={"note": "改备注"},
                     headers=auth_header(token))
    ns = client.get("/api/notifications", headers=auth_header(token)).json()
    hits = [n for n in ns["items"] if n["kind"] == "anomaly" and n["bill_id"] == bill_id]
    assert len(hits) == 1 and hits[0]["read_at"] is not None


def _anomaly_titles(client, token) -> list[str]:
    ns = client.get("/api/notifications", headers=auth_header(token)).json()
    return [n["title"] for n in ns["items"] if n["kind"] == "anomaly"]


def test_anomaly_absolute_threshold_boundary(client, user1):
    token = user1["token"]
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    # 恰好 300 元：规则为「超过」，不触发
    make_bill(client, token, amount_cents=30000, categories=cats)
    assert _anomaly_titles(client, token) == []
    # 300.01 元：触发单笔异常
    make_bill(client, token, amount_cents=30001, categories=cats)
    assert len(_anomaly_titles(client, token)) == 1


def test_anomaly_relative_threshold_boundary(client, user1):
    token = user1["token"]
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    # 近 30 天 5 笔各 10 元 → 均值 10 元，样本数达标
    for days_ago in range(9, 4, -1):
        make_bill(client, token, amount_cents=1000, categories=cats,
                  occurred_at=(date.today() - timedelta(days=days_ago)).isoformat()
                  + "T10:00:00+08:00")
    # 超过 3 倍均值：触发（先测触发，避免 30 元账单抬高样本均值）
    r = make_bill(client, token, amount_cents=3100, categories=cats)
    assert len(_anomaly_titles(client, token)) == 1
    # 删除后清除提醒
    client.delete(f"/api/bills/{r.json()['id']}", headers=auth_header(token))
    assert _anomaly_titles(client, token) == []
    # 恰好 3 倍均值：不触发
    make_bill(client, token, amount_cents=3000, categories=cats)
    assert _anomaly_titles(client, token) == []


def test_anomaly_day_rule_and_delete_cleanup(client, user1):
    token = user1["token"]
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    # 29 天前 30 元 → 近 30 天日均 1 元
    make_bill(client, token, amount_cents=3000, categories=cats,
              occurred_at=(date.today() - timedelta(days=29)).isoformat() + "T10:00:00+08:00")
    # 当日合计恰好 100 元：未超过绝对下限，不触发日异常
    r = make_bill(client, token, amount_cents=10000, categories=cats)
    assert not any("当日消费明显偏高" in t for t in _anomaly_titles(client, token))
    # 再加 1 元 → 当日 101 元 > 100 元下限且 > 2 倍日均，触发日异常
    make_bill(client, token, amount_cents=100, categories=cats)
    assert any("当日消费明显偏高" in t for t in _anomaly_titles(client, token))

    # 删除一笔账单使当日合计回到 100 元（不再超过下限）→ 日提醒应被清除
    client.delete(f"/api/bills/{r.json()['id']}", headers=auth_header(token))
    assert not any("当日消费明显偏高" in t for t in _anomaly_titles(client, token))


def test_notification_total_and_pagination(client, user1):
    token = user1["token"]
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    for _ in range(3):
        make_bill(client, token, amount_cents=49900, categories=cats)

    full = client.get("/api/notifications", headers=auth_header(token)).json()
    assert full["total"] == len(full["items"])
    assert full["unread_count"] == full["total"]

    page1 = client.get("/api/notifications", params={"page": 1, "page_size": 2},
                       headers=auth_header(token)).json()
    assert len(page1["items"]) == 2
    assert page1["total"] == full["total"]
    page2 = client.get("/api/notifications", params={"page": 2, "page_size": 2},
                       headers=auth_header(token)).json()
    assert len(page2["items"]) == full["total"] - 2
    # 未读角标接口
    assert client.get("/api/notifications/unread-count",
                      headers=auth_header(token)).json()["count"] == full["unread_count"]


def test_report_invalid_period(client, user1):
    token = user1["token"]
    r = client.post("/api/reports/generate", json={
        "report_type": "monthly", "period_start": "2026-11-30", "period_end": "2026-11-01",
    }, headers=auth_header(token))
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "INVALID_RANGE"


def test_semester_option_across_january_gap():
    # 1 月 25 日处于秋季学期结束（1 月 20 日）与春季学期开始（2 月 20 日）之间，
    # 应回落到最近结束的秋季学期，而不是未来的春季学期。
    semester = report_svc._semesters(date(2026, 1, 25), 1)[0]
    assert semester["start"] == date(2025, 9, 1)
    assert semester["end"] == date(2026, 1, 20)


def test_report_monthly_and_pdf(client, user1):
    token = user1["token"]
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    make_bill(client, token, amount_cents=12000, categories=cats)
    make_bill(client, token, bill_type="income", amount_cents=200000, categories=cats)

    month = date.today().strftime("%Y-%m")
    r = client.post("/api/reports/generate", json={"report_type": "monthly",
                                                   "period_start": month},
                    headers=auth_header(token))
    assert r.status_code == 201
    rep = r.json()
    assert rep["content"]["summary"]["expense_cents"] == 12000
    assert rep["content"]["summary"]["income_cents"] == 200000
    assert rep["content"]["categories"][0]["amount_cents"] == 12000

    # 列表与详情
    lst = client.get("/api/reports", headers=auth_header(token)).json()
    assert lst["items"][0]["id"] == rep["id"]
    assert client.get(f"/api/reports/{rep['id']}", headers=auth_header(token)).status_code == 200

    # PDF 真实生成并可下载
    pdf = client.get(f"/api/reports/{rep['id']}/pdf", headers=auth_header(token))
    assert pdf.status_code == 200
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content[:5] == b"%PDF-"
    # 再次下载走缓存（has_pdf 变 True）
    assert client.get(f"/api/reports/{rep['id']}", headers=auth_header(token)).json()["has_pdf"]


def test_report_period_options(client, user1):
    r = client.get("/api/reports/periods", headers=auth_header(user1["token"]))
    assert r.status_code == 200
    body = r.json()
    assert len(body["monthly"]) == 12
    assert len(body["semesters"]) >= 1
    assert body["years"]


def test_notification_read(client, user1):
    token = user1["token"]
    cats = client.get("/api/categories", headers=auth_header(token)).json()
    make_bill(client, token, amount_cents=49900, categories=cats)
    ns = client.get("/api/notifications", headers=auth_header(token)).json()
    assert ns["unread_count"] >= 1
    nid = ns["items"][0]["id"]
    assert client.post(f"/api/notifications/{nid}/read",
                       headers=auth_header(token)).json()["read_at"]
    ns = client.get("/api/notifications", params={"unread_only": True},
                    headers=auth_header(token)).json()
    assert all(i["id"] != nid for i in ns["items"])
    # 全部已读
    client.post("/api/notifications/read-all", headers=auth_header(token))
    assert client.get("/api/notifications", headers=auth_header(token)).json()["unread_count"] == 0
