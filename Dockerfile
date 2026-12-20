FROM --platform=$BUILDPLATFORM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@11.7.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/ apps/
COPY packages/ packages/
RUN pnpm install --frozen-lockfile && pnpm build
COPY scripts/start.mjs scripts/container.mjs scripts/
COPY brand.json ./

FROM node:24-bookworm-slim AS runtime
LABEL org.opencontainers.image.version="1.1.0" \
      org.opencontainers.image.source="https://github.com/cute-baobao/aeo-tracking"
WORKDIR /app
ENV NODE_ENV=production AEO_CONTAINER=1
COPY --from=build /app/pnpm-workspace.yaml /app/brand.json ./
COPY --from=build /app/scripts/ scripts/
COPY --from=build /app/apps/api/dist/index.js apps/api/dist/index.js
COPY --from=build /app/apps/worker/dist/index.js apps/worker/dist/index.js
COPY --from=build /app/apps/web/dist/client/ apps/web/dist/client/
EXPOSE 8741
CMD ["node", "scripts/container.mjs"]
