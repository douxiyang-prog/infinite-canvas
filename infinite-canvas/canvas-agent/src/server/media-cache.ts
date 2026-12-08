import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { Router, type Request, type Response } from "express";

import { CONFIG_DIR } from "../config.js";
import { findFfmpeg } from "../cgtw/convert.js";

const CACHE_DIR = path.join(CONFIG_DIR, "media-cache");
const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;

function ensureCacheDir() {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function cleanupCache() {
    ensureCacheDir();
    for (const name of fs.readdirSync(CACHE_DIR)) {
        const file = path.join(CACHE_DIR, name);
        try {
            if (Date.now() - fs.statSync(file).mtimeMs > CACHE_TTL_MS) fs.rmSync(file, { force: true });
        } catch {
            // ignore files that disappear during cleanup
        }
    }
}

function remuxToMp4(input: string, output: string) {
    return new Promise<void>((resolve, reject) => {
        const child = spawn(findFfmpeg(), ["-hide_banner", "-y", "-i", input, "-c", "copy", "-movflags", "+faststart", output], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
        let tail = "";
        child.stderr.on("data", (chunk) => {
            tail = (tail + chunk).slice(-1200);
        });
        child.once("error", () => reject(new Error("未找到 ffmpeg，无法生成 MP4 预览")));
        child.once("close", (code) => {
            if (code === 0) resolve();
            else reject(new Error(`MP4 预览生成失败：${tail.trim().split("\n").slice(-3).join(" ") || `ffmpeg 退出码 ${code}`}`));
        });
    });
}

function convertToMov(input: string, output: string) {
    return new Promise<void>((resolve, reject) => {
        const child = spawn(
            findFfmpeg(),
            ["-hide_banner", "-y", "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output],
            { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
        );
        let tail = "";
        child.stderr.on("data", (chunk) => {
            tail = (tail + chunk).slice(-1500);
        });
        child.once("error", () => reject(new Error("未找到 ffmpeg，无法转换视频。请安装 CGTW 客户端，或设置 CANVAS_FFMPEG")));
        child.once("close", (code) => {
            if (code === 0) resolve();
            else reject(new Error(`视频转换失败：${tail.trim().split("\n").slice(-3).join(" ") || `ffmpeg 退出码 ${code}`}`));
        });
    });
}

export function createMediaCacheRouter() {
    const router = Router();

    router.post("/convert-mov", async (req: Request, res: Response) => {
        cleanupCache();
        const id = randomUUID();
        const key = `${id}.mov`;
        const proxyKey = `${id}.mp4`;
        const input = path.join(CACHE_DIR, `${id}.upload`);
        const output = path.join(CACHE_DIR, key);
        const proxyOutput = path.join(CACHE_DIR, proxyKey);
        try {
            await pipeline(req, fs.createWriteStream(input));
            await convertToMov(input, output);
            await remuxToMp4(output, proxyOutput);
            const stat = fs.statSync(output);
            const proxyStat = fs.statSync(proxyOutput);
            res.json({ ok: true, key, proxyKey, name: String(req.query.name || "video.mov"), bytes: stat.size, proxyBytes: proxyStat.size });
        } catch (error) {
            fs.rmSync(output, { force: true });
            fs.rmSync(proxyOutput, { force: true });
            res.status(422).json({ ok: false, error: error instanceof Error ? error.message : "视频转换失败" });
        } finally {
            fs.rmSync(input, { force: true });
        }
    });

    router.get("/cache/file", (req: Request, res: Response) => {
        const key = String(req.query.key || "");
        if (!/^[a-f0-9-]+\.(mov|mp4)$/i.test(key)) {
            res.status(400).json({ ok: false, error: "缓存文件不合法" });
            return;
        }
        res.sendFile(key, {
            root: CACHE_DIR,
            dotfiles: "deny",
            headers: { "cache-control": "private, max-age=3600", "content-type": key.toLowerCase().endsWith(".mp4") ? "video/mp4" : "video/quicktime" },
        });
    });

    return router;
}
