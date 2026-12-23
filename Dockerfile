FROM node:24-slim AS base
WORKDIR /app
RUN npm install -g pnpm@10.33.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# everything, including the Nest and Prisma CLIs
FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm prisma generate --config prisma7.config.ts && pnpm build

# only what the server needs at runtime
FROM base AS prod-deps
RUN pnpm install --frozen-lockfile --prod

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
# Cloud Run sets PORT; main.ts reads it
CMD ["node", "dist/src/main"]
