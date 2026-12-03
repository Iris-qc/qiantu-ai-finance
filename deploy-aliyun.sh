#!/usr/bin/env bash
# =============================================================
# 阿里云 ECS（Ubuntu 22.04/24.04）一键部署脚本
#
# 用法（在服务器上以 root 执行）：
#   bash deploy-aliyun.sh
#   PUBLIC_IP=1.2.3.4 bash deploy-aliyun.sh      # 自动取不到公网IP时手动指定
#   REPO_URL=https://用户名:TOKEN@github.com/... bash deploy-aliyun.sh  # 私有仓库
#   bash deploy-aliyun.sh --reset-db             # 清空数据库卷重建（会丢数据）
#
# 特性：幂等，可重复执行；已存在的 .env 不会被覆盖（只对齐 CORS）。
# =============================================================
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/Iris-qc/qiantu-ai-finance.git}"
APP_DIR="${APP_DIR:-/root/qiantu-ai-finance}"
PUBLIC_IP="${PUBLIC_IP:-}"
PORT="${PORT:-5173}"
RESET_DB=0

for arg in "$@"; do
  case "$arg" in
    --reset-db) RESET_DB=1 ;;
    *) echo "未知参数：$arg"; exit 2 ;;
  esac
done

log()  { printf '\033[36m[deploy]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[warn]\033[0m %s\n' "$*"; }
die()  { printf '\033[31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请用 root 执行（当前不是 root）"

log "1/6 安装基础依赖"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y >/dev/null
apt-get install -y git curl openssl ca-certificates >/dev/null

log "2/6 安装 Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | bash -s docker --mirror Aliyun \
    || apt-get install -y docker.io
fi
systemctl enable --now docker >/dev/null 2>&1 || true
if ! docker compose version >/dev/null 2>&1; then
  apt-get install -y docker-compose-v2 >/dev/null 2>&1 \
    || apt-get install -y docker-compose-plugin >/dev/null 2>&1 \
    || true
fi
docker compose version >/dev/null 2>&1 || die "docker compose 不可用，请先安装 docker-compose-plugin"

log "3/6 获取代码"
if [ ! -d "$APP_DIR/.git" ]; then
  GIT_TERMINAL_PROMPT=0 git clone "$REPO_URL" "$APP_DIR" \
    || die "clone 失败。私有仓库请用 REPO_URL=https://用户名:TOKEN@github.com/... 重试"
else
  git -C "$APP_DIR" pull --ff-only || warn "git pull 跳过（网络或本地改动）"
fi
cd "$APP_DIR"

log "4/6 生成配置"
if [ -z "$PUBLIC_IP" ]; then
  PUBLIC_IP=$(curl -fsS --max-time 5 http://100.100.100.200/latest/meta-data/eipv4 2>/dev/null || true)
fi
if [ -z "$PUBLIC_IP" ]; then
  PUBLIC_IP=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)
fi
[ -n "$PUBLIC_IP" ] || die "取不到公网 IP，请用 PUBLIC_IP=x.x.x.x bash deploy-aliyun.sh 重新执行"

if [ ! -f .env ]; then
  cp .env.example .env
  PG_PASS=$(openssl rand -hex 12)
  sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=${PG_PASS}/" .env
  sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 32)/" .env
  log "已生成随机数据库密码：${PG_PASS}"
else
  log "检测到已有 .env，保留原有密码与密钥"
fi
if grep -q '^CORS_ORIGINS=' .env; then
  sed -i "s|^CORS_ORIGINS=.*|CORS_ORIGINS=http://${PUBLIC_IP}:${PORT}|" .env
else
  printf '\nCORS_ORIGINS=http://%s:%s\n' "$PUBLIC_IP" "$PORT" >> .env
fi

if [ "$RESET_DB" -eq 1 ]; then
  warn "按参数要求清空数据库卷（数据会全部丢失）"
  docker compose down -v --remove-orphans || true
fi

log "5/6 构建并启动容器（首次 5~10 分钟，请耐心等待）"
docker compose up -d --build --remove-orphans

log "6/6 等待后端就绪"
ok=0
for _ in $(seq 1 40); do
  if curl -fsS --max-time 3 "http://localhost:8000/healthz" >/dev/null 2>&1; then
    ok=1
    break
  fi
  sleep 5
done
docker compose ps

if [ "$ok" -ne 1 ]; then
  echo "----- backend 最近 60 行日志 -----"
  docker compose logs --tail=60 backend || true
  die "后端 200 秒内未就绪。若日志提示密码认证失败，说明数据库卷是用旧密码初始化的：
      bash deploy-aliyun.sh --reset-db   （会清空数据库数据）"
fi

cat <<EOF

=============================================================
部署完成
  前端地址: http://${PUBLIC_IP}:${PORT}
  接口前缀: http://${PUBLIC_IP}:${PORT}/api    （nginx 反代到 backend:8000）
  演示账号: demo / Demo123456
  配置文件: ${APP_DIR}/.env

常用命令:
  cd ${APP_DIR}
  docker compose ps
  docker compose logs -f backend
  docker compose restart backend
  docker compose down          # 停止（保留数据卷）
=============================================================
EOF
