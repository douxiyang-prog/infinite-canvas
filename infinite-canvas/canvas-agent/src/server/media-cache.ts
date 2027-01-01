import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { Router, type Request, type Response } from "express";

import { CONFIG_DIR, getCacheDirectory, getCgtwCacheDirectory, getMediaCacheDirectory, loadConfig, resolveCacheDirectory, saveConfig } from "../config.js";
import { findFfmpeg } from "../cgtw/convert.js";

const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;

function ensureCacheDir() {
    fs.mkdirSync(getMediaCacheDirectory(), { recursive: true });
}

function cleanupCache() {
    ensureCacheDir();
    const cacheDir = getMediaCacheDirectory();
    for (const name of fs.readdirSync(cacheDir)) {
        const file = path.join(cacheDir, name);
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
        child.once("error", () => reject(new Error("无法启动 FFmpeg，请在酷鲸 AI 管理器的「视频插件」中检查并安装 FFmpeg")));
        child.once("close", (code) => {
            if (code === 0) resolve();
            else reject(new Error(`视频转换失败：${tail.trim().split("\n").slice(-3).join(" ") || `ffmpeg 退出码 ${code}`}`));
        });
    });
}

function frameRate(rate?: string) {
    const [num, den = 1] = (rate ?? "").split("/").map(Number);
    const fps = num / den;
    return Number.isFinite(fps) && fps > 0 ? fps : 0;
}

export function parseProbeStreams(stdout: string) {
    const parsed = JSON.parse(stdout) as { streams?: Array<{ codec_type: string; channels?: number; sample_rate?: string; avg_frame_rate?: string; r_frame_rate?: string }> };
    const audio = parsed.streams?.find((stream) => stream.codec_type === "audio");
    const video = parsed.streams?.find((stream) => stream.codec_type === "video");
    const sourceFps = frameRate(video?.avg_frame_rate) || frameRate(video?.r_frame_rate);
    if (!sourceFps && (video || !audio)) return null;
    return { hasAudio: Boolean(audio), channels: Number(audio?.channels) || 0, sampleRate: Number(audio?.sample_rate) || 0, sourceFps };
}

export function parseFfmpegAudioProbe(stderr: string) {
    const match = stderr.match(/Audio:\s*[^,\n]+,\s*(\d+)\s*Hz,\s*([^,\n]+)/i);
    // The stream summary rounds 24000/1001 to 23.98. Prefer the input filter's rational rate.
    const sourceFps = frameRate(stderr.match(/config in time_base:[^\n]*?frame_rate:\s*(\d+\/\d+)/i)?.[1])
        || frameRate(stderr.match(/Video:[^\n]*?(\d+(?:\.\d+)?)\s*fps/i)?.[1]);
    if (!match && !sourceFps) return null;
    const layout = match?.[2].toLowerCase() ?? "";
    const channels = layout.includes("stereo") ? 2 : layout.includes("mono") ? 1 : Number(layout.match(/^(\d+)\s*channels/)?.[1]) || 0;
    return { hasAudio: Boolean(match), channels, sampleRate: Number(match?.[1]) || 0, sourceFps };
}

async function readProbeOutput(command: string, args: string[], pipe: "stdout" | "stderr", signal: AbortSignal) {
    const child = spawn(command, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], signal });
    let output = "";
    child[pipe].setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    child[pipe === "stdout" ? "stderr" : "stdout"].resume();
    // once rejects on spawn error. A later close event cannot settle the fallback probe.
    const [code] = await once(child, "close");
    return pipe === "stdout" && code !== 0 ? "" : output;
}

async function probeMediaHasAudio(source?: string, url?: string) {
    const input = source || url;
    if (!input) throw new Error("缺少媒体地址");
    const ffmpeg = findFfmpeg();
    const sibling = path.join(path.dirname(ffmpeg), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
    const candidates = path.isAbsolute(sibling) && fs.existsSync(sibling) ? [sibling, "ffprobe"] : ["ffprobe"];
    const signal = AbortSignal.timeout(30_000);
    const args = ["-v", "error", "-show_entries", "stream=codec_type,channels,sample_rate,avg_frame_rate,r_frame_rate", "-of", "json", input];
    for (const bin of candidates) {
        try {
            const stdout = await readProbeOutput(bin, args, "stdout", signal);
            const metadata = stdout && parseProbeStreams(stdout);
            if (metadata) return metadata;
        } catch {
            if (signal.aborted) throw new Error("媒体探测超时");
        }
    }
    // FFmpeg prints stream metadata on stderr even when there is no audio track.
    let stderr: string;
    try {
        stderr = await readProbeOutput(ffmpeg, ["-hide_banner", "-i", input, "-map", "0:v:0", "-vf", "showinfo", "-frames:v", "1", "-f", "null", "-"], "stderr", signal);
    } catch {
        throw new Error(signal.aborted ? "媒体探测超时" : "无法启动媒体探测工具，请检查 FFmpeg 和 FFprobe 的安装路径");
    }
    const metadata = parseFfmpegAudioProbe(stderr);
    if (!metadata) throw new Error("无法读取媒体信息，请检查源文件是否可访问、格式是否受支持");
    return metadata;
}

type WaveformData = { version: 1; peaksPerSecond: number; peaks: number[]; left: number[]; right: number[]; rms: number[] };

function waveformCacheFile(key: string) {
    const hash = createHash("sha256").update(key).digest("hex");
    return path.join(getMediaCacheDirectory(), `waveform-${hash}.json`);
}

function readCachedWaveform(file: string) {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as WaveformData;
        if (parsed.version === 1 && parsed.peaksPerSecond > 0 && parsed.peaks.length && parsed.left.length === parsed.peaks.length && parsed.right.length === parsed.peaks.length && parsed.rms.length === parsed.peaks.length) return parsed;
    } catch {
        // Rebuild incomplete or outdated waveform caches.
    }
    return null;
}

