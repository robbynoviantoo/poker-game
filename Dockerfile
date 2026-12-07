FROM oven/bun:1
WORKDIR /app
COPY package.json bun.lock tsconfig.json ./
COPY packages/game/package.json packages/game/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN bun install --frozen-lockfile
COPY . .
RUN bun run --cwd apps/web build
ENV POKERAN_DB=/app/data/pokeran.sqlite
EXPOSE 3000
# Render/Koyeb set PORT; server reads it (default 3000)
CMD ["bun", "apps/server/src/index.ts"]
