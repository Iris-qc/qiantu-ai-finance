"""图片识票适配（OpenAI 兼容多模态 /chat/completions，图片以 data URL 传入）。

视觉模型（如 PaddleOCR-VL、Qwen-VL）不是传统 OCR：它按语义理解图片，直接问"合计多少钱"
比让它吐全部文字再二次解析准得多，也避免商品逐行被误拆成多条账单。
因此这里要求模型输出固定 5 行的结构化摘要，再由上层转成草稿。

分类不使用写死的枚举：调用方把用户「分类管理」里的真实分类名传进来，
模型只能在其中挑，落不进去的由上层归到兜底分类。
未配置时由上层返回"未配置"。
"""
import base64

import httpx

from .http_retry import post_with_retry, raise_for_provider_status

_DEFAULT_CATS = "餐饮、交通、学习、娱乐、网购、生活用品、其他"

_PROMPT_TMPL = """你是票据识别助手。看这张购物小票、订单截图或电子账单，提取一笔消费的关键信息。

严格按下面 5 行输出，每行一项，不要输出任何解释、标题或多余文字：
金额：<本单合计实付金额，只写数字，不要写"元"，例如 25.50>
商户：<商家名称；识别不到写 无>
日期：<必须有完整的年月日才算有效日期，格式 YYYY-MM-DD；若票面同时有具体时刻，写 YYYY-MM-DD HH:MM；只有年月日时只写 YYYY-MM-DD；完全没有年月日写 无>
类别：<只能从下面这些里原样选一个最贴近的：{categories}；若为收款/收入，可选：生活费、兼职、奖学金、红包、其他收入>
摘要：<一句话说明买了什么，20 字以内>

规则：
1. 金额取"实付/合计/总计"那一项，不要取单价、优惠前金额或找零。
2. 图里有多个商品时，只输出本单合计的一条，不要把每件商品单独列一条。
3. 分类按"买的是什么"判断，不是按"在哪买"：便利店/超市买的饭团、面包、饮料、咖啡、零食都归餐饮；
   只有纸巾、洗护、清洁等日用品才归生活用品。
4. 日期只认票面上明确印出的完整年月日（年/月/日都要有）；不要按比例、单号或
   订单编号推断日期。有时刻且能看清时一并写出，看不清就只写日期。
5. 完全不是消费票据时，只输出一行：金额：无"""


def ocr_image(base_url: str, api_key: str, model: str, image_bytes: bytes,
              mime: str = "image/jpeg", timeout: float = 40.0,
              categories: list[str] | None = None) -> str:
    """识别一张票据，返回"金额/商户/日期/类别/摘要"五行结构化文本。

    categories 传用户自己的支出分类名，模型会从中选，避免出现系统里不存在的分类。
    """
    prompt = _PROMPT_TMPL.format(categories="、".join(categories) if categories else _DEFAULT_CATS)
    url = base_url.rstrip("/") + "/chat/completions"
    data_url = f"data:{mime};base64," + base64.b64encode(image_bytes).decode("ascii")
    resp = post_with_retry(
        url,
        headers={"Authorization": f"Bearer {api_key}"},
        json={
            "model": model,
            "messages": [
                {"role": "system", "content": prompt},
                {"role": "user", "content": [
                    {"type": "image_url", "image_url": {"url": data_url}},
                    {"type": "text", "text": "请按格式提取这张票据的关键信息"},
                ]},
            ],
            "temperature": 0,
        },
        timeout=timeout,
    )
    raise_for_provider_status(resp)
    return resp.json()["choices"][0]["message"]["content"]


def _field(text: str, name: str) -> str:
    """从"键：值"结构化输出里取某个字段；取不到返回空串。"""
    for line in text.splitlines():
        line = line.strip().lstrip("-*# ").strip()
        if line.startswith(name):
            value = line[len(name):].lstrip("：: ").strip()
            return "" if value in ("无", "None", "null", "-", "") else value
    return ""


def to_row(text: str) -> dict | None:
    """把视觉模型的结构化输出转成 rows_to_items 认识的一行；没认出金额返回 None。"""
    amount = _field(text, "金额").replace("¥", "").replace("￥", "").replace("元", "").strip()
    if not amount:
        return None
    category = _field(text, "类别")
    income_words = ("生活费", "兼职", "奖学金", "红包", "其他收入")
    return {
        "bill_type": "income" if category in income_words else "expense",
        "amount": amount,
        "category": category,
        "date": _field(text, "日期"),
        "note": _field(text, "摘要"),
        "merchant": _field(text, "商户"),
    }
