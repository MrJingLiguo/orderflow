FROM node:22-alpine

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# 国内服务器可改用镜像加速：--registry=https://registry.npmmirror.com
# --config.minimum-release-age=0：跳过 pnpm v12 的"最低发布年龄"供应链策略
# --allow-build=esbuild：允许 esbuild 安装脚本（v12 非交互环境缺它直接报错）
RUN corepack enable && pnpm install --frozen-lockfile \
    --config.minimum-release-age=0 \
    --allow-build=esbuild --allow-build=better-sqlite3 \
    --registry=https://registry.npmmirror.com

COPY . .
RUN pnpm build

ENV NODE_ENV=production
ENV PORT=8787
VOLUME ["/app/data", "/app/config"]

EXPOSE 8787

CMD ["node", "server/index.mjs"]
