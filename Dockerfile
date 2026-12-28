# OL3 Club — 基于 ubuntu:26.04 的多阶段构建（构建与运行都用同一个 ubuntu:26.04，不拉 node 镜像）
# 运行阶段：PostgreSQL + Node 24 + 构建产物（前端 dist/ + 服务端 dist-server/）

##############################
# Stage 1: build（ubuntu:26.04 + Node 24）
##############################
FROM ubuntu:26.04 AS build

ENV DEBIAN_FRONTEND=noninteractive

# apt 国内镜像加速（可 --build-arg APT_MIRROR=mirrors.tuna.tsinghua.edu.cn 覆盖）
ARG APT_MIRROR=mirrors.aliyun.com
RUN sed -i -e "s|http://archive.ubuntu.com/ubuntu|http://${APT_MIRROR}/ubuntu|g" \
           -e "s|http://security.ubuntu.com/ubuntu|http://${APT_MIRROR}/ubuntu|g" \
           /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true

# Node 24：从 npmmirror 下载官方二进制（不走 NodeSource，国内快）
ARG NODE_MIRROR=https://npmmirror.com/mirrors/node
RUN if ! getent passwd _apt >/dev/null 2>&1; then \
      groupadd --system _apt && useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin --gid _apt _apt && \
      chown -R _apt:_apt /var/lib/apt/lists /var/cache/apt/archives 2>/dev/null || true; \
    fi \
    && if ! command -v gpgv >/dev/null 2>&1; then \
      apt-get -o Acquire::AllowInsecureRepositories=true update && \
      apt-get -o APT::Get::AllowUnauthenticated=true install -y --no-install-recommends gpgv; \
    fi \
    && apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl xz-utils \
    && NODE_VERSION="$(curl -fsSL ${NODE_MIRROR}/index.json | grep -o '"version":"v24\.[0-9.]*"' | head -1 | sed -E 's/.*"(v[^"]+)"/\1/')" \
    && NODE_ARCH="$(dpkg --print-architecture | sed 's/amd64/x64/')" \
    && curl -fsSL "${NODE_MIRROR}/${NODE_VERSION}/node-${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz" | tar -xJ -C /usr/local --strip-components=1 \
    && rm -rf /var/lib/apt/lists/* \
    && node -v && npm -v

WORKDIR /app

# 先装依赖（利用层缓存）；npm 走国内镜像（可 --build-arg NPM_REGISTRY=... 覆盖）
ARG NPM_REGISTRY=https://registry.npmmirror.com
COPY package.json package-lock.json* ./
RUN npm config set registry ${NPM_REGISTRY} && (npm ci || npm install)

# 拷贝源码并构建
COPY tsconfig.json tsconfig.app.json tsconfig.node.json tsconfig.server.json vite.config.ts ./
COPY index.html ./
COPY public ./public
COPY src ./src
COPY server ./server
COPY scripts ./scripts
RUN npm run build:all

##############################
# Stage 2: runtime（ubuntu:26.04 + PostgreSQL + Node 24）
##############################
FROM ubuntu:26.04

LABEL maintainer="ds-trae"
LABEL description="OL3 Club - FIFA Online 3 style club manager (Fastify + Postgres)"

# 环境
ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    PGDATA=/data/pg \
    OL3_HOME=/app \
    HOST=0.0.0.0 \
    PORT=8787

# apt 国内镜像加速（可 --build-arg APT_MIRROR=... 覆盖）
ARG APT_MIRROR=mirrors.aliyun.com
RUN sed -i -e "s|http://archive.ubuntu.com/ubuntu|http://${APT_MIRROR}/ubuntu|g" \
           -e "s|http://security.ubuntu.com/ubuntu|http://${APT_MIRROR}/ubuntu|g" \
           /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null || true

# 安装 Node 24（npmmirror 二进制）+ PostgreSQL
ARG NODE_MIRROR=https://npmmirror.com/mirrors/node
RUN if ! getent passwd _apt >/dev/null 2>&1; then \
      groupadd --system _apt && useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin --gid _apt _apt && \
      chown -R _apt:_apt /var/lib/apt/lists /var/cache/apt/archives 2>/dev/null || true; \
    fi \
    && if ! command -v gpgv >/dev/null 2>&1; then \
      apt-get -o Acquire::AllowInsecureRepositories=true update && \
      apt-get -o APT::Get::AllowUnauthenticated=true install -y --no-install-recommends gpgv; \
    fi \
    && apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl xz-utils locales \
      postgresql postgresql-contrib \
    && NODE_VERSION="$(curl -fsSL ${NODE_MIRROR}/index.json | grep -o '"version":"v24\.[0-9.]*"' | head -1 | sed -E 's/.*"(v[^"]+)"/\1/')" \
    && NODE_ARCH="$(dpkg --print-architecture | sed 's/amd64/x64/')" \
    && curl -fsSL "${NODE_MIRROR}/${NODE_VERSION}/node-${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz" | tar -xJ -C /usr/local --strip-components=1 \
    && rm -rf /var/lib/apt/lists/* \
    && sed -i 's/^# *\(en_US.UTF-8 UTF-8\)/\1/' /etc/locale.gen && locale-gen \
    && node -v

# 创建运行用户
RUN groupadd -r ol3 && useradd -r -g ol3 -m -d /app ol3

WORKDIR /app

# 拷贝构建产物（仅产物与运行所需 package 信息）
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY deploy/entrypoint.sh /usr/local/bin/ol3-entrypoint.sh

# 数据目录
RUN mkdir -p /data /data/pg && chown -R ol3:ol3 /data /app

EXPOSE 8787
VOLUME ["/data"]

USER ol3

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=5 \
  CMD curl -fsS http://127.0.0.1:8787/api/health || exit 1

ENTRYPOINT ["ol3-entrypoint.sh"]
