import { probeMediaAudio } from "@/services/api/media-cache";
import { fetchEditorCgtwTasks, type CgtwFileList, type CgtwTask } from "@/services/api/cgtw";

import type { ReviewItem } from "./types";

export const EDITOR_FPS = 25;

export function formatTimecode(seconds: number, fps = EDITOR_FPS) {
    const nominal = Math.max(1, Math.round(fps));
    return formatFrameTimecode(Math.round(Math.max(0, seconds) * fps), nominal);
}

export function formatFrameTimecode(frames: number, fps = EDITOR_FPS) {
    const nominal = Math.max(1, Math.round(fps));
    const safe = Math.max(0, Math.round(frames));
    const seconds = Math.floor(safe / fps);
    const hh = Math.floor(seconds / 3600);
    const mm = Math.floor((seconds % 3600) / 60);
    const ss = seconds % 60;
    const frame = safe - Math.round((seconds * fps));
    return [hh, mm, ss, Math.max(0, Math.min(nominal - 1, frame))].map((value) => String(value).padStart(2, "0")).join(":");
}

export function formatBytes(bytes = 0) {
    if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// The timeline and inspector can request the same file concurrently. Keep successful
// probes for the lifetime of this item, and allow failures to be retried.
const videoMetadata = new WeakMap<ReviewItem, ReturnType<typeof probeMediaAudio>>();

export function probeVideoMetadata(item: ReviewItem) {
    const cached = videoMetadata.get(item);
    if (cached) return cached;
    const request = probeMediaAudio({ source: item.sourcePath, url: item.url, storageKey: item.storageKey || item.proxyStorageKey }).then(
        (metadata) => {
            if (!metadata.sourceFps) videoMetadata.delete(item);
            return metadata;
        },
        (error) => {
            videoMetadata.delete(item);
            throw error;
        },
    );
    videoMetadata.set(item, request);
    return request;
}

export function readMediaDuration(url: string, kind: "video" | "audio"): Promise<number> {
    return new Promise((resolve) => {
        const media = document.createElement(kind);
        media.preload = "metadata";
        media.onloadedmetadata = () => resolve(Number.isFinite(media.duration) ? media.duration : 5);
        media.onerror = () => resolve(5);
        media.src = url;
    });
}

export async function mapLimit<T, R>(values: T[], limit: number, task: (value: T) => Promise<R>) {
    const results = new Array<R>(values.length);
    let index = 0;
    const workers = Array.from({ length: Math.min(Math.max(1, limit), values.length) }, async () => {
        while (index < values.length) {
            const current = index;
            index += 1;
            results[current] = await task(values[current]);
        }
    });
    await Promise.all(workers);
    return results;
}

export async function fetchEpisodeTasks(db: string, eps: string, filters: { mine?: boolean; pipeline?: string; status?: string; q?: string } = {}) {
    const tasks: CgtwTask[] = [];
    let offset = 0;
    for (let page = 0; page < 200; page += 1) {
        const result = await fetchEditorCgtwTasks(db, { mine: filters.mine ?? false, eps, pipeline: filters.pipeline ?? "", status: filters.status ?? "", q: filters.q ?? "" }, offset);
        tasks.push(...result.items);
        if (!result.items.length || tasks.length >= result.total) break;
        offset += result.items.length;
    }
    return tasks;
}

export function withCgtwFilePaths(list: CgtwFileList) {
    const separator = list.dir.includes("\\") ? "\\" : "/";
    const base = list.dir.replace(/[\\/]+$/, "");
    return list.entries.map((entry) => ({ ...entry, path: `${base}${separator}${entry.name}` }));
}

export function groupByShot(tasks: CgtwTask[]) {
    const groups = new Map<string, CgtwTask[]>();
    for (const task of tasks) {
        const shot = task.shot || task.id;
        groups.set(shot, [...(groups.get(shot) ?? []), task]);
    }
    return [...groups.entries()]
        .map(([shot, items]) => ({ shot, tasks: items }))
        .sort((a, b) => a.shot.localeCompare(b.shot, undefined, { numeric: true }));
}

export function mergeReviewItems(previous: ReviewItem[], next: ReviewItem[]) {
    const seen = new Set(previous.map((item) => item.id));
    return [...previous, ...next.filter((item) => !seen.has(item.id))];
}
