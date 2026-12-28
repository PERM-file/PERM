# syntax=docker/dockerfile:1
# Build from the repository root: docker build -f apps/wiki/Dockerfile .

# ---- build: install and bundle the wiki only ----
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
RUN pnpm --filter @perm/wiki build

# ---- runtime: one bundled server file, the web build and the edition's index ----
FROM node:22-alpine AS runtime
# DROP_ROOT: a mounted volume belongs to root, so the server takes it over at
# start and then goes on as the unprivileged user "node".
ENV NODE_ENV=production \
    STATIC_DIR=/app/public \
    EDITION_DIR=/app/edition \
    DROP_ROOT=on
WORKDIR /app
COPY --from=build /repo/apps/wiki/dist/server.js ./server.js
COPY --from=build /repo/apps/wiki/web/dist ./public
COPY apps/wiki/edition/edition.json apps/wiki/edition/topics.json apps/wiki/edition/guide.gz apps/wiki/edition/local-files.gz ./edition/
EXPOSE 8788
CMD ["node", "server.js"]
