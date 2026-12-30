import { nanoid } from "nanoid";

import { canvasFileUrl, fetchCanvasFileBlob, uploadCanvasFile, type FileArea, type UploadTracking } from "@/services/api/files";
import { withLocalProxy } from "@/stores/use-config-store";

export type UploadedFile = { url: string; storageKey: string; bytes: number; mimeType: string; width?: number; height?: number; durationMs?: number };

type MediaUploadOptions = {
    area?: FileArea;
    projectId?: string;
    teamProjectId?: string;
    tracking?: UploadTracking;
};

function mediaKind(prefix: string, blob: Blob) {
    if (prefix.includes("video") || blob.type.startsWith("video/")) return "video";
    if (prefix.includes("audio") || blob.type.startsWith("audio/")) return "audio";
    if (blob.type.startsWith("image/")) return "image";
    return "file";
}

export async function uploadMediaFile(input: string | Blob, prefix = "file", options: MediaUploadOptions = {}): Promise<UploadedFile> {
    const blob = typeof input === "string" ? await (await fetch(withLocalProxy(input))).blob() : input;
    const storageKey = `${prefix}:${nanoid()}`;
    const meta = await readMediaMeta(blob, options.tracking?.signal);
    const uploaded = await uploadCanvasFile(blob, {
        tracking: options.tracking,
        area: options.area || "input",
        projectId: options.projectId,
        teamProjectId: options.teamProjectId,
        storageKey,
        kind: mediaKind(prefix, blob),
        width: meta.width,
        height: meta.height,
        durationMs: meta.durationMs,
    });
    return {
        url: canvasFileUrl(storageKey),
        storageKey,
        bytes: uploaded.bytes,
        mimeType: uploaded.mimeType,
        width: uploaded.width ?? meta.width,
        height: uploaded.height ?? meta.height,
        durationMs: uploaded.durationMs ?? meta.durationMs,
    };
}

export async function resolveMediaUrl(storageKey?: string, fallback = "") {
    if (!storageKey) return fallback;
    try {
        return canvasFileUrl(storageKey);
    } catch {
        return fallback;
    }
}

export async function getMediaBlob(storageKey: string) {
    try {
        return await fetchCanvasFileBlob(storageKey);
    } catch {
        return null;
    }
}

export async function setMediaBlob(storageKey: string, blob: Blob, options?: { projectId?: string; teamProjectId?: string }) {
    await uploadCanvasFile(blob, {
        area: "input",
        storageKey,
        kind: mediaKind(storageKey.split(":")[0] || "file", blob),
        projectId: options?.projectId,
        teamProjectId: options?.teamProjectId,
    });
    return canvasFileUrl(storageKey);
}

export async function deleteStoredMedia(keys: Iterable<string>) {
    void keys;
}

export async function cleanupUnusedMedia(_usedData: unknown) {
    // Server-side garbage collection owns physical file deletion.
}

export function collectMediaStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey.includes(":")) keys.add(value.storageKey);
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectMediaStorageKeys(child, keys)) : collectMediaStorageKeys(item, keys)));
    return keys;
}

async function readMediaMeta(blob: Blob, signal?: AbortSignal): Promise<{ width?: number; height?: number; durationMs?: number }> {
    signal?.throwIfAborted();
    if (!/^(video|audio)\//.test(blob.type)) return {};
    const media = document.createElement(blob.type.startsWith("video/") ? "video" : "audio");
    const url = URL.createObjectURL(blob);
    return new Promise<{ width?: number; height?: number; durationMs?: number }>((resolve, reject) => {
        const done = () => {
            signal?.removeEventListener("abort", done);
            media.onloadedmetadata = media.onerror = null;
            URL.revokeObjectURL(url);
            if (signal?.aborted) return reject(signal.reason);
            const size = media instanceof HTMLVideoElement ? { width: media.videoWidth || 1280, height: media.videoHeight || 720 } : {};
            resolve({ ...size, durationMs: Number.isFinite(media.duration) ? Math.round(media.duration * 1000) : undefined });
        };
        signal?.addEventListener("abort", done, { once: true });
        media.preload = "metadata";
        media.onloadedmetadata = media.onerror = done;
        media.src = url;
    });
}
