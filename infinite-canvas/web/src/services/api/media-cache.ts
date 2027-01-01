import i18n from "@/i18n";
import { createPublicFileUrl } from "./files";
import { useAgentStore } from "@/stores/use-agent-store";
import type { WaveformData } from "@/pages/editor/waveform-render";
import type { CaptionBlock, CaptionStyle, ClipColorGrade, ClipTransform } from "@/pages/editor/types";

const params = (values: Record<string, string | number>) => new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])).toString();

function agentConnection() {
    const { url, token } = useAgentStore.getState();
    return { base: `${url.trim().replace(/\/+$/, "")}/media`, token: token.trim() };
}

/** 本机 Agent 的素材是跨域地址，需按 CORS 加载，预览才能读取像素。 */
export function mediaCrossOrigin(url: string) {
    const origin = agentConnection().base.replace(/\/media$/, "");
    return origin && url.startsWith(`${origin}/`) ? "anonymous" : undefined;
}

export async function convertVideoToMov(file: Blob, name: string) {
    const { base, token } = agentConnection();
    let response: Response;
    try {
        response = await fetch(`${base}/convert-mov?${params({ name })}`, {
            method: "POST",
            headers: { "content-type": "application/octet-stream", "x-canvas-agent-token": token },
            body: file,
        });
    } catch {
        throw new Error(i18n.t("canvas.videoAgentOffline"));
    }
    if (response.status === 401 || response.status === 403) throw new Error(`HTTP ${response.status} · ${i18n.t("canvas.videoAgentAuth")}`);
    const data = (await response.json().catch(() => null)) as { ok?: boolean; key?: string; proxyKey?: string; name?: string; bytes?: number; proxyBytes?: number; error?: string } | null;
    if (response.status === 404) throw new Error("当前 Canvas Agent 不支持视频转 MOV，请升级 Canvas Agent Manager");
    if (!response.ok || !data?.ok || !data.key || !data.proxyKey) throw new Error(data?.error || "视频转 MOV 失败");
    return { key: data.key, proxyKey: data.proxyKey, name: data.name || name, bytes: data.bytes || 0, proxyBytes: data.proxyBytes || 0 };
}

export function mediaCacheUrl(key: string) {
    const { base, token } = agentConnection();
    return `${base}/cache/file?${params({ key, token })}`;
}

// The local Agent cannot use the browser's session cookie or resolve relative paths.
async function agentMediaUrl(url?: string, storageKey?: string) {
    const file = url?.match(/^\/api\/files\/([^/?#]+)/);
    const key = storageKey || (file && decodeURIComponent(file[1]));
    if (!key) return url;
    const signed = await createPublicFileUrl(key, true);
    return new URL(signed, window.location.origin).href;
}

export async function probeMediaAudio(input: { source?: string; url?: string; storageKey?: string }) {
    const { base, token } = agentConnection();
    const url = await agentMediaUrl(input.url, input.storageKey);
    let response: Response;
    try {
        response = await fetch(`${base}/probe`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-canvas-agent-token": token },
            body: JSON.stringify({ source: input.source, url }),
        });
    } catch {
        throw new Error("无法连接本机 Canvas Agent，请确认 Canvas Agent Manager 正在运行");
    }
    const data = (await response.json().catch(() => null)) as { ok?: boolean; hasAudio?: boolean; channels?: number; sampleRate?: number; sourceFps?: number; error?: string } | null;
    if (!response.ok || !data?.ok) throw new Error(data?.error || "媒体探测失败");
    return { hasAudio: Boolean(data.hasAudio), channels: Number(data.channels) || 0, sampleRate: Number(data.sampleRate) || 0, sourceFps: Number(data.sourceFps) || 0 };
}

export async function fetchMediaWaveform(input: { source?: string; url?: string; key?: string }) {
    const { base, token } = agentConnection();
    const url = await agentMediaUrl(input.url);
    let response: Response;
    try {
        response = await fetch(`${base}/waveform`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-canvas-agent-token": token },
            body: JSON.stringify({ ...input, url }),
        });
    } catch {
        throw new Error("无法连接本机 Canvas Agent，请确认 Canvas Agent Manager 正在运行");
    }
    const data = (await response.json().catch(() => null)) as { ok?: boolean; waveform?: WaveformData; error?: string } | null;
    if (!response.ok || !data?.ok || !data.waveform) throw new Error(data?.error || "波形生成失败");
    return data.waveform;
}

export type TimelineExportClip = {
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
    colorGrade?: ClipColorGrade;
    transform?: ClipTransform;
};
export type TimelineExportCaptions = { beforeClip: number; blocks: (Pick<CaptionBlock, "start" | "end" | "text"> & { style: CaptionStyle })[] };

export async function exportTimelineVideo(input: { folderId: string; clips: TimelineExportClip[]; captionLayers?: TimelineExportCaptions[]; width: number; height: number; fps: number; duration: number; format: "mp4" | "mov"; name: string }) {
    const { base, token } = agentConnection();
    let response: Response;
    try {
        response = await fetch(`${base}/export`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-canvas-agent-token": token },
            body: JSON.stringify(input),
        });
    } catch {
        throw new Error("无法连接本机 Canvas Agent，请确认 Canvas Agent Manager 正在运行");
    }

    const data = (await response.json().catch(() => null)) as { ok?: boolean; path?: string; error?: string } | null;
    if (!response.ok || !data?.ok || !data.path) throw new Error(data?.error || i18n.t("editor.exportVideo.failed"));
    return data.path;
}

