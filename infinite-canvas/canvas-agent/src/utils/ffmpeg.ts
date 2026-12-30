import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const pluginDir = path.join(os.homedir(), ".infinite-canvas", "plugins", "ffmpeg");

// Resolve on each use so installing the plugin does not interrupt an active Agent.
export function resolveFfmpeg() {
    const custom = process.env.CANVAS_FFMPEG;
    if (custom && fs.statSync(custom, { throwIfNoEntry: false })?.isFile()) return { file: custom, source: "CANVAS_FFMPEG" };
    if (process.platform === "win32") {
        const plugin = path.join(pluginDir, "ffmpeg.exe");
        if (fs.existsSync(plugin)) return { file: plugin, source: "Agent 插件" };
        for (const root of ["C:\\CgTeamWork_v7", "C:\\CgTeamWork_v6", "C:\\cgteamwork"]) {
            const file = path.join(root, "bin", "base", "app", "ffmpeg.exe");
            if (fs.existsSync(file)) return { file, source: "CGTW" };
        }
    }
    return { file: "ffmpeg", source: "系统 PATH" };
}
