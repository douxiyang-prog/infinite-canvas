import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

import { parseChangelog } from "./src/lib/release";

const webDir = dirname(fileURLToPath(import.meta.url));
const localVersion = readFileSync(resolve(webDir, "../VERSION"), "utf8").trim() || "dev";
const localChangelog = readFileSync(resolve(webDir, "../CHANGELOG.md"), "utf8");

const downloads = resolve(webDir, "public/downloads");
async function prepareDownload(name: string, sha256: string, file = name) {
    const original = resolve(webDir, "../..", name);
    const destination = resolve(downloads, file);
    const source = existsSync(original) ? original : destination;
    if (!existsSync(source)) return null;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(source)) hash.update(chunk);
    if (hash.digest("hex") !== sha256) throw new Error(`下载文件校验失败：${source}`);
    if (source !== destination) {
        mkdirSync(downloads, { recursive: true });
        copyFileSync(source, destination);
    }
    return { name, file, size: Math.round(statSync(destination).size / 1e6) };
}

// Expose /plugins/index.json with local plugin files from public/plugins.
// The frontend can discover and list them when enabled; development reads the directory live, while builds emit a static registry.
function localPluginsManifest(): Plugin {
    const pluginsDir = resolve(webDir, "public/plugins");
    const listLocalPlugins = () => {
        try {
            return readdirSync(pluginsDir)
                .filter((file) => file.endsWith(".js"))
                .sort()
                .map((file) => `/plugins/${file}`);
        } catch {
            return [];
        }
    };
    return {
        name: "local-plugins-manifest",
        configureServer(server) {
            server.middlewares.use("/plugins/index.json", (_req, res) => {
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(listLocalPlugins()));
            });
        },
        generateBundle() {
            this.emitFile({ type: "asset", fileName: "plugins/index.json", source: JSON.stringify(listLocalPlugins()) });
        },
    };
}

export default defineConfig(async () => ({
    base: process.env.VITE_BASE || "/",
    plugins: [react(), localPluginsManifest()],
    server: {
        proxy: {
            "/api": "http://127.0.0.1:8080",
        },
    },
    resolve: {
        alias: {
            "@": resolve(webDir, "src"),
        },
    },
    define: {
        __TOOL_DOWNLOADS__: JSON.stringify({
            agent: await prepareDownload("Canvas-Agent-Manager-Setup-0.3.7-lite-caption-layers.exe", "47e43a8ef5eeab48d8b9f2638a2c8712ee959f9e35ed5babb5a72bd9e7b1a773", "canvas-agent-latest.exe"),
            ffmpeg: await prepareDownload("ffmpeg-9.1-essentials_build.zip", "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd"),
        }),
        __APP_VERSION__: JSON.stringify(localVersion),
        __APP_RELEASES__: JSON.stringify(parseChangelog(localChangelog)),
    },
}));
