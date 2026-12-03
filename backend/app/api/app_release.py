"""App 版本检查：客户端启动时比对 versionCode，决定是否提示下载新安装包。

APK 本身由前端容器的 nginx 直接托管（/downloads/*.apk），这里只返回版本元数据。
下载地址按请求来源推导，避免把公网 IP 写死在配置里。
"""
from fastapi import APIRouter, Request

from ..core.config import get_settings

router = APIRouter(prefix="/app", tags=["app"])


def _public_origin(request: Request) -> str:
    """从请求推导站点根地址：请求经过 nginx 反代时 Host 已是公网地址。"""
    settings = get_settings()
    base = str(request.base_url)
    if settings.api_prefix and settings.api_prefix in base:
        base = base.split(settings.api_prefix, 1)[0]
    elif base.endswith("/"):
        base = base[:-1]
    return base.rstrip("/")


@router.get("/latest")
def latest_app(request: Request):
    settings = get_settings()
    apk_path = settings.app_apk_path.strip().lstrip("/")
    download_url = f"{_public_origin(request)}/{apk_path}" if apk_path else ""
    return {
        "version_code": settings.app_version_code,
        "version_name": settings.app_version_name,
        "download_url": download_url,
        "notes": settings.app_version_notes,
        "force": settings.app_version_force,
    }
