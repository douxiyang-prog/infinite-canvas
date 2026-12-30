# 构建 Vite 前端产物。
FROM oven/bun:1.3.13 AS web-build

WORKDIR /app/web
COPY web/package.json web/bun.lock ./
ARG BUN_REGISTRY=https://registry.npmmirror.com
RUN printf '[install]\nregistry = "%s"\n' "$BUN_REGISTRY" > bunfig.toml \
    && bun install
COPY VERSION /app/VERSION
COPY CHANGELOG.md /app/CHANGELOG.md
COPY web ./
# Manual update archives carry the installer once, in the prebuilt web output.
RUN if [ -f dist/downloads/canvas-agent-latest.exe ]; then mkdir -p public/downloads && cp dist/downloads/canvas-agent-latest.exe public/downloads/; fi \
    && bun run build

# 运行镜像：只启动静态前端，AI 请求由浏览器前台直连用户自己的接口。
FROM nginx:1.27-alpine

COPY --from=web-build /app/web/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY web/docker-entrypoint.sh /docker-entrypoint.d/40-runtime-config.sh
RUN sed -i 's/\r$//' /docker-entrypoint.d/40-runtime-config.sh \
    && chmod +x /docker-entrypoint.d/40-runtime-config.sh

EXPOSE 3000
