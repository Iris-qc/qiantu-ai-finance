"""部署 2.6 第二步：拉代码、迁移、上传 APK、改 .env、重建容器、验证。"""
import base64
import os
import sys

import paramiko

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
c = paramiko.SSHClient()
c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
c.connect("8.156.42.82", 22, "root", os.environ["SSH_PASS"], timeout=20)
REPO = "/root/qiantu-ai-finance"


def run(cmd, t=300, tail=2000):
    _, o, e = c.exec_command(cmd, timeout=t)
    out = o.read().decode("utf-8", "replace")
    err = e.read().decode("utf-8", "replace")
    print(f"\n$ {cmd[:100]}\n[exit {o.channel.recv_exit_status()}]")
    if out.strip():
        print(out[-tail:])
    if err.strip():
        print("ERR", err[-300:])


run(f"cd {REPO} && git fetch origin main && git checkout -- . && git reset --hard origin/main && git log --oneline -1")
run(f"cd {REPO} && docker compose up -d --build --remove-orphans backend 2>&1 | tail -8", t=1500)
run(f"cd {REPO} && docker compose logs backend --tail 30 2>&1 | grep -iE 'running upgrade|Traceback|ERROR' | tail -8")

sftp = c.open_sftp()
src = "frontend/android/app/build/outputs/apk/debug/app-debug.apk"
dst = REPO + "/downloads/qiantu-2.6.apk"
sftp.put(src, dst)
print("\nAPK uploaded", sftp.stat(dst).st_size)
sftp.close()

notes = "注册解析补规则|登录锁定改5次5分钟|账单点开看详情|生活费提醒美化|筛选按钮与键盘|报告学期自定义|多账户资产体系"
b64 = base64.b64encode(notes.encode()).decode()
py = (
    "import base64,re\n"
    "p='.env'\n"
    "s=open(p,encoding='utf-8').read()\n"
    f"notes=base64.b64decode('{b64}').decode()\n"
    "pairs=[('APP_VERSION_CODE','18'),('APP_VERSION_NAME','2.6'),"
    "('APP_APK_PATH','downloads/qiantu-2.6.apk'),('APP_VERSION_NOTES',notes),"
    "('LOGIN_MAX_FAILURES','5'),('LOGIN_LOCK_MINUTES','5')]\n"
    "for k,v in pairs:\n"
    "    s=re.sub('^'+k+'=.*$',k+'='+v,s,flags=re.M)\n"
    "open(p,'w',encoding='utf-8').write(s)\n"
    "print([l for l in s.splitlines() if l.startswith(('APP_VERSION','APP_APK','LOGIN_MAX','LOGIN_LOCK'))])\n"
)
# 通过 stdin 传给远端 python3，避免 shell 转义问题
_, o, e = c.exec_command(f"cd {REPO} && python3 -", timeout=120)
o.channel.sendall(py.encode())
o.channel.shutdown_write()
print("\n$ update .env")
print(o.read().decode("utf-8", "replace")[-1200:])
err = e.read().decode("utf-8", "replace")
if err.strip():
    print("ERR", err[-300:])

run(f"cd {REPO} && docker compose up -d --build --remove-orphans backend frontend 2>&1 | tail -12", t=1500)
run(f"cd {REPO} && docker compose ps --format '{{{{.Name}}}} {{{{.Status}}}}'")
run(f"cd {REPO} && docker compose exec -T db psql -U csaifm -d csaifm -c \"select version_num from alembic_version;\"")
c.close()
print("\nSTEP2 DONE")
