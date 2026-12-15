"""自然语言记账解析。

- 未配置外部 AI（或 ai_mode=demo）时使用本地规则解析器，
  返回结果会明确标注"本地规则解析（未调用外部 AI）"。
- 配置外部 AI 时调用 OpenAI 兼容接口，由 LLM 输出结构化草稿。
- 解析结果一律是草稿，只有用户确认后才写入正式账单。
"""
import json
import re
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ...core.config import get_settings
from ...core.timeutil import app_tz, now
from ...models import Category
from ..providers import llm
from ..providers.http_retry import ProviderError

BUILTIN_EXPENSE = ["餐饮", "交通", "学习", "娱乐", "网购", "生活用品", "其他"]
BUILTIN_INCOME = ["生活费", "兼职", "奖学金", "红包", "其他收入"]

# 关键词 → 分类（顺序即优先级）
_EXPENSE_KEYWORDS: list[tuple[str, str]] = [
    ("餐饮", "奶茶 咖啡 早餐 午餐 午饭 晚餐 晚饭 夜宵 食堂 外卖 饭 面 米粉 烧烤 火锅 麻辣烫 水果 零食 饮料 麦当劳 肯德基 汉堡 披萨 蛋糕 面包"),
    ("交通", "打车 滴滴 出租车 地铁 公交 高铁 火车 机票 共享单车 骑行 加油 停车 大巴 船票"),
    ("学习", "书 教材 课本 文具 学费 培训 课程 打印 复印 考试 报名 网课 笔 本子 资料 论文"),
    ("娱乐", "电影 游戏 唱歌 KTV 剧本杀 演唱会 演出 会员 视频 桌游 网吧 电玩 门票 旅游 景区"),
    ("网购", "淘宝 京东 拼多多 天猫 网购 快递 衣服 鞋 裤子 裙子 化妆品 护肤品 数码 耳机 手机壳 键盘 鼠标 背包 帽子 围巾"),
    ("生活用品", "洗发水 牙膏 牙刷 纸巾 洗衣液 沐浴露 日用品 生活用品 毛巾 水杯 垃圾袋 蚊香"),
]
_INCOME_KEYWORDS: list[tuple[str, str]] = [
    ("生活费", "生活费 家里转 家里给 爸妈给 生活费到账"),
    ("兼职", "兼职 打工 实习工资 家教 发传单 助管 勤工俭学"),
    ("奖学金", "奖学金 助学金 补贴 竞赛奖金"),
    ("红包", "红包 压岁钱 生日红包"),
    ("其他收入", "退款 报销 卖二手 利息 转账 收入 赚了"),
]

_AMOUNT_RE = re.compile(r"(\d+(?:\.\d{1,2})?)\s*(?:元|块|块钱)?")
_TIME_WORDS = {"今天": 0, "昨天": 1, "前天": 2, "大前天": 3}
_DATE_RE = re.compile(r"(\d{1,2})月(\d{1,2})[日号]")
_ISO_DATE_RE = re.compile(r"(\d{4})-(\d{1,2})-(\d{1,2})")
# 识票专用：完整年月日 + 可选时刻（英文/中文日期都认）
_TICKET_DATETIME_RE = re.compile(
    r"(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*日?"
    r"(?:[\sT]*(\d{1,2})\s*[:：时]\s*(\d{1,2})(?:\s*[:：分]\s*(\d{1,2}))?)?"
)
_HOUR_HINTS = {"早上": 8, "上午": 10, "中午": 12, "下午": 15, "晚上": 19, "凌晨": 1}


class ParseFailure(Exception):
    """无法解析出任何有效消费信息。"""
    pass


def _match_category(text: str, is_income: bool) -> str:
    table = _INCOME_KEYWORDS if is_income else _EXPENSE_KEYWORDS
    for cat, words in table:
        for w in words.split():
            if w in text:
                return cat
    return "其他收入" if is_income else "其他"


def _parse_amount(text: str) -> int | None:
    """取文本中第一个金额（数字+可选单位），严格字符串解析为分。"""
    for m in _AMOUNT_RE.finditer(text):
        try:
            from ...core.money import yuan_to_cents
            return yuan_to_cents(m.group(1))
        except ValueError:
            continue
    return None


def _parse_ticket_time(date_str: str) -> datetime:
    """识票时间：票面必须有完整年月日；有时刻用时刻，无时刻默认 12:00；完全无日期用当前时间。"""
    text = (date_str or "").strip()
    m = _TICKET_DATETIME_RE.search(text)
    if not m:
        return now()
    year, month, day = int(m.group(1)), int(m.group(2)), int(m.group(3))
    hh, mm, ss = 12, 0, 0
    if m.group(4) is not None and m.group(5) is not None:
        h, mi = int(m.group(4)), int(m.group(5))
        s = int(m.group(6) or 0)
        if 0 <= h <= 23 and 0 <= mi <= 59 and 0 <= s <= 59:
            hh, mm, ss = h, mi, s
    try:
        return datetime(year, month, day, hh, mm, ss, tzinfo=app_tz())
    except ValueError:
        return now()


