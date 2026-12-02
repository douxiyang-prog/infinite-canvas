FROM oven/bun:1.3.13

WORKDIR /app
COPY package.json bun.lock ./
ARG BUN_REGISTRY=https://registry.npmmirror.com
RUN printf '[install]\nregistry = "%s"\n' "$BUN_REGISTRY" > bunfig.toml \
    && bun install --production --frozen-lockfile
COPY src ./src
COPY sql ./sql

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

CMD ["bun", "run", "src/index.ts"]
