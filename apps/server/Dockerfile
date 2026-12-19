# Build context: repository root (see infra/docker-compose*.yml)
FROM node:24-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/protocol/package.json packages/protocol/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter @remote-desk/server...
COPY packages/protocol packages/protocol
COPY apps/server apps/server
RUN pnpm --filter @remote-desk/protocol build && pnpm --filter @remote-desk/server build \
  && pnpm --filter @remote-desk/server deploy --prod --legacy /out

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .
RUN mkdir /data && chown node:node /data
ENV DB_PATH=/data/remote-desk.sqlite
VOLUME /data
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