export async function selectAgentDirectory(purpose: "project" | "export", needsLayers = false) {
    const { base, token } = agentConnection();
    let response: Response;
    try {
        response = await fetch(`${base}/${purpose}/select-directory`, { method: "POST", headers: { "x-canvas-agent-token": token } });
    } catch {
        throw new Error(i18n.t("canvas.videoAgentOffline"));
    }
    const data = (await response.json().catch(() => null)) as { ok?: boolean; path?: string; folderId?: string; captionLayers?: boolean; cancelled?: boolean; error?: string } | null;
    if (response.status === 404) throw new Error(i18n.t("editor.exportVideo.updateAgent"));
    if (data?.cancelled) return null;
    const selected = purpose === "export" ? data?.folderId : data?.path;
    if (!response.ok || !data?.ok || !selected) throw new Error(data?.error || i18n.t("editor.exportVideo.folderFailed"));
    if (needsLayers && !data.captionLayers) throw new Error(i18n.t("editor.captions.update"));
    return selected;
}

export async function writeAgentProjectFile(directory: string, name: string, content: string) {
    const { base, token } = agentConnection();
    let response: Response;
    try {
        response = await fetch(`${base}/project/write`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-canvas-agent-token": token },
            body: JSON.stringify({ directory, name, content }),
        });
    } catch {
        throw new Error("无法连接本机 Canvas Agent，请确认 Canvas Agent Manager 正在运行");
    }
    const data = (await response.json().catch(() => null)) as { ok?: boolean; path?: string; name?: string; error?: string } | null;
    if (response.status === 404) throw new Error("当前 Canvas Agent 不支持工程写入，请升级 Canvas Agent Manager");
    if (!response.ok || !data?.ok) throw new Error(data?.error || "写入工程文件失败");
    return { path: data.path || "", name: data.name || name };
}

export async function selectAgentProjectSaveFile(name: string) {
    const { base, token } = agentConnection();
    let response: Response;
    try {
        response = await fetch(`${base}/project/select-save-file`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-canvas-agent-token": token },
            body: JSON.stringify({ name }),
        });
    } catch {
        throw new Error("无法连接本机 Canvas Agent，请确认 Canvas Agent Manager 正在运行");
    }
    const data = (await response.json().catch(() => null)) as { ok?: boolean; path?: string; name?: string; cancelled?: boolean; error?: string } | null;
    if (response.status === 404) throw new Error("当前 Canvas Agent 不支持系统另存为对话框，请升级 Canvas Agent Manager");
    if (!response.ok || !data?.ok) {
        if (data?.cancelled) return null;
        throw new Error(data?.error || "选择保存文件失败");
    }
    return { path: data.path || "", name: data.name || name };
}

export async function clearAgentMediaCache() {
    const { base, token } = agentConnection();
    let response: Response;
    try {
        response = await fetch(`${base}/cache/clear`, { method: "POST", headers: { "x-canvas-agent-token": token } });
    } catch {
        throw new Error("无法连接本机 Canvas Agent，请确认 Canvas Agent Manager 正在运行");
    }
    const data = (await response.json().catch(() => null)) as { ok?: boolean; files?: number; bytes?: number; failed?: number; error?: string } | null;
    if (response.status === 404) throw new Error("当前 Canvas Agent 不支持缓存清理，请升级 Canvas Agent Manager");
    if (!response.ok || !data?.ok) throw new Error(data?.error || "清理缓存失败");
    return { files: data.files || 0, bytes: data.bytes || 0, failed: data.failed || 0 };
}

export async function getAgentMediaCacheConfig() {
    const { base, token } = agentConnection();
    const response = await fetch(`${base}/cache/config`, { headers: { "x-canvas-agent-token": token } });
    const data = (await response.json().catch(() => null)) as { ok?: boolean; directory?: string; error?: string } | null;
    if (!response.ok || !data?.ok) throw new Error(data?.error || "读取缓存目录失败");
    return data.directory || "";
}

export async function setAgentMediaCacheDirectory(directory: string) {
    const { base, token } = agentConnection();
    const response = await fetch(`${base}/cache/config`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-canvas-agent-token": token },
        body: JSON.stringify({ directory }),
    });
    const data = (await response.json().catch(() => null)) as { ok?: boolean; directory?: string; error?: string } | null;
    if (!response.ok || !data?.ok) throw new Error(data?.error || "设置缓存目录失败");
    return data.directory || "";
}

export type SavedLutPreset = { id: string; name: string; content: string };

export async function listAgentLuts() {
    const { base, token } = agentConnection();
    const response = await fetch(`${base}/lut/list`, { headers: { "x-canvas-agent-token": token } });
    const data = (await response.json().catch(() => null)) as { ok?: boolean; directory?: string; items?: SavedLutPreset[]; error?: string } | null;
    if (!response.ok || !data?.ok) throw new Error(data?.error || "读取 LUT 预设失败");
    return { directory: data.directory || "", items: Array.isArray(data.items) ? data.items : [] };
}

export async function saveAgentLut(name: string, content: string) {
    const { base, token } = agentConnection();
    const response = await fetch(`${base}/lut/save`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-canvas-agent-token": token },
        body: JSON.stringify({ name, content }),
        signal: AbortSignal.timeout(20_000),
    });
    const data = (await response.json().catch(() => null)) as { ok?: boolean; directory?: string; item?: SavedLutPreset; error?: string } | null;
    if (!response.ok || !data?.ok || !data.item) throw new Error(data?.error || "保存 LUT 预设失败");
    return { directory: data.directory || "", item: data.item };
}
