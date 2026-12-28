#!/usr/bin/env bash
# OL3 Club 容器入口：先启动 PostgreSQL，再启动 Fastify（托管前端 + REST + /mcp）
set -euo pipefail

export PGDATA="${PGDATA:-/data/pg}"
export DATABASE_URL="${DATABASE_URL:-postgresql://ol3:ol3@127.0.0.1:5432/ol3}"

echo "[ol3] == entrypoint: data dir ${PGDATA} =="

# ---------- 1. 初始化 PostgreSQL ----------
# 容器内 postgres 二进制由 debian 包提供（不在 PATH 中），路径需探测
PG_BIN="$(find /usr/lib/postgresql -maxdepth 2 -type d -name bin | head -1)"
export PATH="${PG_BIN}:${PATH}"

if [ ! -s "${PGDATA}/PG_VERSION" ]; then
  echo "[ol3] initdb ${PGDATA} ..."
  mkdir -p "${PGDATA}"
  # 以当前用户（ol3）运行 initdb，避免以 root 拒绝启动
  initdb -D "${PGDATA}" -U ol3 --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
fi

echo "[ol3] starting postgres ..."
# 监听本机；对容器内服务可用
# unix_socket_directories=/tmp：默认 /var/run/postgresql 属主是 postgres，非 root 用户 ol3 无写权限
pg_ctl -D "${PGDATA}" -l /tmp/pg.log \
  -o "-c listen_addresses=127.0.0.1 -p 5432 -c unix_socket_directories=/tmp" start \
  || { echo "[ol3] postgres start failed"; cat /tmp/pg.log 2>/dev/null || true; exit 1; }

# ---------- 2. 等 Postgres 就绪，创建库 ----------
echo "[ol3] waiting for postgres ..."
for i in $(seq 1 30); do
  if pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then break; fi
  sleep 1
done

psql -h 127.0.0.1 -U ol3 -d postgres -tc "SELECT 1 FROM pg_database WHERE datname='ol3'" | grep -q 1 \
  || psql -h 127.0.0.1 -U ol3 -d postgres -c "CREATE DATABASE ol3 OWNER ol3"

# ---------- 3. 启动 Fastify ----------
echo "[ol3] starting Fastify (port ${PORT:-8787}) ..."
exec node /app/dist-server/index.mjs
