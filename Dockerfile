# syntax=docker/dockerfile:1
# Targets: `backend` (API + workers) and `frontend` (dashboard + portal).
#   docker build --target backend -t bumd-backend .
#   docker build --target frontend -t bumd-frontend .

FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
# prisma validate in the build script only parses the schema; no database is contacted.
RUN pnpm build

# shortcut: runtime images carry the whole built workspace, dev dependencies included; switch to
# `pnpm deploy --prod` and Next standalone output if image size starts to matter.
# oasdiff is a Go binary; build the pinned release statically so it runs on the slim Node image.
FROM golang:1.26 AS oasdiff
ARG OASDIFF_VERSION=1.46.0
RUN CGO_ENABLED=0 go install github.com/oasdiff/oasdiff@v${OASDIFF_VERSION}

FROM base AS backend
COPY --from=oasdiff /go/bin/oasdiff /usr/local/bin/oasdiff
COPY --from=build --chown=node:node /app /app
USER node
ENV NODE_ENV=production PORT=3100 HOST=0.0.0.0
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Migrations: docker run --rm --env DATABASE_URL bumd-backend pnpm exec prisma migrate deploy --schema apps/backend/prisma/schema.prisma
CMD ["node", "apps/backend/dist/main.js"]

FROM base AS frontend
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/apps/frontend
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["sh", "-c", "exec node_modules/.bin/next start --hostname 0.0.0.0 --port \"$PORT\""]
