"""全局限流中间件（SRS 横切：防滥用）。

- 基于进程内滑动窗口计数，按客户端 IP 限制写操作（POST/PUT/PATCH/DELETE）。
- 读操作不限流，避免影响页面正常浏览与测试。
- 通过 RATE_LIMIT_PER_MINUTE 配置；设为 0 关闭。超限返回统一 429 错误码 RATE_LIMITED。
- 单机演示足够；多实例部署时应换用 Redis 等共享存储。
"""
import os
import threading
import time
from collections import defaultdict, deque

from fastapi import Request
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, per_minute: int = 120, window_seconds: float = 60.0):
        super().__init__(app)
        self.per_minute = per_minute
        self.window = window_seconds
        self._hits: dict[str, deque] = defaultdict(deque)
        self._lock = threading.Lock()

    async def dispatch(self, request: Request, call_next):
        if self.per_minute <= 0 or request.method not in WRITE_METHODS:
            return await call_next(request)
        ip = request.client.host if request.client else "unknown"
        now = time.monotonic()
        with self._lock:
            q = self._hits[ip]
            while q and now - q[0] >= self.window:
                q.popleft()
            if len(q) >= self.per_minute:
                return JSONResponse(
                    status_code=429,
                    content={"detail": {
                        "code": "RATE_LIMITED",
                        "message": "操作过于频繁，请稍后再试",
                        "fields": None,
                    }},
                )
            q.append(now)
        return await call_next(request)


def configured_per_minute() -> int:
    try:
        return int(os.getenv("RATE_LIMIT_PER_MINUTE", "120"))
    except ValueError:
        return 120
