# Production image for Render: one Bun process serves /api, runs the scheduler (later),
# and serves the built web app. Bun is pinned to match local development.

FROM oven/bun:1.3.3 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
# --ignore-scripts: skips the git-hook installer, which needs a .git folder.
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
# Render passes service env vars as build args. The Sentry DSN is public by design (it ships
# in the browser bundle); never pass secrets this way.
ARG VITE_SENTRY_DSN=""
ARG RENDER_GIT_COMMIT=""
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN VITE_RELEASE=$RENDER_GIT_COMMIT
RUN bun run --filter @pa/web build

FROM oven/bun:1.3.3-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production WEB_DIST_DIR=/app/apps/web/dist
COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN bun install --frozen-lockfile --production --ignore-scripts --filter @pa/server
COPY packages/shared packages/shared
COPY apps/server apps/server
COPY --from=build /app/apps/web/dist apps/web/dist
USER bun
EXPOSE 3000
CMD ["bun", "apps/server/src/index.ts"]
