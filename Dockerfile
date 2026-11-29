FROM node:24-alpine AS build
RUN npm install --global pnpm@12.6.0
WORKDIR /repo
# Primero solo los manifiestos: si no cambian, Docker reutiliza la capa de dependencias.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --prod --filter @sv-cortito/api
COPY apps/api/src apps/api/src

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /repo .
WORKDIR /app/apps/api
USER node
EXPOSE 3000
# Node 24 ejecuta TypeScript directamente (quita los tipos al cargar): no hay paso de build.
CMD ["node", "src/main.ts"]