def _at_current_time(d) -> datetime:
    """只给定日期时，用当前时分秒补齐，避免所有识别结果都落在 12:00。"""
    base = now()
    return datetime(d.year, d.month, d.day,
                    base.hour, base.minute, base.second, tzinfo=app_tz())


def _parse_occurred(text: str) -> datetime:
    """解析时间表达：今天/昨天/…、X月X日、YYYY-MM-DD；默认当前时间。"""
    base = now()
    for word, days in _TIME_WORDS.items():
        if word in text:
            d = base.date() - timedelta(days=days)
            return _at_current_time(d)
    # 识票结果自带 ISO 日期，优先按它落库，避免小票日期被当成"今天"
    mi = _ISO_DATE_RE.search(text)
    if mi:
        try:
            return _at_current_time(datetime(int(mi.group(1)), int(mi.group(2)), int(mi.group(3))).date())
        except ValueError:
            pass
    m = _DATE_RE.search(text)
    if m:
        month, day = int(m.group(1)), int(m.group(2))
        try:
            return _at_current_time(datetime(base.year, month, day).date())
        except ValueError:
            return base
    for hint, hour in _HOUR_HINTS.items():
        if hint in text:
            return base.replace(hour=hour, minute=0, second=0, microsecond=0)
    return base


def parse_nl_demo(text: str) -> list[dict]:
    """演示模式本地规则解析。返回草稿字典列表；无有效条目抛 ParseFailure。"""
    clauses = [c.strip() for c in re.split(r"[，,。；;、\n]|(?:\s+和\s+)", text) if c.strip()]
    items: list[dict] = []
    unparsed: list[str] = []
    for clause in clauses:
        amount = _parse_amount(clause)
        if amount is None or amount <= 0:
            unparsed.append(clause)
            continue
        is_income = any(w in clause for _, words in _INCOME_KEYWORDS for w in words.split())
        category = _match_category(clause, is_income)
        occurred = _parse_occurred(clause)
        items.append({
            "bill_type": "income" if is_income else "expense",
            "amount_cents": amount,
            "category_id": None,
            "category_name": category,
            "occurred_at": occurred,
            "note": clause,
            "merchant": None,
        })
    if not items:
        raise ParseFailure("未能识别出消费信息，请重新描述（例如：今天奶茶18，打车25）或手动录入")
    return items, unparsed


_EXTERNAL_PROMPT = """你是记账助手。从用户输入的中文自然语言中提取每一笔收入/支出，输出 JSON 数组（不要输出其他内容）。
今天日期是 {today}。
每条记录字段：
- bill_type：只能是 "expense"（支出）或 "income"（收入），**必须用英文**，不要写"支出""收入"
- amount：数字，单位元，最多两位小数
- category：分类名，从给定分类中选择最接近的：{expense_cats}（支出）或 {income_cats}（收入）
- date：消费发生日期，格式必须是 "YYYY-MM-DD"。"今天"即 {today}；"昨天""前天""上周五"等相对说法要先换算成具体日期再填；未提及则填 null
- note：简要说明，可空
- merchant：商家名，可空

收支判断规则：「充饭卡」「充校园卡」「充水卡电卡」「话费充值」都是支出，不是收入；「还花呗」「还信用卡」「还款」也是支出。只有工资、兼职、奖学金、红包、退款才是收入。钱从自己账户转到另一个账户不算收入。

示例（今天是 {today}）：
输入「昨天午饭25，打车18」→
[{{"bill_type":"expense","amount":25,"category":"餐饮","date":"{yesterday}","note":"午饭","merchant":null}},{{"bill_type":"expense","amount":18,"category":"交通","date":"{yesterday}","note":"打车","merchant":null}}]

没有可提取的消费时输出空数组 []。用户输入：{text}"""


def parse_nl_external(text: str, user_categories: list[Category]) -> tuple[list[dict], str]:
    s = get_settings()
    expense_cats = "、".join(c.name for c in user_categories if c.kind == "expense") or "、".join(BUILTIN_EXPENSE)
    income_cats = "、".join(c.name for c in user_categories if c.kind == "income") or "、".join(BUILTIN_INCOME)
    prompt = _EXTERNAL_PROMPT.format(
        expense_cats=expense_cats, income_cats=income_cats, text=text,
        today=now().date().isoformat(),
        yesterday=(now().date() - timedelta(days=1)).isoformat(),
    )
    content = llm.chat_json(
        s.ai_api_base_url, s.ai_api_key, s.nlu_model,
        system="你是一个严谨的中文记账解析助手，只输出 JSON。", user=prompt,
        timeout=s.ai_timeout_seconds,
    )
    try:
        data = json.loads(content) if isinstance(content, str) else content
        if not isinstance(data, list):
            raise ValueError("bad shape")
    except (ValueError, json.JSONDecodeError) as e:
        raise ParseFailure("外部 AI 返回结果无法解析，请重试或改用手动记账") from e

    items = rows_to_items(data, user_categories)
    if not items:
        raise ParseFailure("未能识别出消费信息，请重新描述（例如：今天奶茶18，打车25）或手动录入")
    return items, []


