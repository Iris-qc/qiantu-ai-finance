"""外部 AI HTTP 调用的有限重试与降级辅助。

- 仅对网络错误、超时、408/429/5xx 重试；4xx（鉴权/参数错）立即失败，避免无意义重试。
- 指数退避，次数与间隔有上限，防止限流时打爆对方服务。
- 重试耗尽后抛出最后一个异常，由上层捕获并回退本地逻辑。
"""
import time

import httpx

RETRYABLE_STATUS = {408, 425, 429, 500, 502, 503, 504}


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
