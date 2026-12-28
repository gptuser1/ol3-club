#!/usr/bin/env bash
# OL3 Club — 裸 ubuntu:26.04 容器内一键自举（以 root 运行）
#
# 适用：自己创建的普通 ubuntu:26.04 持久容器，里面最初什么都没有；
#       进入容器 clone 仓库后运行本脚本，自动安装 Node 24 + PostgreSQL + 依赖，
#       构建并启动服务；以后 git pull 后重复执行即可。
#
# 用法（在仓库根目录）：
#   ./deploy/setup.sh            # 前台运行，Ctrl+C 停止
#   ./deploy/setup.sh --daemon   # 后台运行，日志 /tmp/ol3-app.log，pid /tmp/ol3-app.pid
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT}"

MODE="${1:-foreground}"
APT_MIRROR="${APT_MIRROR:-mirrors.aliyun.com}"
PGDATA="${PGDATA:-/data/pg}"
PGPORT="${PGPORT:-5432}"
PGUSER="${PGUSER:-ol3}"
PGDB="${PGDB:-ol3}"
export DATABASE_URL="${DATABASE_URL:-postgresql://${PGUSER}:${PGUSER}@127.0.0.1:${PGPORT}/${PGDB}}"
export HOST="${HOST:-0.0.0.0}"
export PORT="${PORT:-8787}"

if [ "$(id -u)" != "0" ]; then
  echo "[setup] 请用 root 运行（裸 ubuntu 容器默认是 root）；非 root 的开发镜像请用 deploy/up.sh" >&2
  exit 1
fi

# ---------- 1. 安装 Node 24 / PostgreSQL / git（已装则跳过） ----------
if ! command -v node >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
  echo "[setup] installing Node 24 + PostgreSQL + git (apt mirror: ${APT_MIRROR}) ..."
  sed -i -e "s|http://archive.ubuntu.com/ubuntu|http://${APT_MIRROR}/ubuntu|g" \
         -e "s|http://security.ubuntu.com/ubuntu|http://${APT_MIRROR}/ubuntu|g" \
         /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true
  apt-get update
  apt-get install -y --no-install-recommends \
    ca-certificates curl gnupg git locales postgresql postgresql-contrib
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y --no-install-recommends nodejs
  rm -rf /var/lib/apt/lists/*
  sed -i 's/^# *\(en_US.UTF-8 UTF-8\)/\1/' /etc/locale.gen 2>/dev/null || true
  locale-gen >/dev/null 2>&1 || true
fi

if ! command -v pg_ctl >/dev/null 2>&1; then
  PG_BIN="$(find /usr/lib/postgresql -maxdepth 2 -type d -name bin 2>/dev/null | head -1 || true)"
  [ -n "${PG_BIN}" ] && export PATH="${PG_BIN}:${PATH}"
fi

# ---------- 2. PostgreSQL（root 不能跑 postgres，改用系统 postgres 用户） ----------
mkdir -p "$(dirname "${PGDATA}")"
if [ ! -s "${PGDATA}/PG_VERSION" ]; then
  echo "[setup] initdb ${PGDATA} ..."
  mkdir -p "${PGDATA}"
  chown -R postgres:postgres "$(dirname "${PGDATA}")"
  su -s /bin/bash postgres -c "initdb -D '${PGDATA}' -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8" >/dev/null
fi
chown -R postgres:postgres "${PGDATA}" 2>/dev/null || true

if su -s /bin/bash postgres -c "pg_ctl -D '${PGDATA}' status" >/dev/null 2>&1; then
  echo "[setup] postgres already running"
else
  # 容器被强制重启后可能残留 postmaster.pid / socket
  if [ -f "${PGDATA}/postmaster.pid" ]; then
    OLDPID="$(head -1 "${PGDATA}/postmaster.pid" 2>/dev/null || true)"
    if [ -z "${OLDPID}" ] || ! kill -0 "${OLDPID}" 2>/dev/null; then
      rm -f "${PGDATA}/postmaster.pid"
    fi
  fi
  rm -f "/var/run/postgresql/.s.PGSQL.${PGPORT}" "/var/run/postgresql/.s.PGSQL.${PGPORT}.lock" 2>/dev/null || true
  echo "[setup] starting postgres ..."
  su -s /bin/bash postgres -c \
    "pg_ctl -D '${PGDATA}' -l '${PGDATA}/postgres.log' -o '-c listen_addresses=127.0.0.1 -p ${PGPORT}' start" >/dev/null || {
      echo "[setup] postgres start failed" >&2
      tail -n 30 "${PGDATA}/postgres.log" 2>/dev/null || true
      exit 1
    }
fi

for _ in $(seq 1 30); do
  if pg_isready -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1; then break; fi
  sleep 1
done
if ! pg_isready -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1; then
  echo "[setup] postgres not ready" >&2
  tail -n 30 "${PGDATA}/postgres.log" 2>/dev/null || true
  exit 1
fi

if ! psql -h 127.0.0.1 -p "${PGPORT}" -U postgres -d postgres -tAc \
    "SELECT 1 FROM pg_roles WHERE rolname='${PGUSER}'" | grep -q 1; then
  echo "[setup] creating role ${PGUSER}"
  psql -h 127.0.0.1 -p "${PGPORT}" -U postgres -d postgres -c \
    "CREATE ROLE ${PGUSER} LOGIN SUPERUSER PASSWORD '${PGUSER}'"
fi
if ! psql -h 127.0.0.1 -p "${PGPORT}" -U "${PGUSER}" -d postgres -tAc \
    "SELECT 1 FROM pg_database WHERE datname='${PGDB}'" | grep -q 1; then
  echo "[setup] creating database ${PGDB}"
  createdb -h 127.0.0.1 -p "${PGPORT}" -U "${PGUSER}" "${PGDB}"
fi

# ---------- 3. 依赖 + 构建 ----------
if [ -n "${NPM_REGISTRY:-}" ]; then
  npm config set registry "${NPM_REGISTRY}"
fi

need_install=0
if [ ! -d node_modules ]; then
  need_install=1
elif [ -f package-lock.json ] && [ package-lock.json -nt node_modules/.package-lock.json ]; then
  need_install=1
fi
if [ "${need_install}" = "1" ]; then
  echo "[setup] installing npm dependencies ..."
  npm ci --no-audit --no-fund || npm install --no-audit --no-fund
fi

echo "[setup] building frontend + server ..."
npm run build:all

# ---------- 4. 启动（自动停掉上次本脚本启动的进程） ----------
if [ -f /tmp/ol3-app.pid ]; then
  OLDPID="$(cat /tmp/ol3-app.pid 2>/dev/null || true)"
  if [ -n "${OLDPID}" ] && kill -0 "${OLDPID}" 2>/dev/null; then
    echo "[setup] stopping previous app (pid ${OLDPID})"
    kill "${OLDPID}" 2>/dev/null || true
    sleep 1
  fi
  rm -f /tmp/ol3-app.pid
fi

echo "[setup] starting app on ${HOST}:${PORT} ..."
if [ "${MODE}" = "--daemon" ]; then
  nohup node dist-server/index.mjs >> /tmp/ol3-app.log 2>&1 &
  echo $! > /tmp/ol3-app.pid
  echo "[setup] app started in background (pid $(cat /tmp/ol3-app.pid))"
  echo "[setup] logs: tail -f /tmp/ol3-app.log"
else
  echo $$ > /tmp/ol3-app.pid
  exec node dist-server/index.mjs
fi
