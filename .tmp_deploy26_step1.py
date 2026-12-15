"""部署 2.6 第一步：备份、拉代码、跑迁移并验证表结构。"""
import os
import sys

import paramiko

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("8.156.42.82", 22, "root", os.environ["SSH_PASS"], timeout=20)
REPO = "/root/qiantu-ai-finance"


def run(cmd, t=300, tail=2500):
    _, o, e = c.exec_command(cmd, timeout=t)
    out = o.read().decode("utf-8", "replace")
    err = e.read().decode("utf-8", "replace")
    print(f"\n$ {cmd[:100]}\n[exit {o.channel.recv_exit_status()}]")
    if out.strip():
        print(out[-tail:])
    if err.strip():
        print("ERR", err[-400:])


run(f"cd {REPO} && docker compose exec -T db pg_dump -U csaifm csaifm > /root/qiantu-backup-before-2.6.sql && ls -lh /root/qiantu-backup-before-2.6.sql", t=300)
run(f"cd {REPO} && git status --porcelain | head -5")
run(f"cd {REPO} && git fetch origin main && git checkout -- . && git reset --hard origin/main && git log --oneline -1")
# 直接在现有 backend 容器里跑迁移（代码已更新但容器还是旧镜像，用 host 的 alembic 不可用；
# 因此先构建新 backend 镜像并启动，迁移由容器 entrypoint 自动执行）
run(f"cd {REPO} && docker compose up -d --build --remove-orphans backend 2>&1 | tail -20", t=1500)
run(f"cd {REPO} && docker compose logs backend --tail 40 2>&1 | grep -iE 'running upgrade|alembic|Traceback|ERROR' | tail -12")
run(f"cd {REPO} && docker compose exec -T db psql -U csaifm -d csaifm -c \"\\d accounts\" 2>&1 | head -25")
run(f"cd {REPO} && docker compose exec -T db psql -U csaifm -d csaifm -c \"select version_num from alembic_version;\"")
c.close()
print("\nSTEP1 DONE")
