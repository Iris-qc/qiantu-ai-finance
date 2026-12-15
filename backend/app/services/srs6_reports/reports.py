"""消费报告：月度 / 学期 / 年度（设计 6.7）。

周期规则：
- 月度：指定月（YYYY-MM）的自然月；不指定取上月（当月数据不完整）。
- 学期：由环境变量配置的秋季学期（默认 09-01 ~ 次年 01-20）与春季学期（02-20 ~ 07-10）；
  不指定时取当前所在或最近结束的学期。
- 年度：自然年；不指定取上一年（当年数据不完整）。
- 显式起止一律为闭区间 [period_start, period_end]，起始晚于结束即判为非法。
"""
import logging
import os
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.config import get_settings
from ...core.money import cents_to_yuan
from ...core.timeutil import app_tz, now, parse_date
from ...models import Bill, Budget, Goal, Notification, Report, User
from ..srs7_ai import ai_advice
from ..srs4_assets.assets import current_assets

logger = logging.getLogger(__name__)

TYPE_LABELS = {"monthly": "月度", "semester": "学期", "annual": "年度", "custom": "自定义"}


def _semester(year: int, kind: str) -> dict:
    """按配置推算某个学年学期窗口。fall 以起始自然年标识，spring 以结束自然年标识。"""
    s = get_settings()
    if kind == "fall":
        start = date(year, int(s.semester_fall_start[:2]), int(s.semester_fall_start[3:]))
        end = date(year + 1, int(s.semester_fall_end[:2]), int(s.semester_fall_end[3:]))
        label = f"{year}-{year + 1} 学年秋季学期"
    else:
        start = date(year, int(s.semester_spring_start[:2]), int(s.semester_spring_start[3:]))
        end = date(year, int(s.semester_spring_end[:2]), int(s.semester_spring_end[3:]))
        label = f"{year - 1}-{year} 学年春季学期"
    return {"label": label, "start": start, "end": end}


def _semesters(around: date, count: int = 4) -> list[dict]:
    """返回从当前（或最近结束）学期起的 count 个学期，按开始时间倒序。"""
    candidates = []
    for y in range(around.year - 2, around.year + 2):
        candidates.append(_semester(y, "fall"))
        candidates.append(_semester(y, "spring"))
    ordered = sorted(candidates, key=lambda item: item["start"], reverse=True)

    ongoing = [item for item in ordered if item["start"] <= around <= item["end"]]
    if ongoing:
        current = max(ongoing, key=lambda item: item["start"])
    else:
        past = [item for item in ordered if item["end"] < around]
        current = max(past, key=lambda item: item["end"]) if past else ordered[-1]
    return [item for item in ordered if item["start"] <= current["start"]][:count]


def _explicit_range(period_start: str, period_end: str) -> tuple[date, date, str]:
    start, end = parse_date(period_start), parse_date(period_end)
    if start > end:
        raise ValueError("报告周期不合法：起始日期晚于结束日期")
    return start, end, f"{period_start} ~ {period_end}"