def _resolve_category(cat_name: str, bill_type: str,
                      user_categories: list[Category]) -> Category | None:
    """把模型给的分类名落到用户在「分类管理」里的真实分类上：先精确，再互相包含。"""
    for c in user_categories:
        if c.kind == bill_type and c.name == cat_name:
            return c
    if cat_name:
        for c in user_categories:
            if c.kind == bill_type and (c.name in cat_name or cat_name in c.name):
                return c
    return None


def rows_to_items(rows: list[dict], user_categories: list[Category],
                  ticket_time: bool = False) -> list[dict]:
    """把结构化行（LLM 解析结果或识票结果）转成草稿条目。

    ticket_time=True 时按票据时间规则：票面有完整年月日则以其为准（无时刻补 12:00），
    否则用当前时间；自然语言路径仍按当前时分秒补齐。
    分类必须落在用户已有的分类上，匹配不到就归到该类收支的兜底分类，
    由用户确认草稿时再改——不能凭模型编一个系统里不存在的分类。
    """
    fallback = {c.kind: c.name for c in user_categories if c.name in ("其他", "其他收入")}
    items = []
    for row in rows[:20]:
        try:
            from ...core.money import yuan_to_cents
            amount = yuan_to_cents(str(row.get("amount", "")))
        except ValueError:
            continue
        if not amount or amount <= 0:
            continue
        # 模型偶尔输出中文"支出/收入"，只认英文会把收入误判成支出
        raw_type = str(row.get("bill_type") or "").strip().lower()
        bill_type = "income" if raw_type in ("income", "收入", "入账", "进账") else "expense"
        cat_name = str(row.get("category") or "").strip()
        cat = _resolve_category(cat_name, bill_type, user_categories)
        if cat is not None:
            cat_name = cat.name
        else:
            cat_name = fallback.get(bill_type) or ("其他收入" if bill_type == "income" else "其他")
        date_str = str(row.get("date") or "").strip()
        if ticket_time:
            occurred = _parse_ticket_time(date_str)
        else:
            occurred = now()
            if re.match(r"^\d{4}-\d{2}-\d{2}$", date_str):
                try:
                    occurred = _at_current_time(datetime.strptime(date_str, "%Y-%m-%d").date())
                except ValueError:
                    pass
            elif date_str:
                # 模型给了"昨天""12月1日"这类非 ISO 表达时交给本地解析器，别一律当今天
                occurred = _parse_occurred(date_str)
        note = str(row.get("note") or "")[:200] or None
        merchant = str(row.get("merchant") or "")[:50] or None
        items.append({
            "bill_type": bill_type, "amount_cents": amount,
            "category_id": cat.id if cat else None, "category_name": cat_name,
            "occurred_at": occurred, "note": note, "merchant": merchant,
        })
    return items


def load_categories(db: Session, user_id: int) -> list[Category]:
    """取用户可用分类（含系统内置分类），AI 解析与识票都只允许在其中选。"""
    return db.execute(
        select(Category).where(
            (Category.user_id == user_id) | (Category.user_id.is_(None)),
            Category.deleted_at.is_(None),
        )
    ).scalars().all()


def parse_nl(db: Session, user_id: int, text: str) -> tuple[str, str, list[dict]]:
    """返回 (mode, notice, items)。"""
    s = get_settings()
    user_categories = load_categories(db, user_id)
    use_external = s.ai_mode == "external" or (s.ai_mode == "auto" and s.has_llm)
    if use_external:
        try:
            items, _ = parse_nl_external(text, user_categories)
            return "external", "已调用外部 AI 解析（结果仍需你确认后保存）", items
        except Exception as e:  # 外部失败回退演示模式并如实说明
            demo_items, unparsed = parse_nl_demo(text)
            reason = str(e) if isinstance(e, ProviderError) else type(e).__name__
            notice = (f"外部 AI 解析失败（{reason}），已回退本地规则解析。"
                      + (f"未识别片段：{'；'.join(unparsed)}。" if unparsed else ""))
            return "demo", notice, demo_items
    items, unparsed = parse_nl_demo(text)
    notice = "本地规则解析（未调用外部 AI）" + (f"；未识别片段：{'；'.join(unparsed)}" if unparsed else "")
    return "demo", notice, items
