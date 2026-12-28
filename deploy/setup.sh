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

# 非交互安装，避免 tzdata 等 debconf 弹框阻塞
export DEBIAN_FRONTEND=noninteractive
export TZ="${TZ:-Asia/Shanghai}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT}"

MODE="${1:-foreground}"
APT_MIRROR="${APT_MIRROR:-mirrors.aliyun.com}"
NODE_MIRROR="${NODE_MIRROR:-https://npmmirror.com/mirrors/node}"
NODE_MAJOR="${NODE_MAJOR:-24}"
NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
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

# ---------- 1. 安装依赖（全部走国内源；已装则跳过） ----------
if ! command -v psql >/dev/null 2>&1 || ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  echo "[setup] installing PostgreSQL + git + 基础工具 (apt mirror: ${APT_MIRROR}) ..."
  sed -i -e "s|http://archive.ubuntu.com/ubuntu|http://${APT_MIRROR}/ubuntu|g" \
         -e "s|http://security.ubuntu.com/ubuntu|http://${APT_MIRROR}/ubuntu|g" \
         /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true
  # 极简镜像可能缺 _apt 沙箱用户，apt 会报 "Could not execute 'gpgv'"；缺则补建
  if ! getent passwd _apt >/dev/null 2>&1 && command -v groupadd >/dev/null 2>&1 && command -v useradd >/dev/null 2>&1; then
    groupadd --system _apt 2>/dev/null || true
    useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin --gid _apt _apt 2>/dev/null || true
    chown -R _apt:_apt /var/lib/apt/lists /var/cache/apt/archives 2>/dev/null || true
  fi
  # 裸 ubuntu:26.04 镜像可能缺 gpgv，apt 无法验签：先不验签模式补装 gpgv
  if ! command -v gpgv >/dev/null 2>&1; then
    apt-get -o Acquire::AllowInsecureRepositories=true update || true
    apt-get -o Acquire::AllowInsecureRepositories=true -o APT::Get::AllowUnauthenticated=true \
      install -y --no-install-recommends gpgv || true
  fi
  APT_EXTRA=()
  if ! apt-get update; then
    echo "[setup] apt update failed, retrying with sandbox user root ..."
    APT_EXTRA=(-o APT::Sandbox::User=root)
    apt-get "${APT_EXTRA[@]}" update
  fi
  apt-get "${APT_EXTRA[@]}" install -y --no-install-recommends \
    ca-certificates curl xz-utils git locales postgresql postgresql-contrib
  rm -rf /var/lib/apt/lists/*
  sed -i 's/^# *\(en_US.UTF-8 UTF-8\)/\1/' /etc/locale.gen 2>/dev/null || true
  locale-gen >/dev/null 2>&1 || true
fi

# Node 24：直接从 npmmirror 下载官方二进制（不走 NodeSource，国内快）
if ! command -v node >/dev/null 2>&1; then
  case "$(uname -m)" in
    x86_64|amd64) NODE_ARCH=x64 ;;
    aarch64|arm64) NODE_ARCH=arm64 ;;
    *) echo "[setup] 不支持的架构: $(uname -m)" >&2; exit 1 ;;
  esac
  echo "[setup] installing Node ${NODE_MAJOR} from ${NODE_MIRROR} ..."
  NODE_VERSION="$(curl -fsSL "${NODE_MIRROR}/index.json" \
    | grep -o "\"version\":\"v${NODE_MAJOR}\\.[0-9.]*\"" | head -1 \
    | sed -E 's/.*"(v[^"]+)"/\1/')"
  if [ -z "${NODE_VERSION}" ]; then
    echo "[setup] 无法从 ${NODE_MIRROR} 获取 Node ${NODE_MAJOR} 版本" >&2
    exit 1
  fi
  mkdir -p /usr/local/lib/nodejs
  curl -fsSL "${NODE_MIRROR}/${NODE_VERSION}/node-${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz" \
    | tar -xJ -C /usr/local/lib/nodejs
  NODE_DIR="/usr/local/lib/nodejs/node-${NODE_VERSION}-linux-${NODE_ARCH}"
  ln -sfn "${NODE_DIR}" /usr/local/lib/nodejs/current
  for b in node npm npx corepack; do
    if [ -x "${NODE_DIR}/bin/${b}" ]; then ln -sf "${NODE_DIR}/bin/${b}" "/usr/local/bin/${b}"; fi
  done
  echo "[setup] node $(node -v), npm $(npm -v)"
fi

# postgres 服务端二进制不在 PATH 里（/usr/lib/postgresql/<ver>/bin）；
# 下面 su 到 postgres 用户后 PATH 会重置，所以统一用绝对路径调用
if command -v pg_ctl >/dev/null 2>&1; then
  PG_BIN="$(dirname "$(command -v pg_ctl)")"
else
  PG_BIN="$(find /usr/lib/postgresql -maxdepth 2 -type d -name bin 2>/dev/null | sort -V | tail -1 || true)"
fi
if [ -z "${PG_BIN}" ] || [ ! -x "${PG_BIN}/initdb" ] || [ ! -x "${PG_BIN}/pg_ctl" ]; then
  echo "[setup] postgres server binaries not found" >&2
  exit 1
fi
export PATH="${PG_BIN}:${PATH}"

# ---------- 2. PostgreSQL（root 不能跑 postgres，改用系统 postgres 用户） ----------
mkdir -p "$(dirname "${PGDATA}")"
if [ ! -s "${PGDATA}/PG_VERSION" ]; then
  echo "[setup] initdb ${PGDATA} ..."
  mkdir -p "${PGDATA}"
  chown -R postgres:postgres "$(dirname "${PGDATA}")"
  su -s /bin/bash postgres -c \
    "'${PG_BIN}/initdb' -D '${PGDATA}' -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8" >/dev/null
fi
chown -R postgres:postgres "${PGDATA}" 2>/dev/null || true

if su -s /bin/bash postgres -c "'${PG_BIN}/pg_ctl' -D '${PGDATA}' status" >/dev/null 2>&1; then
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
    "'${PG_BIN}/pg_ctl' -D '${PGDATA}' -l '${PGDATA}/postgres.log' -o '-c listen_addresses=127.0.0.1 -p ${PGPORT}' start" >/dev/null || {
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

# ---------- 3. 依赖 + 构建（npm 默认走 npmmirror） ----------
npm config set registry "${NPM_REGISTRY}"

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