def resolve_period(report_type: str, period_start: str | None, period_end: str | None) -> tuple[date, date, str]:
    today = now().date()
    if report_type == "monthly":
        if period_start and len(period_start) == 7:  # YYYY-MM
            y, m = map(int, period_start.split("-"))
            start = date(y, m, 1)
            end = date(y + (m // 12), m % 12 + 1, 1) - timedelta(days=1)
            return start, end, f"{y}年{m}月"
        if period_start and period_end:
            return _explicit_range(period_start, period_end)
        if period_start or period_end:
            raise ValueError("月报周期应为 YYYY-MM，或同时给出起止日期")
        # 默认：上月
        first_this = today.replace(day=1)
        end = first_this - timedelta(days=1)
        start = end.replace(day=1)
        return start, end, f"{start.year}年{start.month}月"
    if report_type == "semester":
        if period_start and period_end:
            return _explicit_range(period_start, period_end)
        if period_start or period_end:
            raise ValueError("学期报需同时给出起止日期")
        cur = _semesters(today, 1)[0]
        return cur["start"], cur["end"], cur["label"]
    if report_type == "annual":
        if period_start and len(period_start) == 4:
            y = int(period_start)
            return date(y, 1, 1), date(y, 12, 31), f"{y}年"
        if period_start and period_end:
            return _explicit_range(period_start, period_end)
        if period_start or period_end:
            raise ValueError("年报周期应为 YYYY，或同时给出起止日期")
        y = today.year - 1
        return date(y, 1, 1), date(y, 12, 31), f"{y}年"
    if report_type == "custom":
        if not (period_start and period_end):
            raise ValueError("自定义报告需选择起止日期")
        return _explicit_range(period_start, period_end)
    raise ValueError("未知报告类型")


def _range_bills(db: Session, user_id: int, start: date, end: date):
    start_dt = datetime(start.year, start.month, start.day, tzinfo=app_tz())
    end_dt = datetime(end.year, end.month, end.day, tzinfo=app_tz()) + timedelta(days=1)
    rows = db.execute(
        select(Bill).where(
            Bill.user_id == user_id,
            Bill.bill_type.in_(["income", "expense"]),
            Bill.occurred_at >= start_dt, Bill.occurred_at < end_dt,
        ).order_by(Bill.occurred_at)
    ).scalars().all()
    return rows, start_dt, end_dt


def build_content(db: Session, user: User, report_type: str, start: date, end: date, label: str) -> dict:
    rows, start_dt, end_dt = _range_bills(db, user.id, start, end)
    expense_total = sum(b.amount_cents for b in rows if b.bill_type == "expense")
    income_total = sum(b.amount_cents for b in rows if b.bill_type == "income")

    cat_map: dict[str, int] = {}
    for b in rows:
        if b.bill_type == "expense":
            cat_map[b.category_name] = cat_map.get(b.category_name, 0) + b.amount_cents
    categories = sorted(cat_map.items(), key=lambda kv: -kv[1])
    days = max((end - start).days + 1, 1)
    avg_daily = expense_total // days
    top_cat = categories[0][0] if categories else None
    max_day = None
    day_totals: dict[str, int] = {}
    for b in rows:
        if b.bill_type == "expense":
            k = b.occurred_at.astimezone(app_tz()).strftime("%m-%d")
            day_totals[k] = day_totals.get(k, 0) + b.amount_cents
    if day_totals:
        d, v = max(day_totals.items(), key=lambda kv: kv[1])
        max_day = {"day": d, "amount_cents": v}

    # 预算执行：区间内各月总预算合计 vs 区间支出
    months = set()
    cursor = start.replace(day=1)
    while cursor <= end:
        months.add(cursor)
        cursor = (cursor + timedelta(days=32)).replace(day=1)
    budget_rows = db.execute(
        select(Budget).where(Budget.user_id == user.id, Budget.scope == "total",
                             Budget.month_start.in_([m for m in months]))
    ).scalars().all()
    budget_exec = None
    if budget_rows:
        total_budget = sum(b.amount_cents for b in budget_rows)
        usage = int(round(expense_total * 100 / total_budget)) if total_budget else 0
        threshold = get_settings().budget_default_threshold
        budget_exec = {
            "total_cents": total_budget, "spent_cents": expense_total,
            "usage_percent": usage,
            "status": "exceeded" if usage > 100 else ("approaching" if usage >= threshold else "normal"),
        }

    # 异常消费：区间内触发过异常提醒的账单
    anomaly_bill_ids = set(db.execute(
        select(Notification.bill_id).where(
            Notification.user_id == user.id, Notification.kind == "anomaly",
            Notification.bill_id.isnot(None),
        )
    ).scalars().all())
    anomalies = [
        {"bill_id": b.id, "category_name": b.category_name, "amount_cents": b.amount_cents,
         "occurred_at": b.occurred_at.astimezone(app_tz()).strftime("%Y-%m-%d %H:%M"),
         "note": b.note}
        for b in rows if b.id in anomaly_bill_ids and b.bill_type == "expense"
    ]

    # 储蓄目标快照
    goals = db.execute(select(Goal).where(Goal.user_id == user.id)).scalars().all()
    goal_snapshot = [
        {"name": g.name, "target_cents": g.target_cents, "current_cents": g.current_cents,
         "progress_percent": int(round(g.current_cents * 100 / g.target_cents)) if g.target_cents else 0,
         "deadline": g.deadline.isoformat()}
        for g in goals
    ]

    assets = current_assets(db, user.id)
    # 建议生成失败按空串降级，不阻断报告（设计 6.7.2.6.2 错误处理）
    try:
        advice = ai_advice.local_advice(
            ai_advice.build_context(db, user.id), "帮我总结一下近期的消费情况"
        )["answer"]
    except Exception:
        logger.exception("报告建议生成失败，已降级为空建议")
        advice = ""

    return {
        "summary": {
            "period_label": label, "period_start": start.isoformat(), "period_end": end.isoformat(),
            "expense_cents": expense_total, "income_cents": income_total,
            "net_cents": income_total - expense_total, "bill_count": len(rows),
            "avg_daily_cents": avg_daily, "top_category": top_cat,
            "max_day": max_day, "current_assets_cents": assets,
        },
        "categories": [
            {"category_name": n, "amount_cents": a,
             "percent": round(a * 100 / expense_total, 1) if expense_total else 0.0}
            for n, a in categories
        ],
        "budget": budget_exec,
        "anomalies": anomalies,
        "goals": goal_snapshot,
        "advice": advice,
        "generated_at": now().isoformat(timespec="seconds"),
    }


def periods_options() -> dict:
    today = now().date()
    months = []
    for i in range(12):
        d = (today.replace(day=1) - timedelta(days=i * 32)).replace(day=1)
        months.append(f"{d.year}-{d.month:02d}")
    return {
        "monthly": months,
        "semesters": [
            {"label": s["label"], "start": s["start"].isoformat(), "end": s["end"].isoformat()}
            for s in _semesters(today, 4)
        ],
        "years": [str(today.year - i) for i in range(5)],
    }


# ---------------- PDF（reportlab，中文用内置 CID 字体，无需字体文件） ----------------
from reportlab.lib import colors  # noqa: E402
from reportlab.lib.pagesizes import A4  # noqa: E402
from reportlab.lib.styles import ParagraphStyle  # noqa: E402
from reportlab.lib.units import mm  # noqa: E402
from reportlab.pdfbase import pdfmetrics  # noqa: E402
from reportlab.pdfbase.cidfonts import UnicodeCIDFont  # noqa: E402
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle  # noqa: E402

pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))

