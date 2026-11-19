FROM oven/bun:1
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile && bun run --cwd apps/web build
ENV POKERAN_DB=/app/data/pokeran.sqlite
# Render/Koyeb set PORT; server reads it (default 3000)
CMD ["bun", "apps/server/src/index.ts"]
