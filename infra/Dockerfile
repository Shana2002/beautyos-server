FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@10.34.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY tools/web.mjs tools/web.mjs
COPY packages packages
COPY apps/admin apps/admin
COPY apps/staff/package.json apps/staff/package.json
RUN pnpm install --frozen-lockfile
ARG BOS_ENV
RUN VITE_ENVIRONMENT=${BOS_ENV} pnpm build
FROM postgres:18-bookworm AS clients
FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PG_BIN=/usr/lib/postgresql/18/bin LISTEN_HOST=0.0.0.0 BOS_KEYS=/run/secrets BOS_DATA=/data
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libpq5 liblz4-1 libzstd1 libssl3 libreadline8 libxml2 libxslt1.1 libicu72 && rm -rf /var/lib/apt/lists/*
COPY --from=clients /usr/lib/postgresql/18/bin /usr/lib/postgresql/18/bin
COPY --from=clients /usr/lib/x86_64-linux-gnu/libpq.so.5* /usr/lib/x86_64-linux-gnu/
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/admin/dist apps/admin/dist
COPY package.json ./
COPY packages packages
COPY apps/api apps/api
COPY apps/worker apps/worker
COPY db db
COPY tools tools
USER node
CMD ["node","apps/api/serve.mjs"]