_ST_TITLE = ParagraphStyle("title", fontName="STSong-Light", fontSize=18, leading=26,
                           alignment=1, spaceAfter=6)
_ST_H2 = ParagraphStyle("h2", fontName="STSong-Light", fontSize=13, leading=18,
                        spaceBefore=10, spaceAfter=4, textColor=colors.HexColor("#1a3c6e"))
_ST_BODY = ParagraphStyle("body", fontName="STSong-Light", fontSize=10.5, leading=16)


def generate_pdf(report: Report, export_dir: str) -> str:
    c = report.content or {}
    s = c.get("summary") or {}
    fname = f"report_{report.user_id}_{report.id}.pdf"
    path = os.path.join(export_dir, fname)
    os.makedirs(export_dir, exist_ok=True)
    doc = SimpleDocTemplate(path, pagesize=A4, topMargin=20 * mm, bottomMargin=20 * mm,
                            leftMargin=18 * mm, rightMargin=18 * mm, title=report.title)
    story = [
        Paragraph(report.title, _ST_TITLE),
        Paragraph(f"统计周期：{s.get('period_label', '')}（{s.get('period_start', '')} ~ "
                  f"{s.get('period_end', '')}）　生成时间：{c.get('generated_at', '')}", _ST_BODY),
        Spacer(1, 8),
        Paragraph("一、消费总览", _ST_H2),
        Paragraph(
            f"总支出 <b>{cents_to_yuan(s.get('expense_cents', 0))} 元</b>；"
            f"总收入 {cents_to_yuan(s.get('income_cents', 0))} 元；"
            f"结余 {cents_to_yuan(s.get('net_cents', 0))} 元；账单 {s.get('bill_count', 0)} 笔；"
            f"日均支出约 {cents_to_yuan(s.get('avg_daily_cents', 0))} 元。", _ST_BODY),
    ]
    if s.get("top_category"):
        story.append(Paragraph(f"最大支出类别：{s['top_category']}。", _ST_BODY))
    if s.get("max_day"):
        story.append(Paragraph(
            f"单日最高支出：{s['max_day']['day']}，"
            f"{cents_to_yuan(s['max_day']['amount_cents'])} 元。", _ST_BODY))

    story.append(Paragraph("二、分类消费", _ST_H2))
    categories = c.get("categories") or []
    if categories:
        data = [["分类", "金额（元）", "占比"]]
        for row in categories:
            data.append([row["category_name"], cents_to_yuan(row["amount_cents"]),
                         f"{row['percent']}%"])
        tbl = Table(data, colWidths=[60 * mm, 60 * mm, 40 * mm], repeatRows=1)
        tbl.setStyle(TableStyle([
            ("FONTNAME", (0, 0), (-1, -1), "STSong-Light"),
            ("FONTSIZE", (0, 0), (-1, -1), 10),
            ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cccccc")),
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eef2f7")),
            ("ALIGN", (1, 1), (2, -1), "RIGHT"),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ]))
        story += [tbl, Spacer(1, 6)]
    else:
        story.append(Paragraph("该周期内没有支出记录。", _ST_BODY))

    story.append(Paragraph("三、预算执行", _ST_H2))
    b = c.get("budget")
    if b:
        status = {"exceeded": "已超支", "approaching": "接近上限", "normal": "正常"}[b["status"]]
        story.append(Paragraph(
            f"区间总预算 {cents_to_yuan(b['total_cents'])} 元，"
            f"实际支出 {cents_to_yuan(b['spent_cents'])} 元，"
            f"使用率 {b['usage_percent']}%（{status}）。", _ST_BODY))
    else:
        story.append(Paragraph("该周期内未设置预算。", _ST_BODY))

    story.append(Paragraph("四、异常消费", _ST_H2))
    anomalies = c.get("anomalies") or []
    if anomalies:
        for a in anomalies:
            story.append(Paragraph(
                f"· {a['occurred_at']}　{a['category_name']}　{cents_to_yuan(a['amount_cents'])} 元"
                + (f"（{a['note']}）" if a.get("note") else ""), _ST_BODY))
    else:
        story.append(Paragraph("该周期内未发现异常消费。", _ST_BODY))

    story.append(Paragraph("五、储蓄目标", _ST_H2))
    goals = c.get("goals") or []
    if goals:
        for g in goals:
            story.append(Paragraph(
                f"· {g['name']}：{cents_to_yuan(g['current_cents'])} / "
                f"{cents_to_yuan(g['target_cents'])} 元（{g['progress_percent']}%），"
                f"截止 {g['deadline']}", _ST_BODY))
    else:
        story.append(Paragraph("未设置储蓄目标。", _ST_BODY))

    story.append(Paragraph("六、建议", _ST_H2))
    for line in (c.get("advice") or "暂无建议。").split("\n"):
        story.append(Paragraph(line, _ST_BODY))
    story.append(Spacer(1, 8))
    story.append(Paragraph("本报告由大学生智能财务管理平台生成，仅供个人理财参考。", _ST_BODY))
    doc.build(story)
    return fname
