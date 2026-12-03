"""外部 AI HTTP 调用的有限重试与降级辅助。

- 仅对网络错误、超时、408/429/5xx 重试；4xx（鉴权/参数错）立即失败，避免无意义重试。
- 指数退避，次数与间隔有上限，防止限流时打爆对方服务。
- 重试耗尽后抛出最后一个异常，由上层捕获并回退本地逻辑。
"""
import time

import httpx

RETRYABLE_STATUS = {408, 425, 429, 500, 502, 503, 504}


class ProviderError(Exception):
    """外部 AI 服务返回了可归因的错误（余额/密钥/限流），消息可直接展示给用户。"""


def raise_for_provider_status(resp: httpx.Response) -> None:
    """把服务商的 HTTP 错误翻译成用户能看懂的中文提示。

    硅基流动等平台在余额不足时返回 402 + {"code":30001,"message":"...balance is insufficient"}，
    直接 raise_for_status 只会得到一句 HTTPStatusError，用户看不出是"该充值了"。
    """
    if resp.status_code < 400:
        return
    detail = ""
    try:
        body = resp.json()
        detail = (body.get("message") or (body.get("error") or {}).get("message") or "").strip()
    except Exception:
        detail = ""

    if resp.status_code == 402 or "insufficient" in detail.lower():
        raise ProviderError("AI服务账户余额不足，请到服务商控制台充值后重试")
    if resp.status_code == 401:
        raise ProviderError("AI服务密钥无效或已过期，请检查 API Key 配置")
    if resp.status_code == 404:
        raise ProviderError(f"AI模型不存在或已下线，请检查模型名配置{('：' + detail) if detail else ''}")
    if resp.status_code == 429:
        raise ProviderError("AI服务调用过于频繁，请稍后重试")
    raise ProviderError(f"AI服务返回错误（{resp.status_code}）{('：' + detail[:120]) if detail else ''}")


def post_with_retry(url: str, *, max_attempts: int = 3, base_delay: float = 0.5,
                    backoff: float = 2.0, **kwargs) -> httpx.Response:
    """带有限重试的 httpx.post，签名与 httpx.post 兼容（额外接收 max_attempts/base_delay/backoff）。"""
    last_exc: Exception | None = None
    for attempt in range(1, max(1, max_attempts) + 1):
        try:
            resp = httpx.post(url, **kwargs)
            if resp.status_code in RETRYABLE_STATUS and attempt < max_attempts:
                time.sleep(base_delay * (backoff ** (attempt - 1)))
                continue
            return resp
        except (httpx.TimeoutException, httpx.NetworkError) as e:
            last_exc = e
            if attempt >= max_attempts:
                break
            time.sleep(base_delay * (backoff ** (attempt - 1)))
    assert last_exc is not None
    raise last_exc
