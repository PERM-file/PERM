# syntax=docker/dockerfile:1

# ---- build: install, test-compile and bundle everything ----
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/inscribe/package.json packages/inscribe/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/wiki/package.json apps/wiki/
RUN pnpm install --frozen-lockfile
COPY . .
# The wiki is a service of its own, with its own Dockerfile.
RUN pnpm -r --filter '!@perm/wiki' build

# ---- runtime: one bundled server file plus the static web build ----
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    STATIC_DIR=/app/public
WORKDIR /app
COPY --from=build /repo/apps/api/dist/server.js ./server.js
COPY --from=build /repo/apps/web/dist ./public
USER node
EXPOSE 8787
CMD ["node", "server.js"]
