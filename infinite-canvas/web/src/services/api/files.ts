import i18n from "@/i18n";

export type FileArea = "input" | "output";

export type StoredServerFile = {
    storageKey: string;
    url: string;
    bytes: number;
    mimeType: string;
    width?: number;
    height?: number;
    durationMs?: number;
};

function currentCanvasProjectId() {
    const match = window.location.pathname.match(/^\/(?:canvas|cgtw)\/([A-Za-z0-9_-]+)/);
    return match?.[1] || "";
}

function currentCanvasTeamProjectId() {
    return new URLSearchParams(window.location.search).get("teamProjectId") || "";
}

function fileNameFor(blob: Blob, storageKey: string, mimeType: string) {
    if (blob instanceof File && blob.name) return blob.name;
    const extension = mimeType.split("/")[1]?.split("+")[0] || "bin";
    return `${storageKey.replace(/[^A-Za-z0-9_-]/g, "-")}.${extension}`;
}

export type UploadTracking = { onProgress: (percent: number) => void; signal?: AbortSignal };

function uploadWithProgress(form: FormData, { onProgress, signal }: UploadTracking) {
    return new Promise<StoredServerFile>((resolve, reject) => {
        signal?.throwIfAborted();
        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/api/files");
        xhr.responseType = "json";
        const abort = () => xhr.abort();
        signal?.addEventListener("abort", abort, { once: true });
        xhr.onloadend = () => signal?.removeEventListener("abort", abort);
        xhr.upload.onprogress = ({ loaded, total, lengthComputable }) => {
            if (lengthComputable && total) onProgress(Math.floor((loaded / total) * 100));
        };
        xhr.upload.onload = () => onProgress(100);
        xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
        xhr.onerror = () => reject(new Error(i18n.t("common.uploadNetworkError")));
        xhr.onload = () => {
            const { status, response } = xhr;
            if (status >= 200 && status < 300) {
                if (!response?.storageKey || (form.has("storageKey") && response.storageKey !== form.get("storageKey")) || !response.bytes) return reject(new Error(i18n.t("common.uploadInvalidResponse")));
                return resolve(response);
            }
            const reason = typeof response?.error === "string" ? response.error : "";
            const hint = status === 413 ? i18n.t("common.uploadTooLarge") : status === 401 ? i18n.t("common.uploadLogin") : status === 403 ? i18n.t("common.uploadDenied") : [408, 502, 503, 504].includes(status) ? i18n.t("common.uploadGateway") : "";
            reject(new Error([i18n.t("common.fileUploadFailed", { status }), reason || hint].filter(Boolean).join(" · ")));
        };
        onProgress(0);
        xhr.send(form);
    });
}

export async function uploadCanvasFile(input: Blob, options: { area?: FileArea; kind?: string; storageKey?: string; projectId?: string; teamProjectId?: string; width?: number; height?: number; durationMs?: number; tracking?: UploadTracking } = {}) {
    const form = new FormData();
    const mimeType = input.type || "application/octet-stream";
    const storageKey = options.storageKey || `${options.kind || "file"}:crypto-random-placeholder`;
    form.set("file", input, fileNameFor(input, storageKey, mimeType));
    form.set("area", options.area || "input");
    form.set("projectId", options.projectId ?? currentCanvasProjectId());
    form.set("teamProjectId", options.teamProjectId ?? currentCanvasTeamProjectId());
    if (options.kind) form.set("kind", options.kind);
    if (options.storageKey) form.set("storageKey", options.storageKey);
    if (options.width) form.set("width", String(options.width));
    if (options.height) form.set("height", String(options.height));
    if (options.durationMs) form.set("durationMs", String(options.durationMs));

    if (options.tracking) return uploadWithProgress(form, options.tracking);
    const response = await fetch("/api/files", {
        method: "POST",
        credentials: "same-origin",
        body: form,
    });
    const data = (await response.json().catch(() => null)) as (StoredServerFile & { error?: string }) | null;
    if (!response.ok) throw new Error(data?.error || i18n.t("common.fileUploadFailed", { status: response.status }));
    return data as StoredServerFile;
}

export async function createPublicFileUrl(storageKey: string, relative = false) {
    const response = await fetch(`/api/files/public-url?storageKey=${encodeURIComponent(storageKey)}${relative ? "&relative=1" : ""}`, { credentials: "same-origin", cache: "no-store" });
    const data = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
    if (!response.ok || !data?.url) throw new Error(data?.error || i18n.t("common.publicFileUrlFailed", { status: response.status }));
    return data.url;
}

export function canvasFileUrl(storageKey: string) {
    return `/api/files/${encodeURIComponent(storageKey)}`;
}

export async function fetchCanvasFileBlob(storageKey: string) {
    const response = await fetch(canvasFileUrl(storageKey), {
        credentials: "same-origin",
        cache: "no-store",
    });
    if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || i18n.t("common.fileReadFailed", { status: response.status }));
    }
    return response.blob();
}
