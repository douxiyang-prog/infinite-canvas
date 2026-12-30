import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const build = "ffmpeg-9.1-essentials_build";
export const archiveUrl = "https://www.gyan.dev/ffmpeg/builds/packages/" + build + ".zip";
const digest = "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd";
type Resolver = { pluginDir: string; resolveFfmpeg(): { file: string; source: string } };

// Use exactly the same lookup rules as the bundled Agent.
export function videoTools(entry: string): Promise<Resolver> {
    return import(pathToFileURL(path.join(path.dirname(entry), "utils", "ffmpeg.js")).href);
}

async function verify(file: string) {
    const options = { windowsHide: true, encoding: "utf8" as const };
    const { stdout } = await run(file, ["-version"], options);
    const version = stdout.match(/^ffmpeg version (\S+)/)?.[1];
    if (!version) throw new Error("无法识别 FFmpeg 版本");
    const { stdout: encoders } = await run(file, ["-hide_banner", "-encoders"], options);
    for (const codec of ["libx264", "aac"]) {
        if (!encoders.includes(" " + codec + " ")) throw new Error("缺少编码器 " + codec);
    }
    return version;
}

export async function checkVideo(tools: Resolver) {
    const { file, source } = tools.resolveFfmpeg();
    try {
        const version = await verify(file);
        return { ready: true, managed: source === "Agent 插件", custom: source === "CANVAS_FFMPEG", detail: `FFmpeg ${version} · ${source} · H.264 / AAC` };
    } catch (error) {
        const reason = (error as NodeJS.ErrnoException).code === "ENOENT" ? "未找到 FFmpeg" : (error as Error).message;
        const custom = source === "CANVAS_FFMPEG";
        return { ready: false, custom, detail: custom ? reason + "，请更正或移除 CANVAS_FFMPEG 后重启管理器。" : reason };
    }
}

export async function installVideo(tools: Resolver, download: typeof fetch, progress: (text: string) => void, local?: string) {
    const dir = tools.pluginDir;
    await mkdir(path.dirname(dir), { recursive: true });
    const temp = await mkdtemp(dir + "-stage-");
    const zip = path.join(temp, "plugin.zip");
    try {
        if (local) {
            await copyFile(local, zip);
        } else {
            progress("正在连接 gyan.dev…");
            const response = await download(archiveUrl);
            if (!response.ok || !response.body) throw new Error("下载失败 HTTP " + response.status);
            let bytes = 0;
            let last = -1;
            const total = Number(response.headers.get("content-length"));
            await pipeline(response.body, async function* (chunks) {
                for await (const chunk of chunks) {
                    bytes += chunk.length;
                    const value = total ? Math.floor(bytes * 100 / total) : Math.floor(bytes / 1048576);
                    if (last !== value) progress("正在下载 " + value + (total ? "%" : " MB"));
                    last = value;
                    yield chunk;
                }
            }, createWriteStream(zip));
        }
        progress("正在校验安装包…");
        const hash = createHash("sha256");
        for await (const chunk of createReadStream(zip)) hash.update(chunk);
        if (hash.digest("hex") !== digest) throw new Error("校验失败，请使用 " + build + ".zip 原包");
        progress("正在解压并检查视频编码器…");
        const tar = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
        await run(tar, ["-xf", zip, "-C", temp, build + "/bin/ffmpeg.exe", build + "/bin/ffprobe.exe", build + "/LICENSE"], { windowsHide: true });
        const bin = path.join(temp, build, "bin");
        await rename(path.join(temp, build, "LICENSE"), path.join(bin, "LICENSE"));
        await verify(path.join(bin, "ffmpeg.exe"));
        await run(path.join(bin, "ffprobe.exe"), ["-version"], { windowsHide: true });
        const backup = temp + "-previous";
        let moved = false;
        try {
            const files = await readdir(dir, { withFileTypes: true });
            if (files.some((file) => !file.isFile() || !["ffmpeg.exe", "ffprobe.exe", "LICENSE"].includes(file.name))) {
                throw new Error("插件目录中存在其他文件，请检查 " + dir);
            }
            await rename(dir, backup);
            moved = true;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        try {
            await rename(bin, dir);
        } catch (error) {
            if (moved) await rename(backup, dir);
            throw error;
        }
        if (moved) await rm(backup, { recursive: true, force: true });
        return await checkVideo(tools);
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
}
