import { useEffect, useMemo, useState } from "react";
import { Alert, App, Button, InputNumber, Modal, Segmented, Select, Spin } from "antd";
import { FolderOutput } from "lucide-react";
import { useTranslation } from "react-i18next";

import { createPublicFileUrl } from "@/services/api/files";
import { exportTimelineVideo, selectAgentDirectory, type TimelineExportClip, type TimelineExportCaptions } from "@/services/api/media-cache";

import { captionImageTransform, captionRange, visibleCaptions } from "./captions";
import { exportColorGrade } from "./color-grade";
import { ratioFor, resolutionOptions, sequenceResolution, type SequenceResolution } from "./sequence-format";
import { isAudioTrackId, type CaptionBlock, type CaptionTrack, type ReviewItem, type TimelineClip } from "./types";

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
    captionTracks,
    initialResolution = "1920x1080",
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
    captions: CaptionBlock[];
    captionTracks: CaptionTrack[];
    initialResolution?: SequenceResolution;
}) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const [scope, setScope] = useState<"all" | "range">("all");
    const [format, setFormat] = useState<"mp4" | "mov">("mp4");
    const ratio = ratioFor(initialResolution);
    const [resolution, setResolution] = useState<SequenceResolution>(initialResolution);
    const [start, setStart] = useState(0);
    const [end, setEnd] = useState(0);
    const [busy, setBusy] = useState(false);
    const [progress, setProgress] = useState("");
    const [error, setError] = useState("");

    const visible = useMemo(() => visibleCaptions(captions, captionTracks), [captions, captionTracks]);
    const totalFrames = Math.max(1, ...clips.map((clip) => clip.start + clip.duration), ...visible.map((block) => block.end));
    const totalSeconds = totalFrames / fps;

    useEffect(() => {
        if (!open) return;
        const hasRange = (inPoint !== null && inPoint !== undefined) || (outPoint !== null && outPoint !== undefined);
        setScope(hasRange ? "range" : "all");
        setFormat("mp4");
        setResolution(initialResolution);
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
        setProgress(t("editor.exportVideo.selectFolder"));
        try {
            const blocks = captionRange(captions, captionTracks, rangeStart * fps, rangeEnd * fps);
            const itemById = new Map(items.map((item) => [item.id, item]));
            const selected = clips
                .filter((clip) => {
                    if (hiddenTracks.includes(clip.track)) return false;
                    if (!isAudioTrackId(clip.track)) return true;
                    return (soloTracks.length === 0 || soloTracks.includes(clip.track)) && !mutedTracks.includes(clip.track);
                })
                .sort((a, b) => (TRACK_ORDER[a.track] ?? 10) - (TRACK_ORDER[b.track] ?? 10) || a.start - b.start);
            const hasImage = selected.some((clip) => itemById.get(clip.itemId)?.importKind === "image");
            const folderId = await selectAgentDirectory("export", blocks.length > 0 || hasImage);
            if (!folderId) return;
            setProgress(t("editor.exportVideo.preparing"));
            const publicUrls = new Map<string, string>();
            const resolveSource = async (item: ReviewItem) => {
                if (item.sourcePath) return { source: item.sourcePath };
                const storageKey = item.importKind === "image" ? item.storageKey || item.proxyStorageKey : item.proxyStorageKey || item.storageKey;
                if (storageKey) {
                    const url = publicUrls.get(storageKey) || await createPublicFileUrl(storageKey);
                    publicUrls.set(storageKey, url);
                    return { url };
                }
                if (item.url && /^https?:\/\//i.test(item.url)) return { url: item.url };
            };
            const exportClips: TimelineExportClip[] = [];
            for (const clip of selected) {
                const clipStart = clip.start / fps;
                const clipEnd = (clip.start + clip.duration) / fps;
                const overlapStart = Math.max(clipStart, rangeStart);
                const overlapEnd = Math.min(clipEnd, rangeEnd);
                if (overlapEnd <= overlapStart) continue;
                const item = itemById.get(clip.itemId);
                if (!item || item.kind !== "file") continue;
                const media = await resolveSource(item);
                if (!media) continue;
                exportClips.push({
                    ...media,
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
            // One ASS file for each consecutive set of text blocks between image overlays.
            const captionLayers: TimelineExportCaptions[] = [];
            for (const block of blocks) {
                if (block.imageId) {
                    const item = itemById.get(block.imageId);
                    const media = item?.importKind === "image" && await resolveSource(item);
                    if (!media) throw new Error(t("editor.captions.missingImage"));
                    exportClips.push({ ...media, type: "image", captionImage: true, timelineStart: block.start / fps,
                        duration: (block.end - block.start) / fps, sourceIn: 0, transform: block.transform ?? captionImageTransform });
                } else {
                    if (captionLayers.at(-1)?.beforeClip !== exportClips.length) captionLayers.push({ beforeClip: exportClips.length, blocks: [] });
                    captionLayers.at(-1)!.blocks.push({ start: block.start, end: block.end, text: block.text, style: block.style });
                }
            }
            if (!exportClips.length && !captionLayers.length) throw new Error(t("editor.exportVideo.noMedia"));
            const [width, height] = sequenceResolution(ratio, resolution).split("x").map(Number);
            setProgress(t("editor.exportVideo.exporting"));
            const path = await exportTimelineVideo({
                folderId,
                clips: exportClips,
                width,
                height,
                fps,
                duration: rangeEnd - rangeStart,
                format,
                name: title,
                captionLayers,
            });
            message.success(t("editor.exportVideo.success", { path }), 6);
            onClose();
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
                        <div className="mb-1 text-xs text-stone-500">{t("editor.exportVideo.resolution")} · {ratio}</div>
                        <Select
                            className="w-full"
                            value={resolution}
                            options={resolutionOptions(ratio)}
                            onChange={setResolution}
                        />
                    </div>
                </div>
                <Alert type="info" showIcon title={t("editor.exportVideo.audioHint")} />
                {error ? <Alert type="error" showIcon title={error} /> : null}
                {busy ? (
                    <div className="flex items-center gap-2 text-xs text-stone-500">
                        <Spin size="small" />
                        {progress}
                    </div>
                ) : null}
                <Button block type="primary" icon={<FolderOutput className="size-4" />} disabled={busy || (!clips.length && !visible.length)} onClick={() => void exportVideo()}>
                    {t("editor.exportVideo.start")}
                </Button>
            </div>
        </Modal>
    );
}
