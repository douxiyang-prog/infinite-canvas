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

// Pin the approved installer rather than publishing an arbitrary recent build.
const installerName = "Canvas-Agent-Manager-Setup-0.3.7-lite-reframe.exe";
const installerSha256 = "165ce50c9acab5c654200437132a570e4a2f1d4e855282e85e0693f4f1830705";
const installerSource = resolve(webDir, "../..", installerName);
const downloads = resolve(webDir, "public/downloads");
const installer = resolve(downloads, "canvas-agent-latest.exe");
async function prepareAgentDownload() {
    const source = existsSync(installerSource) ? installerSource : installer;
    if (!existsSync(source)) return null;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(source)) hash.update(chunk);
    if (hash.digest("hex") !== installerSha256) throw new Error(`Agent 安装包校验失败：${source}`);
    if (source !== installer) {
        mkdirSync(downloads, { recursive: true });
        copyFileSync(source, installer);
    }
    return { name: installerName, size: Math.round(statSync(installer).size / 1e6) };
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
        __AGENT_DOWNLOAD__: JSON.stringify(await prepareAgentDownload()),
        __APP_VERSION__: JSON.stringify(localVersion),
        __APP_RELEASES__: JSON.stringify(parseChangelog(localChangelog)),
    },
}));
