import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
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

type ExportClip = {
    source?: string;
    url?: string;
    type?: "video" | "image";
    timelineStart: number;
    duration: number;
    sourceIn: number;
};

async function downloadTo(url: string, output: string) {
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`媒体下载失败：HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body as never), fs.createWriteStream(output));
}

function exportArgs(files: string[], clips: ExportClip[], width: number, height: number, fps: number, duration: number, output: string) {
    const inputs: string[] = [];
    for (const [index, clip] of clips.entries()) {
        const file = files[index];
        if (clip.type === "image") {
            inputs.push("-loop", "1", "-t", String(clip.duration), "-i", file);
        } else {
            inputs.push("-ss", String(clip.sourceIn), "-t", String(clip.duration), "-i", file);
        }
    }
    const filters: string[] = [`color=c=black:s=${width}x${height}:r=${fps}:d=${duration}[base]`];
    let previous = "base";
    clips.forEach((clip, index) => {
        const start = Math.max(0, clip.timelineStart);
        const end = start + clip.duration;
        filters.push(`[${index}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,setpts=PTS-STARTPTS+${start}/TB[v${index}]`);
        filters.push(`[${previous}][v${index}]overlay=0:0:eof_action=pass:enable='gte(t,${start})*lt(t,${end})'[o${index}]`);
        previous = `o${index}`;
    });
    return [
        "-hide_banner",
        "-y",
        ...inputs,
        "-filter_complex",
        filters.join(";"),
        "-map",
        `[${previous}]`,
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-r",
        String(fps),
        "-t",
        String(duration),
        "-movflags",
        "+faststart",
        output,
    ];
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

    router.post("/cache/clear", (_req: Request, res: Response) => {
        let files = 0;
        let bytes = 0;
        let failed = 0;
        for (const directory of [CACHE_DIR, path.join(CONFIG_DIR, "cgtw-cache")]) {
            if (!fs.existsSync(directory)) continue;
            for (const name of fs.readdirSync(directory)) {
                const file = path.join(directory, name);
                try {
                    const stat = fs.statSync(file);
                    if (!stat.isFile()) continue;
                    fs.rmSync(file, { force: true });
                    files += 1;
                    bytes += stat.size;
                } catch {
                    failed += 1;
                }
            }
        }
        res.json({ ok: true, files, bytes, failed });
    });

    router.post("/project/select-directory", async (_req: Request, res: Response) => {
        const script = [
            "Add-Type -AssemblyName System.Windows.Forms",
            "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
            "$dialog.Description = '选择剪辑台工程保存目录'",
            "$dialog.ShowNewFolderButton = $true",
            "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
        ].join("; ");
        await new Promise<void>((resolve, reject) => {
            const child = spawn("powershell.exe", ["-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", script], { windowsHide: true });
            let output = "";
            let error = "";
            child.stdout.on("data", (chunk) => {
                output += String(chunk);
            });
            child.stderr.on("data", (chunk) => {
                error += String(chunk);
            });
            child.once("error", () => reject(new Error("无法打开系统文件夹选择框")));
            child.once("close", (code) => {
                if (code !== 0 && !output.trim()) {
                    reject(new Error(error.trim() || "选择目录失败"));
                    return;
                }
                const selected = output.trim();
                if (!selected) {
                    res.json({ ok: false, cancelled: true });
                    resolve();
                    return;
                }
                res.json({ ok: true, path: selected });
                resolve();
            });
        }).catch((error) => res.status(422).json({ ok: false, error: error instanceof Error ? error.message : "选择目录失败" }));
    });

    router.post("/project/write", async (req: Request, res: Response) => {
        const body = req.body as { directory?: string; name?: string; content?: string };
        if (!body.directory?.trim()) return void res.status(422).json({ ok: false, error: "保存目录不能为空" });
        const directory = path.resolve(String(body.directory));
        const name = path.basename(String(body.name || ""));
        if (!directory || !fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
            return void res.status(422).json({ ok: false, error: "保存目录不存在" });
        }
        if (!name || !name.toLowerCase().endsWith(".icproj")) {
            return void res.status(422).json({ ok: false, error: "工程文件名必须为 .icproj" });
        }
        const temp = path.join(directory, `.${name}.${randomUUID()}.tmp`);
        const target = path.join(directory, name);
        try {
            fs.writeFileSync(temp, String(body.content || ""), "utf8");
            fs.renameSync(temp, target);
            res.json({ ok: true, path: target, name });
        } catch (error) {
            fs.rmSync(temp, { force: true });
            res.status(422).json({ ok: false, error: error instanceof Error ? error.message : "写入工程文件失败" });
        }
    });

    router.post("/export", async (req: Request, res: Response) => {
        cleanupCache();
        const body = req.body as {
            clips?: ExportClip[];
            width?: number;
            height?: number;
            fps?: number;
            duration?: number;
            format?: string;
            name?: string;
        };
        const clips = (body.clips || []).filter((clip) => clip.duration > 0 && (clip.source || clip.url));
        if (!clips.length) return void res.status(422).json({ ok: false, error: "没有可导出的片段" });
        const width = Math.max(16, Math.round(Number(body.width) || 1920));
        const height = Math.max(16, Math.round(Number(body.height) || 1080));
        const fps = Math.max(1, Math.round(Number(body.fps) || 25));
        const duration = Math.max(0.04, Number(body.duration) || 0);
        const format = body.format === "mov" ? "mov" : "mp4";
        const id = randomUUID();
        const key = `${id}.${format}`;
        const output = path.join(CACHE_DIR, key);
        const tempFiles: string[] = [];
        const files: string[] = [];
        try {
            for (const [index, clip] of clips.entries()) {
                if (clip.source && fs.existsSync(clip.source)) {
                    files.push(clip.source);
                    continue;
                }
                if (!clip.url || !/^https?:\/\//i.test(clip.url)) throw new Error(`片段 ${index + 1} 没有可访问的媒体路径`);
                const temp = path.join(CACHE_DIR, `${id}-${index}.input`);
                await downloadTo(clip.url, temp);
                tempFiles.push(temp);
                files.push(temp);
            }
            await new Promise<void>((resolve, reject) => {
                const child = spawn(findFfmpeg(), exportArgs(files, clips, width, height, fps, duration, output), { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
                let tail = "";
                child.stderr.on("data", (chunk) => {
                    tail = (tail + chunk).slice(-2000);
                });
                child.once("error", () => reject(new Error("未找到 ffmpeg，无法导出视频")));
                child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`视频导出失败：${tail.trim().split("\n").slice(-3).join(" ") || `ffmpeg 退出码 ${code}`}`))));
            });
            const stat = fs.statSync(output);
            res.json({ ok: true, key, bytes: stat.size, name: String(body.name || `export.${format}`) });
        } catch (error) {
            fs.rmSync(output, { force: true });
            res.status(422).json({ ok: false, error: error instanceof Error ? error.message : "视频导出失败" });
        } finally {
            for (const file of tempFiles) fs.rmSync(file, { force: true });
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
