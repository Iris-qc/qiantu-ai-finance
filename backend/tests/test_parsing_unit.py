"""演示模式 NL 解析器与金额工具单元测试。"""
import pytest

from app.core.money import cents_to_yuan, yuan_to_cents
from app.core.timeutil import now
from app.services.parsing import ParseFailure, parse_nl_demo


def test_money_roundtrip():
    assert yuan_to_cents("12.34") == 1234
    assert yuan_to_cents("0.01") == 1
    assert yuan_to_cents("100") == 10000
    assert yuan_to_cents(5) == 500
    with pytest.raises(ValueError):
        yuan_to_cents("1.234")
    with pytest.raises(ValueError):
        yuan_to_cents("abc")
    assert cents_to_yuan(1234) == "12.34"
    assert cents_to_yuan(-5) == "-0.05"


def test_parse_simple():
    items, unparsed = parse_nl_demo("今天奶茶18，打车25")
    assert len(items) == 2
    assert items[0]["amount_cents"] == 1800 and items[0]["category_name"] == "餐饮"
    assert items[1]["amount_cents"] == 2500 and items[1]["category_name"] == "交通"
    assert items[0]["occurred_at"].hour == now().hour  # "今天" 用当前时分，不再固定中午
    assert not unparsed


def test_parse_income():
    items, _ = parse_nl_demo("收到生活费2000元")
    assert len(items) == 1
    assert items[0]["bill_type"] == "income"
    assert items[0]["amount_cents"] == 200000
    assert items[0]["category_name"] == "生活费"


def test_parse_with_unit_and_decimal():
    items, _ = parse_nl_demo("昨天买书45.5元")
    assert items[0]["amount_cents"] == 4550
    assert items[0]["category_name"] == "学习"


def test_parse_garbage_raises():
    with pytest.raises(ParseFailure):
        parse_nl_demo("今天天气不错")
    with pytest.raises(ParseFailure):
        parse_nl_demo("买了牛奶，还买了个包")  # 没有金额，同样视为解析失败


def _ticket_item(date_value: str):
    from app.services.providers.ocr import to_row
    from app.services.srs2_entry.parsing import rows_to_items
    row = to_row(f"金额：25.50\n商户：超市\n日期：{date_value}\n类别：餐饮\n摘要：零食")
    assert row is not None
    items = rows_to_items([row], [], ticket_time=True)
    return items[0]["occurred_at"]


def test_ticket_time_full_datetime():
    """票面有完整年月日+时刻：按票面时间落库。"""
    dt = _ticket_item("2026-11-08 15:42")
    assert (dt.year, dt.month, dt.day, dt.hour, dt.minute) == (2026, 11, 8, 15, 42)


def test_ticket_time_date_only_defaults_noon():
    """票面只有年月日、没有时刻：默认 12:00。"""
    dt = _ticket_item("2026/11/08")
    assert (dt.year, dt.month, dt.day, dt.hour, dt.minute) == (2026, 11, 8, 12, 0)


def test_ticket_time_missing_or_partial_uses_now():
    """票面没有完整年月日（含只有月日）：用当前时间。"""
    for value in ("无", "", "11月8日"):
        dt = _ticket_item(value)
        n = now()
        assert (dt.year, dt.month, dt.day) == (n.year, n.month, n.day)
