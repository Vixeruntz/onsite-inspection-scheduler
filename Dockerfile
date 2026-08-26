FROM node:22-alpine AS deps

WORKDIR /app

# 默认走官方源。原先默认 registry.npmmirror.com，镜像同步有滞后：
# 2026-08-26 依赖升级后 wrangler 4.126.0 在镜像上还是 404，构建直接挂掉。
# 在国内网络下构建时用 --build-arg NPM_REGISTRY=https://registry.npmmirror.com 换回镜像源。
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm config set registry ${NPM_REGISTRY}

COPY package.json package-lock.json pnpm-workspace.yaml tsconfig.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/scheduler/package.json packages/scheduler/package.json

RUN npm ci

FROM node:22-alpine AS builder

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace @inspection/web

FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
ENV NEXT_PUBLIC_API_BASE_URL=/api/backend
ENV API_BASE_URL=http://127.0.0.1:3000/api/backend

COPY --from=builder /app ./

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["npm", "run", "start:web"]
