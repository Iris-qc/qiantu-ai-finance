"""每日逻辑备份（SRS 横切：数据安全）。

用 pg_dump 把业务库导出为 .dump 文件，按日期命名，保留最近 N 天。
从 DATABASE_URL 解析连接参数，凭据不写死在代码里。

用法：
    python -m scripts.backup                       # 备份到默认 backend/backups/
    python -m scripts.backup --dir /data/backups --keep 14

配合 crontab 每日执行：
    0 3 * * * cd /opt/qiantu/backend && .venv/bin/python -m scripts.backup
"""
import argparse
import os
import subprocess
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse

from app.core.config import get_settings


def parse_pg(url: str) -> dict:
    u = urlparse(url)
    return {
        "host": u.hostname or "localhost",
        "port": u.port or 5432,
        "user": u.username or "postgres",
        "password": u.password or "",
        "dbname": u.path.lstrip("/") or "postgres",
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="pg_dump 逻辑备份")
    ap.add_argument("--dir", default="backups", help="备份输出目录")
    ap.add_argument("--keep", type=int, default=7, help="保留最近 N 天的备份")
    args = ap.parse_args()

    cfg = parse_pg(get_settings().database_url)
    out_dir = Path(args.dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    target = out_dir / f"csaifm_{datetime.now().strftime('%Y%m%d_%H%M%S')}.dump"

    env = os.environ.copy()
    if cfg["password"]:
        env["PGPASSWORD"] = cfg["password"]
    cmd = [
        "pg_dump", "-h", cfg["host"], "-p", str(cfg["port"]),
        "-U", cfg["user"], "-d", cfg["dbname"],
        "-Fc", "-f", str(target),
    ]
    try:
        subprocess.run(cmd, check=True, env=env)
    except FileNotFoundError:
        raise SystemExit("未找到 pg_dump，请安装 PostgreSQL 客户端工具并加入 PATH")
    except subprocess.CalledProcessError as e:
        raise SystemExit(f"pg_dump 失败：{e}")
    print(f"备份完成：{target}（{target.stat().st_size} 字节）")

    cutoff = datetime.now() - timedelta(days=max(0, args.keep))
    removed = 0
    for f in out_dir.glob("csaifm_*.dump"):
        mtime = datetime.fromtimestamp(f.stat().st_mtime)
        if mtime < cutoff:
            f.unlink()
            removed += 1
    print(f"清理过期备份：{removed} 个，保留最近 {args.keep} 天")


if __name__ == "__main__":
    main()
