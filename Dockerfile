FROM node:24-alpine AS base
# corepack (incluido en Node 24) instala la versión de pnpm fijada en `packageManager`.
RUN corepack enable
WORKDIR /repo
# Primero solo los manifiestos: si no cambian, Docker reutiliza la capa de dependencias.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

# Interfaz: se compila a archivos estáticos que luego sirve la API.
FROM base AS web
RUN pnpm install --frozen-lockfile --filter @sv-cortito/web
COPY apps/web apps/web
RUN pnpm --filter @sv-cortito/web build

FROM base AS api
RUN pnpm install --frozen-lockfile --prod --filter @sv-cortito/api
COPY apps/api/src apps/api/src
COPY apps/api/drizzle apps/api/drizzle

FROM node:24-alpine
ENV NODE_ENV=production
ENV WEB_DIST_DIR=/app/apps/web/dist
WORKDIR /app
COPY --from=api --chown=node:node /repo .
COPY --from=web --chown=node:node /repo/apps/web/dist apps/web/dist
WORKDIR /app/apps/api
USER node
EXPOSE 3000
# Node 24 ejecuta TypeScript directamente (quita los tipos al cargar): no hay paso de build.
# Primero las migraciones; `exec` deja a Node como proceso principal para que reciba SIGTERM.
CMD ["sh", "-c", "node src/migrate.ts && exec node src/main.ts"]