function probeMediaWaveform(source?: string, url?: string, cacheKey = source || url || "") {
    return new Promise<WaveformData>((resolve, reject) => {
        const input = source || url;
        if (!input) {
            reject(new Error("缺少媒体地址"));
            return;
        }
        ensureCacheDir();
        const cacheFile = waveformCacheFile(cacheKey);
        const cached = readCachedWaveform(cacheFile);
        if (cached) {
            resolve(cached);
            return;
        }
        const peaksPerSecond = 200;
        const sampleRate = 48000;
        const framesPerBucket = sampleRate / peaksPerSecond;
        const child = spawn(findFfmpeg(), ["-hide_banner", "-v", "error", "-i", input, "-map", "0:a:0", "-vn", "-ac", "2", "-ar", String(sampleRate), "-f", "s16le", "pipe:1"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        const result: WaveformData = { version: 1, peaksPerSecond, peaks: [], left: [], right: [], rms: [] };
        let carry = Buffer.alloc(0);
        let peak = 0;
        let leftPeak = 0;
        let rightPeak = 0;
        let squares = 0;
        let bucketFrames = 0;
        let stderr = "";
        const timer = setTimeout(() => {
            child.kill();
            reject(new Error("波形生成超时"));
        }, 120_000);
        child.stdout.on("data", (chunk: Buffer) => {
            const data = carry.length ? Buffer.concat([carry, Buffer.from(chunk)]) : Buffer.from(chunk);
            const complete = data.length - (data.length % 4);
            carry = data.subarray(complete);
            for (let offset = 0; offset < complete; offset += 4) {
                const left = data.readInt16LE(offset) / 32768;
                const right = data.readInt16LE(offset + 2) / 32768;
                const loudest = Math.max(Math.abs(left), Math.abs(right));
                peak = Math.max(peak, loudest);
                leftPeak = Math.max(leftPeak, Math.abs(left));
                rightPeak = Math.max(rightPeak, Math.abs(right));
                squares += (left * left + right * right) / 2;
                bucketFrames += 1;
                if (bucketFrames >= framesPerBucket) {
                    result.peaks.push(Number(peak.toFixed(5)));
                    result.left.push(Number(leftPeak.toFixed(5)));
                    result.right.push(Number(rightPeak.toFixed(5)));
                    result.rms.push(Number(Math.sqrt(squares / Math.max(1, bucketFrames)).toFixed(5)));
                    peak = 0;
                    leftPeak = 0;
                    rightPeak = 0;
                    squares = 0;
                    bucketFrames = 0;
                }
            }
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
                reject(new Error(stderr.trim().split("\n").slice(-2).join(" ") || `ffmpeg 退出码 ${code}`));
                return;
            }
            if (bucketFrames > 0) {
                result.peaks.push(Number(peak.toFixed(5)));
                result.left.push(Number(leftPeak.toFixed(5)));
                result.right.push(Number(rightPeak.toFixed(5)));
                result.rms.push(Number(Math.sqrt(squares / bucketFrames).toFixed(5)));
            }
            if (!result.peaks.length) {
                reject(new Error("媒体不包含可读取的音频样本"));
                return;
            }
            const temp = `${cacheFile}.${randomUUID()}.tmp`;
            fs.writeFileSync(temp, JSON.stringify(result));
            fs.renameSync(temp, cacheFile);
            resolve(result);
        });
    });
}

type ExportClip = {
    source?: string;
    url?: string;
    type?: "video" | "image" | "audio";
    captionImage?: boolean;
    timelineStart: number;
    duration: number;
    sourceIn: number;
    speed?: number;
    gainDb?: number;
    fadeIn?: number;
    fadeOut?: number;
    videoFadeIn?: number;
    videoFadeOut?: number;
    videoFadeMode?: "dip-to-black" | "cross-dissolve";
    colorGrade?: {
        enabled?: boolean;
        look?: string;
        lookIntensity?: number;
        lutText?: string;
        lutName?: string;
        lutPath?: string;
        exposure?: number;
        contrast?: number;
        saturation?: number;
        temperature?: number;
        tint?: number;
        shadows?: { x: number; y: number };
        midtones?: { x: number; y: number };
        highlights?: { x: number; y: number };
        shadowsLevel?: number;
        midtonesLevel?: number;
        highlightsLevel?: number;
        fade?: number;
    };
    transform?: {
        fit?: "cover" | "contain" | "free";
        scale?: number;
        x?: number;
        y?: number;
        opacity?: number;
    };
    sourceMatrix?: string;
};

async function downloadTo(url: string, output: string) {
    const response = await fetch(url);
    if (!response.ok || !response.body) throw new Error(`媒体下载失败：HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body as never), fs.createWriteStream(output));
}

type CaptionStyle = { opacity?: number; fontFamily?: string; fontSize?: number; bold?: boolean; color?: string; outlineColor?: string; outline?: boolean; shadow?: boolean; x?: number; y?: number; align?: "left" | "center" | "right" };
type CaptionLayer = { beforeClip: number; blocks: Array<{ start: number; end: number; text: string; style: CaptionStyle }> };
type CaptionExport = { beforeClip: number; path: string };

function isHdFrame(width: number, height: number) {
    return width >= 1280 || height > 576;
}

/** 按素材标记选择 YUV 矩阵；无标记时与浏览器一致，高清按 BT.709。 */
export function detectColorMatrix(info: string) {
    const video = info.split("\n").find((line) => line.includes("Video:")) || "";
    if (/bt709/.test(video)) return "bt709";
    if (/bt470bg|smpte170m/.test(video)) return "bt601";
    if (/bt2020/.test(video)) return "bt2020";
    const size = video.match(/, (\d{2,5})x(\d{2,5})/);
    return size && isHdFrame(Number(size[1]), Number(size[2])) ? "bt709" : "bt601";
}

function probeColorMatrix(file: string) {
    return new Promise<string>((resolve) => {
        const child = spawn(findFfmpeg(), ["-hide_banner", "-i", file], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
        let info = "";
        child.stderr.on("data", (chunk) => {
            info += chunk;
        });
        child.once("error", () => resolve("auto"));
        child.once("close", () => resolve(detectColorMatrix(info)));
    });
}

export function escapeFfmpegFilterPath(value: string) {
    return value.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

export function assCaptionPosition(style: CaptionStyle, width: number, height: number) {
    const fontSize = Math.max(8, Math.round((style.fontSize || 64) * (height / 720)));
    return {
        x: Math.round(Math.max(0, Math.min(1, style.x ?? 0.5)) * width),
        y: Math.round(Math.max(0, Math.min(1, style.y ?? 0.8)) * height),
        fontSize,
    };
}

export function captionAss(blocks: CaptionLayer["blocks"], width: number, height: number, fps: number) {
    const time = (frames: number) => {
        // ASS uses centiseconds. Keep the boundary on the intended video frame.
        const cs = Math.floor((frames * 100) / fps + 1e-7);
        const two = (n: number) => String(n).padStart(2, "0");
        return `${Math.floor(cs / 360000)}:${two(Math.floor(cs / 6000) % 60)}:${two(Math.floor(cs / 100) % 60)}.${two(cs % 100)}`;
    };
    const hex = (n: number) => Math.round(n).toString(16).padStart(2, "0").toUpperCase();
    const color = (rgb: string, opacity: number) => `&H${hex(255 * (1 - opacity))}${rgb.replace("#", "").match(/../g)?.reverse().join("").toUpperCase()}`;
    const styles = new Map<string, string>();
    const events = blocks.map(({ start, end, text, style }, index) => {
        const { x, y, fontSize } = assCaptionPosition(style, width, height);
        const opacity = Math.max(0, Math.min(1, style.opacity ?? 1));
        const parameters = [
            (style.fontFamily || "Arial").replace(/[,\r\n]/g, ""), fontSize, color(style.color || "#ffffff", opacity),
            "&H000000FF", color(style.outlineColor || "#111111", opacity), color("#000000", opacity * 0.85),
            style.bold ? -1 : 0, 0, 0, 0, 100, 100, 0, 0, 1, style.outline === false ? 0 : 2, style.shadow ? 2 : 0, 5, 0, 0, 0, 1,
        ].join(",");
        if (!styles.has(parameters)) styles.set(parameters, `Canvas${styles.size}`);
        const line = text.trim().replace(/\r\n?|\n/g, "\\N");
        return `Dialogue: ${index},${time(start)},${time(end)},${styles.get(parameters)},,0,0,0,,{\\an5\\pos(${x},${y})\\q2}${line}`;
    });
    return [
        "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${width}`, `PlayResY: ${height}`, "WrapStyle: 0", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        ...Array.from(styles, ([parameters, name]) => `Style: ${name},${parameters}`), "",
        "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text", ...events,
    ].join("\n");
}

export function exportArgs(files: string[], clips: ExportClip[], width: number, height: number, fps: number, duration: number, output: string, captionExports: CaptionExport[] = []) {
    const outputMatrix = isHdFrame(width, height) ? "bt709" : "bt601";
    const inputs: string[] = [];
    for (const [index, clip] of clips.entries()) {
        const file = files[index];
        if (clip.type === "image") {
            inputs.push("-i", file);
        } else {
            inputs.push("-ss", String(clip.sourceIn), "-t", String(clip.duration * Math.max(0.25, Math.min(4, clip.speed || 1))), "-i", file);
        }
    }
    const filters: string[] = [`color=c=black:s=${width}x${height}:r=${fps}:d=${duration}[base]`];
    const audioLabels: string[] = [];
    const dipFades: Array<{ start: number; duration: number; direction: "in" | "out" }> = [];
    let previous = "base";
    const finishPicture = () => {
        dipFades.sort((a, b) => a.start - b.start).forEach((fade, index) => {
            const next = `dip${index}`;
            filters.push(`[${previous}]fade=t=${fade.direction}:st=${fade.start}:d=${fade.duration}:color=black[${next}]`);
            previous = next;
        });
        dipFades.length = 0;
    };
    const addText = (beforeClip: number) => {
        const layer = captionExports.find((entry) => entry.beforeClip === beforeClip);
        if (!layer) return;
        filters.push(`[${previous}]subtitles=filename='${escapeFfmpegFilterPath(layer.path)}'[captioned${beforeClip}]`);
        previous = `captioned${beforeClip}`;
    };
    clips.forEach((clip, index) => {
        if (clip.captionImage) {
            finishPicture();
            addText(index);
        }
        const start = Math.max(0, clip.timelineStart);
        const end = start + clip.duration;
        if (clip.type === "audio") {
            const speed = Math.max(0.25, Math.min(4, clip.speed || 1));
            const gainDb = Math.max(-60, Math.min(24, clip.gainDb || 0));
            const fadeIn = Math.max(0, Math.min(clip.duration, clip.fadeIn || 0));
            const fadeOut = Math.max(0, Math.min(clip.duration, clip.fadeOut || 0));
            const atempo: string[] = [];
            let tempo = speed;
            while (tempo > 2) {
                atempo.push("atempo=2");
                tempo /= 2;
            }
            while (tempo < 0.5) {
                atempo.push("atempo=0.5");
                tempo /= 0.5;
            }
            atempo.push(`atempo=${tempo}`);
            const audioFilters = [`[${index}:a]${atempo[0]}`, ...atempo.slice(1), `volume=${gainDb}dB`];
            if (fadeIn > 0) audioFilters.push(`afade=t=in:st=0:d=${fadeIn}`);
            if (fadeOut > 0) audioFilters.push(`afade=t=out:st=${Math.max(0, clip.duration - fadeOut)}:d=${fadeOut}`);
            audioFilters.push(`adelay=${Math.round(start * 1000)}|${Math.round(start * 1000)}`, `apad=whole_dur=${duration}`);
            filters.push(`${audioFilters.join(",")}[a${index}]`);
            audioLabels.push(`[a${index}]`);
            return;
        }
        const grade = clip.colorGrade?.enabled === false ? undefined : clip.colorGrade;
        const transform = clip.transform || {};
        const scale = Math.max(0.1, Math.min(4, transform.scale ?? 1));
        const opacity = Math.max(0, Math.min(1, transform.opacity ?? 1));
        let input = `[${index}:v]`;
        const isImage = clip.type === "image";
        // Downloaded images use .input and can be decoded by a demuxer without -loop.
        const videoFilters = isImage
            ? ["trim=end_frame=1", "format=rgba", `tpad=stop_mode=clone:stop_duration=${clip.duration}`, `settb=1/${fps}`, `setpts=PTS-STARTPTS+${Math.round(start * fps)}`]
            : [`setpts=(PTS-STARTPTS)/${Math.max(0.25, Math.min(4, clip.speed || 1))}+${start}/TB`];
        const fit = transform.fit;
        if (fit === "cover") {
            // Pan is a fraction of the available crop travel, independent of output resolution.
            const fraction = (value = 0) => (1 + Math.max(-1, Math.min(1, value))) / 2;
            const zoom = Math.max(1, scale);
            videoFilters.push(
                `crop=w='max(1,round(min(iw,ih*${width}/${height}/sar)/${zoom}))':h='max(1,round(min(ih,iw*sar*${height}/${width})/${zoom}))':x='(iw-ow)*${fraction(transform.x)}':y='(ih-oh)*${fraction(transform.y)}':exact=1`,
                `scale=${width}:${height}`,
            );
        } else if (fit === "contain" || fit === "free") {
            const zoom = fit === "contain" ? 1 : scale;
            videoFilters.push(`scale=w='max(2,round(min(${width},${height}*dar)*${zoom}/2)*2)':h='max(2,round(min(${height},${width}/dar)*${zoom}/2)*2)'`);
        } else {
            // Preserve pre-reframe projects that translate an already cropped image.
            videoFilters.push(`scale=${width}:${height}:force_original_aspect_ratio=increase`, `crop=${width}:${height}`, `scale=trunc(iw*${scale}/2)*2:trunc(ih*${scale}/2)*2`);
        }
        videoFilters.push("setsar=1");
        // 透明度滤镜放在调色之后，避免调色时丢失 alpha。
        const alphaFilters: string[] = [];
        if (opacity < 1) alphaFilters.push(`colorchannelmixer=aa=${opacity}`);
        const videoFadeIn = Math.max(0, Math.min(clip.duration, clip.videoFadeIn ?? 0));
        const videoFadeOut = Math.max(0, Math.min(clip.duration, clip.videoFadeOut ?? 0));
        if ((videoFadeIn > 0 || videoFadeOut > 0) && (clip.videoFadeMode || "dip-to-black") === "cross-dissolve") {
            if (videoFadeIn > 0) alphaFilters.push(`fade=t=in:st=${start}:d=${videoFadeIn}:alpha=1`);
            if (videoFadeOut > 0) alphaFilters.push(`fade=t=out:st=${Math.max(start, start + clip.duration - videoFadeOut)}:d=${videoFadeOut}:alpha=1`);
        } else {
            if (videoFadeIn > 0) dipFades.push({ start, duration: videoFadeIn, direction: "in" });
            if (videoFadeOut > 0) dipFades.push({ start: Math.max(start, start + clip.duration - videoFadeOut), duration: videoFadeOut, direction: "out" });
        }
        const strength = Math.max(0, Math.min(1, (grade?.lookIntensity ?? 100) / 100));
        const lutPath = strength && (grade?.look?.startsWith("custom:") || grade?.look?.startsWith("file:")) ? grade.lutPath : undefined;
        const inputMatrix = `scale=in_color_matrix=${clip.sourceMatrix || "auto"}`;
        if (isImage && grade) {
            filters.push(`${input}${videoFilters.join(",")},format=rgba,split[rgb${index}][src${index}]`, `[src${index}]alphaextract[alpha${index}]`);
            input = `[rgb${index}]`;
            videoFilters.length = 0;
        }
        if (grade) {
            const brightness = Math.max(-1, Math.min(1, (Math.pow(2, grade.exposure || 0) - 1) * 0.6));
            const contrast = Math.max(0.1, 1 + (grade.contrast || 0) / 100);
            const saturation = Math.max(0, 1 + (grade.saturation || 0) / 100);
            if (brightness || contrast !== 1 || saturation !== 1) videoFilters.push(`eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}`);
            const temperature = Math.max(-0.2, Math.min(0.2, (grade.temperature || 0) / 500));
            const tint = Math.max(-0.2, Math.min(0.2, (grade.tint || 0) / 500));
            if (temperature || tint) videoFilters.push(`colorbalance=rs=${temperature}:bs=${-temperature}:gs=${-tint}:gm=${-tint}`);
            const wheelOffset = (point?: { x: number; y: number }) => {
                if (!point) return { r: 0, g: 0, b: 0 };
                const magnitude = Math.min(1, Math.hypot(point.x, point.y));
                if (magnitude <= 0) return { r: 0, g: 0, b: 0 };
                const angle = Math.atan2(point.y, point.x);
                const third = (2 * Math.PI) / 3;
                const scale = magnitude * 0.22;
                return {
                    r: Math.cos(angle) * scale,
                    g: Math.cos(angle - third) * scale,
                    b: Math.cos(angle + third) * scale,
                };
            };
            const shadow = wheelOffset(grade.shadows);
            const midtone = wheelOffset(grade.midtones);
            const highlight = wheelOffset(grade.highlights);
            const shadowLevel = Math.max(-0.2, Math.min(0.2, (grade.shadowsLevel || 0) / 500));
            const midtoneLevel = Math.max(-0.2, Math.min(0.2, (grade.midtonesLevel || 0) / 500));
            const highlightLevel = Math.max(-0.2, Math.min(0.2, (grade.highlightsLevel || 0) / 500));
            if (shadow.r || shadow.g || shadow.b || midtone.r || midtone.g || midtone.b || highlight.r || highlight.g || highlight.b || shadowLevel || midtoneLevel || highlightLevel) {
                videoFilters.push(
                    `colorbalance=rs=${shadow.r + shadowLevel}:gs=${shadow.g + shadowLevel}:bs=${shadow.b + shadowLevel}:rm=${midtone.r + midtoneLevel}:gm=${midtone.g + midtoneLevel}:bm=${midtone.b + midtoneLevel}:rh=${highlight.r + highlightLevel}:gh=${highlight.g + highlightLevel}:bh=${highlight.b + highlightLevel}`,
                );
            }
            if (grade.look === "warm-film" && strength) videoFilters.push(`eq=saturation=${1 - 0.08 * strength}:brightness=${0.015 * strength},colorbalance=rs=${0.08 * strength}:bs=${-0.04 * strength}`);
            if (grade.look === "teal-orange" && strength) videoFilters.push(`eq=saturation=${1 + 0.1 * strength}:contrast=${1 + 0.04 * strength},colorbalance=rs=${0.06 * strength}:bs=${0.04 * strength}`);
            if (grade.look === "cool-night" && strength) videoFilters.push(`eq=saturation=${1 - 0.12 * strength}:brightness=${-0.08 * strength},colorbalance=rs=${-0.04 * strength}:bs=${0.1 * strength}`);
            if (grade.look === "mono" && strength) videoFilters.push(`eq=saturation=${1 - strength}:contrast=${1 + 0.1 * strength}`);
        }
        if (lutPath) {
            const lut3d = `lut3d=file='${escapeFfmpegFilterPath(lutPath)}':interp=tetrahedral`;
            videoFilters.push(inputMatrix, "format=gbrp");
            if (strength < 1) {
                filters.push(
                    `${input}${videoFilters.join(",")},split[lut${index}in][lut${index}original]`,
                    `[lut${index}in]${lut3d}[lut${index}output]`,
                    `[lut${index}original][lut${index}output]blend=all_expr='A*(1-${strength})+B*${strength}':shortest=1[lut${index}mix]`,
                );
                input = `[lut${index}mix]`;
                videoFilters.length = 0;
            } else {
                videoFilters.push(lut3d);
            }
        }
        if (grade?.fade) {
            const lift = Math.max(0, Math.min(0.2, grade.fade / 500));
            videoFilters.push(`colorbalance=rs=${lift}:gs=${lift}:bs=${lift}:rm=${lift}:gm=${lift}:bm=${lift}:rh=${lift}:gh=${lift}:bh=${lift}`);
        }
        if (isImage && grade) {
            filters.push(`${input}${[...videoFilters, "format=rgb24"].join(",")}[graded${index}]`, `[graded${index}][alpha${index}]alphamerge[rgba${index}]`);
            input = `[rgba${index}]`;
            videoFilters.length = 0;
        }
        if (isImage || alphaFilters.length) {
            if (!lutPath) videoFilters.push(inputMatrix);
            videoFilters.push("format=rgba", ...alphaFilters, `scale=out_color_matrix=${outputMatrix}`, "format=yuva420p");
        } else if (lutPath) {
            videoFilters.push(`scale=out_color_matrix=${outputMatrix}`, "format=yuv444p");
        }
        filters.push(`${input}${videoFilters.join(",")}[v${index}]`);
        const offset = (value = 0) => fit === "cover" || fit === "contain" ? 0 : Math.max(-2, Math.min(2, value));
        const overlayX = `(main_w-overlay_w)/2+${width}*${offset(transform.x)}`;
        const overlayY = `(main_h-overlay_h)/2+${height}*${offset(transform.y)}`;
        filters.push(`[${previous}][v${index}]overlay=x='${overlayX}':y='${overlayY}':eof_action=pass:enable='gte(n,${Math.round(start * fps)})*lt(n,${Math.round(end * fps)})'[o${index}]`);
        previous = `o${index}`;
    });
    finishPicture();
    addText(clips.length);
    if (audioLabels.length) {
        // CGTW's FFmpeg lacks amix normalize=0. Padding keeps its divisor constant
        // when a clip ends, so multiplying by the input count restores the sum.
        const count = audioLabels.length;
        const mix = count > 1 ? `amix=inputs=${count}:duration=longest,volume=${count},` : "";
        filters.push(`${audioLabels.join("")}${mix}atrim=0:${duration}[mix]`);
    }
    return [
        "-hide_banner",
        "-y",
        ...inputs,
        "-filter_complex",
        filters.join(";"),
        "-map",
        `[${previous}]`,
        ...(audioLabels.length ? ["-map", "[mix]"] : ["-an"]),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        ...(outputMatrix === "bt709" ? ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"] : []),
        ...(audioLabels.length ? ["-c:a", "aac", "-b:a", "192k"] : []),
        "-r",
        String(fps),
        "-t",
        String(duration),
        "-movflags",
        "+faststart",
        output,
    ];
}

export function reserveVideoOutput(directory: string, title: string, format: "mp4" | "mov") {
    let stem = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim().replace(/\.(mp4|mov)$/i, "").slice(0, 180).replace(/[. ]+$/, "") || "export";
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem)) stem = "_" + stem;
    for (let i = 0; ; i++) {
        const file = path.join(directory, `${stem}${i ? ` (${i})` : ""}.${format}`);
        try {
            fs.closeSync(fs.openSync(file, "wx"));
            return file;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
    }
}

export function createMediaCacheRouter() {
    const router = Router();
    const exportFolders = new Map<string, string>();

    router.post("/probe", async (req: Request, res: Response) => {
        const body = req.body as { source?: string; url?: string };
        const source = typeof body.source === "string" ? body.source.trim() : "";
        const url = typeof body.url === "string" ? body.url.trim() : "";
        const localSource = source && fs.existsSync(source) && fs.statSync(source).isFile() ? source : "";
        if (!localSource && url && !/^https?:\/\//i.test(url)) {
            return void res.status(422).json({ ok: false, error: "媒体地址必须是 HTTP/HTTPS URL" });
        }
        if (!localSource && !url) return void res.status(422).json({ ok: false, error: "媒体文件不存在且没有可用 URL" });
        try {
            const result = await probeMediaHasAudio(localSource || undefined, url || undefined);
            res.json({ ok: true, ...result });
        } catch (error) {
            res.status(422).json({ ok: false, error: error instanceof Error ? error.message : "媒体探测失败" });
        }
    });

    router.post("/waveform", async (req: Request, res: Response) => {
        const body = req.body as { source?: string; url?: string; key?: string };
        const source = typeof body.source === "string" ? body.source.trim() : "";
        const url = typeof body.url === "string" ? body.url.trim() : "";
        const localSource = source && fs.existsSync(source) && fs.statSync(source).isFile() ? source : "";
        if (!localSource && url && !/^https?:\/\//i.test(url)) {
            return void res.status(422).json({ ok: false, error: "媒体地址必须是 HTTP/HTTPS URL" });
        }
        if (!localSource && !url) return void res.status(422).json({ ok: false, error: "媒体文件不存在且没有可用 URL" });
        try {
            const waveform = await probeMediaWaveform(localSource || undefined, url || undefined, String(body.key || localSource || url));
            res.json({ ok: true, waveform });
        } catch (error) {
            res.status(422).json({ ok: false, error: error instanceof Error ? error.message : "波形生成失败" });
        }
    });

    router.post("/convert-mov", async (req: Request, res: Response) => {
        cleanupCache();
        const id = randomUUID();
        const key = `${id}.mov`;
        const proxyKey = `${id}.mp4`;
        const cacheDir = getMediaCacheDirectory();
        ensureCacheDir();
        const input = path.join(cacheDir, `${id}.upload`);
        const output = path.join(cacheDir, key);
        const proxyOutput = path.join(cacheDir, proxyKey);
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

    router.get("/cache/config", (_req: Request, res: Response) => {
        res.json({ ok: true, directory: getCacheDirectory() });
    });

    router.post("/cache/config", (req: Request, res: Response) => {
        const directory = String(req.body?.directory || "");
        try {
            const resolved = resolveCacheDirectory(directory);
            fs.mkdirSync(path.join(resolved, "media-cache"), { recursive: true });
            fs.mkdirSync(path.join(resolved, "cgtw-cache"), { recursive: true });
            const config = loadConfig();
            config.cacheDirectory = directory.trim() ? resolved : undefined;
            saveConfig(config);
            res.json({ ok: true, directory: getCacheDirectory(config) });
        } catch (error) {
            res.status(422).json({ ok: false, error: error instanceof Error ? error.message : "缓存目录设置失败" });
        }
    });

    router.post("/cache/clear", (_req: Request, res: Response) => {
        let files = 0;
        let bytes = 0;
        let failed = 0;
        for (const directory of [getMediaCacheDirectory(), getCgtwCacheDirectory()]) {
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

    router.get("/lut/list", (_req: Request, res: Response) => {
        try {
            const directory = path.join(CONFIG_DIR, "luts");
            if (!fs.existsSync(directory)) return void res.json({ ok: true, directory, items: [] });
            const items = fs.readdirSync(directory)
                .filter((name) => name.endsWith(".cube"))
                .map((name) => {
                    const file = path.join(directory, name);
                    const content = fs.readFileSync(file, "utf8");
                    const displayFile = path.join(directory, `${name.slice(0, -5)}.name`);
                    const displayName = fs.existsSync(displayFile) ? fs.readFileSync(displayFile, "utf8").trim() : name;
                    return { id: name.slice(0, -5), name: displayName || name, content };
                })
                .sort((a, b) => a.name.localeCompare(b.name));
            res.json({ ok: true, directory, items });
        } catch (error) {
            res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "读取 LUT 预设失败" });
        }
    });

    router.post("/lut/save", (req: Request, res: Response) => {
        try {
            const requestedName = path.basename(String(req.body?.name || "custom.cube"));
            const name = requestedName.toLowerCase().endsWith(".cube") ? requestedName : `${requestedName}.cube`;
            const content = String(req.body?.content || "");
            if (content.length > 8 * 1024 * 1024) return void res.status(413).json({ ok: false, error: "LUT 文件不能超过 8 MB" });
            if (!/LUT_3D_SIZE\s+\d+/i.test(content)) return void res.status(422).json({ ok: false, error: "不是有效的 3D .cube LUT" });
            const directory = path.join(CONFIG_DIR, "luts");
            fs.mkdirSync(directory, { recursive: true });
            const id = randomUUID();
            const storedName = `${id}.cube`;
            fs.writeFileSync(path.join(directory, storedName), content, "utf8");
            const displayFile = path.join(directory, `${id}.name`);
            fs.writeFileSync(displayFile, name, "utf8");
            res.json({ ok: true, directory, item: { id, name, content } });
        } catch (error) {
            res.status(500).json({ ok: false, error: error instanceof Error ? error.message : "保存 LUT 预设失败" });
        }
    });

    router.post(["/project/select-directory", "/export/select-directory"], async (req: Request, res: Response) => {
        const video = req.path === "/export/select-directory";
        const script = [
            "Add-Type -AssemblyName System.Windows.Forms",
            "$owner = New-Object System.Windows.Forms.Form",
            "$owner.TopMost = $true",
            "$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual",
            "$owner.Location = New-Object System.Drawing.Point(-32000, -32000)",
            "$owner.ShowInTaskbar = $false",
            "$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow",
            "$owner.Width = 1",
            "$owner.Height = 1",
            "$owner.Opacity = 0",
            "$owner.Show()",
            "$owner.Activate()",
            "$owner.TopMost = $false",
            "$owner.TopMost = $true",
            "[System.Windows.Forms.Application]::DoEvents()",
            "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
            video ? "$dialog.Description = '选择视频输出目录'" : "$dialog.Description = '选择剪辑台工程保存目录'",
            "$dialog.ShowNewFolderButton = $true",
            "if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath))) }",
            "$owner.Close()",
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
                const encoded = output.trim();
                if (!encoded) {
                    res.json({ ok: false, cancelled: true });
                    resolve();
                    return;
                }
                let selected = "";
                try {
                    if (!/^[A-Za-z0-9+/]+=*$/.test(encoded)) throw new Error();
                    selected = Buffer.from(encoded, "base64").toString("utf8");
                } catch {
                    reject(new Error("保存目录结果编码无效"));
                    return;
                }
                if (video) {
                    const folderId = randomUUID();
                    exportFolders.set(folderId, selected);
                    setTimeout(() => exportFolders.delete(folderId), 15 * 60_000).unref();
                    res.json({ ok: true, folderId, captionLayers: true });
                } else {
                    res.json({ ok: true, path: selected });
                }
                resolve();
            });
        }).catch((error) => res.status(422).json({ ok: false, error: error instanceof Error ? error.message : "选择目录失败" }));
    });

    router.post("/project/select-save-file", async (req: Request, res: Response) => {
        const body = req.body as { name?: string };
        const suggested = path.basename(String(body.name || "project.icproj")).replace(/[\\/:*?"<>|]/g, "_").replace(/'/g, "''");
        const script = [
            "Add-Type -AssemblyName System.Windows.Forms",
            "$owner = New-Object System.Windows.Forms.Form",
            "$owner.TopMost = $true",
            "$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual",
            "$owner.Location = New-Object System.Drawing.Point(-32000, -32000)",
            "$owner.ShowInTaskbar = $false",
            "$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow",
            "$owner.Width = 1",
            "$owner.Height = 1",
            "$owner.Opacity = 0",
            "$owner.Show()",
            "$owner.Activate()",
            "$owner.TopMost = $false",
            "$owner.TopMost = $true",
            "[System.Windows.Forms.Application]::DoEvents()",
            "$dialog = New-Object System.Windows.Forms.SaveFileDialog",
            `$dialog.FileName = '${suggested}'`,
            `$dialog.InitialDirectory = [Environment]::GetFolderPath('MyDocuments')`,
            "$dialog.Filter = 'Infinite Canvas Project (*.icproj)|*.icproj'",
            "$dialog.DefaultExt = 'icproj'",
            "$dialog.AddExtension = $true",
            "if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.FileName))) }",
            "$owner.Close()",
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
            child.once("error", () => reject(new Error("无法打开系统保存框")));
            child.once("close", (code) => {
                if (code !== 0 && !output.trim()) {
                    reject(new Error(error.trim() || "选择保存文件失败"));
                    return;
                }
                const encoded = output.trim();
                if (!encoded) res.json({ ok: false, cancelled: true });
                else {
                    if (!/^[A-Za-z0-9+/]+=*$/.test(encoded)) {
                        reject(new Error("保存文件结果编码无效"));
                        return;
                    }
                    const selected = Buffer.from(encoded, "base64").toString("utf8");
                    res.json({ ok: true, path: selected, name: path.basename(selected) });
                }
                resolve();
            });
        }).catch((error) => res.status(422).json({ ok: false, error: error instanceof Error ? error.message : "选择保存文件失败" }));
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
        const body = req.body as {
            folderId?: string;
            clips?: ExportClip[];
            width?: number;
            height?: number;
            fps?: number;
            duration?: number;
            format?: string;
            name?: string;
            captionLayers?: CaptionLayer[];
        };
        const folderId = body.folderId || "";
        const directory = exportFolders.get(folderId);
        if (!directory) return void res.status(422).json({ ok: false, error: "请重新选择视频输出目录" });
        exportFolders.delete(folderId);
        cleanupCache();
        const clips = (body.clips || []).filter((clip) => clip.duration > 0 && (clip.source || clip.url));
        if (!clips.length && !body.captionLayers?.length) return void res.status(422).json({ ok: false, error: "没有可导出的片段" });
        const width = Math.max(16, Math.round(Number(body.width) || 1920));
        const height = Math.max(16, Math.round(Number(body.height) || 1080));
        const fps = Math.max(1, Math.min(240, Number(body.fps) || 25));
        const duration = Math.max(0.04, Number(body.duration) || 0);
        const format = body.format === "mov" ? "mov" : "mp4";
        const id = randomUUID();
        const cacheDir = getMediaCacheDirectory();
        let output = "";
        const tempFiles: string[] = [];
        const files: string[] = [];
        try {
            if ([cacheDir, getCgtwCacheDirectory()].some((dir) => path.relative(dir, directory) === "")) throw new Error("请选择缓存目录以外的文件夹");
            output = reserveVideoOutput(directory, String(body.name || "export"), format);
            for (const [index, clip] of clips.entries()) {
                if (clip.source && fs.existsSync(clip.source)) {
                    files.push(clip.source);
                    continue;
                }
                if (!clip.url || !/^https?:\/\//i.test(clip.url)) throw new Error(`片段 ${index + 1} 没有可访问的媒体路径`);
                const temp = path.join(cacheDir, `${id}-${index}.input`);
                await downloadTo(clip.url, temp);
                tempFiles.push(temp);
                files.push(temp);
            }
            const captionExports = (body.captionLayers ?? []).map(({ beforeClip, blocks }, index) => {
                const subtitleFile = path.join(cacheDir, `${id}-${index}.ass`);
                fs.writeFileSync(subtitleFile, captionAss(blocks, width, height, fps), "utf8");
                tempFiles.push(subtitleFile);
                return { path: subtitleFile, beforeClip };
            });
            for (const [index, clip] of clips.entries()) {
                // JPEG 固定为 BT.601。
                if (clip.type !== "audio") clip.sourceMatrix = clip.type === "image" ? "bt601" : await probeColorMatrix(files[index]);
                const grade = clip.colorGrade;
                if (!grade?.lutText || (!grade.look?.startsWith("custom:") && !grade.look?.startsWith("file:"))) continue;
                const lut = path.join(cacheDir, `${id}-${index}.cube`);
                fs.writeFileSync(lut, grade.lutText, "utf8");
                if (!fs.existsSync(lut) || fs.statSync(lut).size === 0) throw new Error(`LUT 临时文件创建失败：${grade.lutName || index + 1}`);
                tempFiles.push(lut);
                grade.lutPath = lut;
            }
            await new Promise<void>((resolve, reject) => {
                const child = spawn(findFfmpeg(), exportArgs(files, clips, width, height, fps, duration, output, captionExports), { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
                let tail = "";
                child.stderr.on("data", (chunk) => {
                    tail = (tail + chunk).slice(-2000);
                });
                child.once("error", () => reject(new Error("未找到 ffmpeg，无法导出视频")));
                child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`视频导出失败：${tail.trim().split("\n").slice(-3).join(" ") || `ffmpeg 退出码 ${code}`}`))));
            });
            const stat = fs.statSync(output);
            res.json({ ok: true, path: output, bytes: stat.size });
        } catch (error) {
            if (output) fs.rmSync(output, { force: true });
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
            root: getMediaCacheDirectory(),
            dotfiles: "deny",
            headers: { "cache-control": "private, max-age=3600", "content-type": key.toLowerCase().endsWith(".mp4") ? "video/mp4" : "video/quicktime" },
        });
    });

    return router;
}
