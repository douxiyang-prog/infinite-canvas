import { useEffect, useMemo, useState } from "react";
import { Alert, App, Button, InputNumber, Modal, Segmented, Select, Spin } from "antd";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

import { createPublicFileUrl } from "@/services/api/files";
import { exportTimelineVideo, mediaCacheUrl, type TimelineExportClip } from "@/services/api/media-cache";

import { exportColorGrade } from "./color-grade";
import { saveBlobFile } from "./project-file";
import { isAudioTrackId, type CaptionBlock, type CaptionStyle, type ReviewItem, type TimelineClip } from "./types";

const TRACK_ORDER: Record<string, number> = { V1: 0, V2: 1, V3: 2 };

export function ExportVideoDialog({
    open,
    onClose,
    clips,
    items,
    hiddenTracks,
    mutedTracks,
    soloTracks,
    title,
    fps,
    inPoint,
    outPoint,
    captions,
    captionStyle,
    initialResolution,
}: {
    open: boolean;
    onClose: () => void;
    clips: TimelineClip[];
    items: ReviewItem[];
    hiddenTracks: string[];
    mutedTracks: string[];
    soloTracks: string[];
    title: string;
    fps: number;
    inPoint?: number | null;
    outPoint?: number | null;
    captions?: CaptionBlock[];
    captionStyle?: CaptionStyle;
    initialResolution?: "3840x2160" | "2160x3840" | "1920x1080" | "1280x720" | "1080x1080";
}) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const [scope, setScope] = useState<"all" | "range">("all");
    const [format, setFormat] = useState<"mp4" | "mov">("mp4");
    const [resolution, setResolution] = useState("1920x1080");
    const [start, setStart] = useState(0);
    const [end, setEnd] = useState(0);
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState("");
    const [error, setError] = useState("");

    const totalFrames = useMemo(() => Math.max(1, ...clips.map((clip) => clip.start + clip.duration)), [clips]);
    const totalSeconds = totalFrames / fps;

    useEffect(() => {
        if (!open) return;
        const hasRange = (inPoint !== null && inPoint !== undefined) || (outPoint !== null && outPoint !== undefined);
        setScope(hasRange ? "range" : "all");
        setFormat("mp4");
        setResolution(initialResolution || "1920x1080");
        setStart(inPoint !== null && inPoint !== undefined ? inPoint / fps : 0);
        setEnd(outPoint !== null && outPoint !== undefined ? outPoint / fps : Math.max(0.04, totalSeconds));
        setError("");
        setProgress("");
    }, [open, totalSeconds, inPoint, outPoint, initialResolution]);

    const exportVideo = async () => {
        if (busy) return;
        const rangeStart = scope === "range" ? Math.max(0, start) : 0;
        const rangeEnd = scope === "range" ? Math.min(totalSeconds, end) : totalSeconds;
        if (rangeEnd <= rangeStart) {
            setError(t("editor.exportVideo.invalidRange"));
            return;
        }
        setBusy(true);
        setError("");
        setProgress(t("editor.exportVideo.preparing"));
        try {
            const itemById = new Map(items.map((item) => [item.id, item]));
            const selected = clips
                .filter((clip) => {
                    if (hiddenTracks.includes(clip.track)) return false;
                    if (!isAudioTrackId(clip.track)) return true;
                    return (soloTracks.length === 0 || soloTracks.includes(clip.track)) && !mutedTracks.includes(clip.track);
                })
                .sort((a, b) => (TRACK_ORDER[a.track] ?? 10) - (TRACK_ORDER[b.track] ?? 10) || a.start - b.start);
            const publicUrls = new Map<string, string>();
            const exportClips: TimelineExportClip[] = [];
            for (const clip of selected) {
                const clipStart = clip.start / fps;
                const clipEnd = (clip.start + clip.duration) / fps;
                const overlapStart = Math.max(clipStart, rangeStart);
                const overlapEnd = Math.min(clipEnd, rangeEnd);
                if (overlapEnd <= overlapStart) continue;
                const item = itemById.get(clip.itemId);
                if (!item || item.kind !== "file") continue;
                let source: string | undefined;
                let url: string | undefined;
                if (item.sourcePath) {
                    source = item.sourcePath;
                } else {
                    const storageKey = item.proxyStorageKey || item.storageKey;
                    if (storageKey) {
                        let signed = publicUrls.get(storageKey);
                        if (!signed) {
                            signed = await createPublicFileUrl(storageKey);
                            publicUrls.set(storageKey, signed);
                        }
                        url = signed;
                    } else if (item.url && /^https?:\/\//i.test(item.url)) {
                        url = item.url;
                    }
                }
                if (!source && !url) continue;
                exportClips.push({
                    source,
                    url,
                    type: item.importKind === "audio" || isAudioTrackId(clip.track) ? "audio" : item.importKind === "image" ? "image" : "video",
                    timelineStart: overlapStart - rangeStart,
                    duration: overlapEnd - overlapStart,
                    sourceIn: clip.inPoint / fps + (overlapStart - clipStart) * (clip.speed ?? 1),
                    speed: clip.speed ?? 1,
                    gainDb: clip.gainDb ?? 0,
                    fadeIn: Math.max(0, (clip.fadeIn ?? 0) / fps - (overlapStart - clipStart)),
                    fadeOut: Math.max(0, (clip.fadeOut ?? 0) / fps - (clipEnd - overlapEnd)),
                    videoFadeIn: Math.max(0, (clip.videoFadeIn ?? 0) / fps - (overlapStart - clipStart)),
                    videoFadeOut: Math.max(0, (clip.videoFadeOut ?? 0) / fps - (clipEnd - overlapEnd)),
                    videoFadeMode: clip.videoFadeMode || "dip-to-black",
                    colorGrade: isAudioTrackId(clip.track) ? undefined : exportColorGrade(clip.colorGrade),
                    transform: clip.transform,
                });
            }
            if (!exportClips.length) throw new Error(t("editor.exportVideo.noMedia"));
            const [width, height] = resolution.split("x").map(Number);
            setProgress(t("editor.exportVideo.exporting"));
            const output = await exportTimelineVideo({
                clips: exportClips,
                width,
                height,
                fps,
                duration: rangeEnd - rangeStart,
                format,
                name: title,
                captions: captions?.length && captionStyle ? { blocks: captions, style: captionStyle } : undefined,
            });
            setProgress(t("editor.exportVideo.saving"));
            const response = await fetch(mediaCacheUrl(output.key));
            if (!response.ok) throw new Error(t("editor.exportVideo.failed"));
            const blob = await response.blob();
            const safeTitle = title.replace(/[\\/:*?"<>|]/g, "_");
            const saved = await saveBlobFile(blob, `${safeTitle}.${format}`, `.${format}`, format === "mp4" ? "video/mp4" : "video/quicktime", format === "mp4" ? "MP4 Video" : "MOV Video");
            if (saved) {
                message.success(t("editor.exportVideo.success"));
                onClose();
            }
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : t("editor.exportVideo.failed"));
        } finally {
            setBusy(false);
            setProgress("");
        }
    };

    return (
        <Modal open={open} title={t("editor.exportVideo.title")} width={520} onCancel={() => !busy && onClose()} footer={null} destroyOnHidden>
            <div className="space-y-4">
                <div className="space-y-2">
                    <div className="text-xs text-stone-500">{t("editor.exportVideo.range")}</div>
                    <Segmented
                        block
                        value={scope}
                        options={[
                            { value: "all", label: t("editor.exportVideo.all") },
                            { value: "range", label: t("editor.exportVideo.rangeOption") },
                        ]}
                        onChange={(value) => setScope(value as "all" | "range")}
                    />
                    {scope === "range" && (inPoint === null || inPoint === undefined) && (outPoint === null || outPoint === undefined) ? <div className="text-[11px] text-stone-400">{t("editor.exportVideo.noInOutHint")}</div> : null}
                    {scope === "range" ? (
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <div className="mb-1 text-[11px] text-stone-400">{t("editor.exportVideo.in")}</div>
                                <InputNumber className="w-full" min={0} max={Math.max(0, totalSeconds)} step={1} precision={2} value={start} onChange={(value) => setStart(Number(value) || 0)} addonAfter="s" />
                            </div>
                            <div>
                                <div className="mb-1 text-[11px] text-stone-400">{t("editor.exportVideo.out")}</div>
                                <InputNumber className="w-full" min={0} max={Math.max(0.04, totalSeconds)} step={1} precision={2} value={end} onChange={(value) => setEnd(Number(value) || 0)} addonAfter="s" />
                            </div>
                        </div>
                    ) : null}
                </div>
                <div className="grid grid-cols-2 gap-2">
                    <div>
                        <div className="mb-1 text-xs text-stone-500">{t("editor.exportVideo.format")}</div>
                        <Segmented
                            block
                            value={format}
                            options={[
                                { value: "mp4", label: "MP4 H.264" },
                                { value: "mov", label: "MOV H.264" },
                            ]}
                            onChange={(value) => setFormat(value as "mp4" | "mov")}
                        />
                    </div>
                    <div>
                        <div className="mb-1 text-xs text-stone-500">{t("editor.exportVideo.resolution")}</div>
                        <Select
                            className="w-full"
                            value={resolution}
                            options={[
                                { value: "3840x2160", label: "3840 × 2160 · 4K" },
                                { value: "2160x3840", label: "2160 × 3840 · 4K Portrait" },
                                { value: "1920x1080", label: "1920 × 1080" },
                                { value: "1080x1080", label: "1080 × 1080" },
                                { value: "1280x720", label: "1280 × 720" },
                            ]}
                            onChange={setResolution}
                        />
                    </div>
                </div>
                <Alert type="info" showIcon message={t("editor.exportVideo.audioHint")} />
                {error ? <Alert type="error" showIcon message={error} /> : null}
                {busy ? (
                    <div className="flex items-center gap-2 text-xs text-stone-500">
                        <Spin size="small" />
                        {progress}
                    </div>
                ) : null}
                <Button block type="primary" icon={<Download className="size-4" />} disabled={busy || !clips.length} onClick={() => void exportVideo()}>
                    {t("editor.exportVideo.start")}
                </Button>
            </div>
        </Modal>
    );
}
