import { spawn } from "node:child_process";

import { findFfmpeg } from "../cgtw/convert.js";

export type EditorFrameCaptureInput = {
    sourcePath?: string;
    url?: string;
    sourceSeconds: number;
};

export async function captureEditorFrame(input: EditorFrameCaptureInput) {
    const source = input.sourcePath || input.url;
    if (!source) throw new Error("当前片段缺少可读取的媒体地址");
    const seconds = Math.max(0, Number(input.sourceSeconds) || 0);
    const chunks: Buffer[] = [];
    let stderr = "";
    let bytes = 0;
    await new Promise<void>((resolve, reject) => {
        const child = spawn(
            findFfmpeg(),
            ["-hide_banner", "-loglevel", "error", "-ss", String(seconds), "-i", source, "-map", "0:v:0", "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"],
            { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
        );
        const timer = setTimeout(() => {
            child.kill();
            reject(new Error("预览帧读取超时"));
        }, 30_000);
        child.stdout.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 24 * 1024 * 1024) {
                child.kill();
                reject(new Error("预览帧超过 24 MB，无法返回"));
                return;
            }
            chunks.push(chunk);
        });
        child.stderr.on("data", (chunk) => {
            stderr = (stderr + String(chunk)).slice(-1500);
        });
        child.once("error", (error) => {
            clearTimeout(timer);
            reject(new Error(`无法启动 ffmpeg：${error.message}`));
        });
        child.once("close", (code) => {
            clearTimeout(timer);
            if (code !== 0) {
                reject(new Error(stderr.trim() || `ffmpeg 退出码 ${code}`));
                return;
            }
            resolve();
        });
    });
    const png = Buffer.concat(chunks);
    if (!png.length) throw new Error("ffmpeg 未返回预览帧");
    return {
        mimeType: "image/png",
        dataUrl: `data:image/png;base64,${png.toString("base64")}`,
    };
}

