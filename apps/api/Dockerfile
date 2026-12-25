# build from the repo root: docker build -f apps/api/Dockerfile .
FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS prune
COPY . .
RUN pnpm dlx turbo@2.11.13 prune @wg/api --docker

FROM base AS build
# keep the packages inside /repo
ENV pnpm_config_enable_global_virtual_store=false
COPY --from=prune /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=prune /repo/out/full/ .
RUN pnpm turbo run build --filter=@wg/api \
 && pnpm --filter=@wg/api deploy --prod --legacy /app

FROM node:24-alpine AS run
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000
WORKDIR /app
COPY --from=build --chown=node:node /app .
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
