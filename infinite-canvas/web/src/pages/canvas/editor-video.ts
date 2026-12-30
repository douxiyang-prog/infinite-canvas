import i18n from "@/i18n";
import { canvasFileUrl } from "@/services/api/files";
import { convertVideoToMov, mediaCacheUrl } from "@/services/api/media-cache";
import { uploadMediaFile } from "@/services/file-storage";
import { useAgentStore } from "@/stores/use-agent-store";
import type { EditorInboxMedia } from "@/stores/use-editor-session-store";

async function readVideo(url: string) {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    if (!blob.size || /^(text\/|application\/json|image\/)/i.test(blob.type)) throw new Error(i18n.t("canvas.invalidVideo"));
    return blob;
}

const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function prepareEditorVideo(
    original: EditorInboxMedia,
    progress: (text: string) => void,
    confirmOriginal: (error: string) => Promise<boolean>,
    warn: (text: string) => void,
): Promise<EditorInboxMedia | undefined> {
    const source = original.storageKey ? canvasFileUrl(original.storageKey) : original.url;
    if (!source) throw new Error(i18n.t("canvas.invalidVideo"));
    progress(i18n.t("canvas.readVideo"));
    const blob = await readVideo(source).catch((error) => {
        throw new Error(`${i18n.t("canvas.readVideoFailed")} · ${reason(error)}`);
    });
    const name = original.title.replace(/\.(mp4|mov|m4v|webm|mkv|avi)$/i, "").replace(/[\\/:*?"<>|]/g, "_");
    const offerOriginal = async (error: unknown) => {
        // Only offer a persistent Canvas source, never a transient blob URL.
        if (!original.storageKey || !blob.type.startsWith("video/")) throw error;
        if (!(await confirmOriginal(reason(error)))) return;
        return { ...original, url: source, mimeType: blob.type, bytes: blob.size };
    };
    progress(i18n.t("canvas.convertingToMov"));
    let converted;
    try {
        if (!useAgentStore.getState().token.trim()) throw new Error(i18n.t("canvas.videoAgentAuth"));
        converted = await convertVideoToMov(blob, `${name}.mp4`);
    } catch (error) {
        return offerOriginal(error);
    }

    const failures: string[] = [];
    let readableProxy = false;
    async function backup(key: string, format: "mov" | "mp4") {
        const label = i18n.t("canvas.videoBackup", { format: format.toUpperCase() });
        progress(label);
        try {
            const cached = await readVideo(mediaCacheUrl(key));
            if (format === "mp4") readableProxy = true;
            const file = new File([cached], `${name}.${format}`, { type: format === "mov" ? "video/quicktime" : "video/mp4" });
            return await uploadMediaFile(file, "video", { tracking: { onProgress: (percent) => progress(`${label} ${percent}%`) } });
        } catch (error) {
            failures.push(`${format.toUpperCase()} · ${reason(error)}`);
        }
    }
    const master = await backup(converted.key, "mov");
    const proxy = await backup(converted.proxyKey, "mp4");
    if (!readableProxy) return offerOriginal(new Error([i18n.t("canvas.readVideoFailed"), ...failures].join(" · ")));
    if (failures.length) warn([i18n.t("canvas.convertBackupFailed"), ...failures].join(" · "));
    return {
        ...original,
        name: `${name}.mov`,
        url: proxy?.url || mediaCacheUrl(converted.proxyKey),
        storageKey: master?.storageKey,
        proxyStorageKey: proxy?.storageKey,
        mimeType: "video/mp4",
        bytes: master?.bytes || converted.bytes,
    };
}
