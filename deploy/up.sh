#!/usr/bin/env bash
# OL3 Club — 在持久开发容器内构建并启动（可重复执行）
#
# 用法（在仓库根目录任意位置）：
#   ./deploy/up.sh            # 前台运行，Ctrl+C 停止
#   ./deploy/up.sh --daemon   # 后台运行，日志 /tmp/ol3-app.log，pid /tmp/ol3-app.pid
#
# 流程：初始化/启动 Postgres → 建库 → 缺依赖则 npm ci → npm run build:all → 启动 Fastify
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT}"

MODE="${1:-foreground}"
PGDATA="${PGDATA:-/data/pg}"
PGPORT="${PGPORT:-5432}"
PGUSER="${PGUSER:-ol3}"
PGDB="${PGDB:-ol3}"
export DATABASE_URL="${DATABASE_URL:-postgresql://${PGUSER}:${PGUSER}@127.0.0.1:${PGPORT}/${PGDB}}"
export HOST="${HOST:-0.0.0.0}"
export PORT="${PORT:-8787}"

if [ "$(id -u)" = "0" ]; then
  echo "[deploy] 请不要用 root 运行（postgres 拒绝 root）；用 ol3 用户进入容器" >&2
  exit 1
fi

# postgres 二进制通常不在 PATH 里（/usr/lib/postgresql/<ver>/bin）
if ! command -v pg_ctl >/dev/null 2>&1; then
  PG_BIN="$(find /usr/lib/postgresql -maxdepth 2 -type d -name bin 2>/dev/null | head -1 || true)"
  [ -n "${PG_BIN}" ] && export PATH="${PG_BIN}:${PATH}"
fi

mkdir -p "$(dirname "${PGDATA}")"
if [ ! -s "${PGDATA}/PG_VERSION" ]; then
  echo "[deploy] initdb ${PGDATA} ..."
  initdb -D "${PGDATA}" -U "${PGUSER}" --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
fi

if ! pg_ctl -D "${PGDATA}" status >/dev/null 2>&1; then
  # 容器被强制停止后可能残留 postmaster.pid
  if [ -f "${PGDATA}/postmaster.pid" ]; then
    OLDPID="$(head -1 "${PGDATA}/postmaster.pid" 2>/dev/null || true)"
    if [ -z "${OLDPID}" ] || ! kill -0 "${OLDPID}" 2>/dev/null; then
      rm -f "${PGDATA}/postmaster.pid"
    fi
  fi
  echo "[deploy] starting postgres ..."
  pg_ctl -D "${PGDATA}" -l /tmp/pg.log \
    -o "-c listen_addresses=127.0.0.1 -p ${PGPORT} -c unix_socket_directories=/tmp" start >/dev/null
else
  echo "[deploy] postgres already running"
fi

for _ in $(seq 1 30); do
  if pg_isready -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1; then break; fi
  sleep 1
done
if ! pg_isready -h 127.0.0.1 -p "${PGPORT}" >/dev/null 2>&1; then
  echo "[deploy] postgres not ready" >&2
  tail -n 30 /tmp/pg.log 2>/dev/null || true
  exit 1
fi

if ! psql -h 127.0.0.1 -p "${PGPORT}" -U "${PGUSER}" -d postgres -tAc \
    "SELECT 1 FROM pg_database WHERE datname='${PGDB}'" | grep -q 1; then
  echo "[deploy] creating database ${PGDB}"
  createdb -h 127.0.0.1 -p "${PGPORT}" -U "${PGUSER}" "${PGDB}"
fi

NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
npm config set registry "${NPM_REGISTRY}"

need_install=0
if [ ! -d node_modules ]; then
  need_install=1
elif [ -f package-lock.json ] && [ package-lock.json -nt node_modules/.package-lock.json ]; then
  need_install=1
fi
if [ "${need_install}" = "1" ]; then
  echo "[deploy] installing npm dependencies ..."
  npm ci --no-audit --no-fund || npm install --no-audit --no-fund
fi

echo "[deploy] building frontend + server ..."
npm run build:all

# 停掉上次由本脚本启动的进程
if [ -f /tmp/ol3-app.pid ]; then
  OLDPID="$(cat /tmp/ol3-app.pid 2>/dev/null || true)"
  if [ -n "${OLDPID}" ] && kill -0 "${OLDPID}" 2>/dev/null; then
    echo "[deploy] stopping previous app (pid ${OLDPID})"
    kill "${OLDPID}" 2>/dev/null || true
    sleep 1
  fi
  rm -f /tmp/ol3-app.pid
fi

echo "[deploy] starting app on ${HOST}:${PORT} ..."
if [ "${MODE}" = "--daemon" ]; then
  nohup node dist-server/index.mjs >> /tmp/ol3-app.log 2>&1 &
  echo $! > /tmp/ol3-app.pid
  echo "[deploy] app started in background (pid $(cat /tmp/ol3-app.pid))"
  echo "[deploy] logs: tail -f /tmp/ol3-app.log"
else
  echo $$ > /tmp/ol3-app.pid
  exec node dist-server/index.mjs
fi
