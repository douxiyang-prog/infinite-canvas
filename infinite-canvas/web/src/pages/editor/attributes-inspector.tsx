import { useTranslation } from "react-i18next";
import { InputNumber, Select, Slider } from "antd";
import { Clapperboard, Film, Image, Music2, RotateCcw } from "lucide-react";

import { cn } from "@/lib/utils";
import { resolutionOptions, type SequenceRatio, type SequenceResolution } from "./sequence-format";
import { centered } from "./reframe";
import { EDITOR_FPS, formatBytes, formatTimecode } from "./utils";
import { isAudioTrackId, type ClipTransform, type EditorTimeline, type ReviewItem, type TimelineClip, type TimelineTrack } from "./types";

type AttributesInspectorProps = {
    item: ReviewItem | null;
    frameRateError?: string;
    onRetryProbe: () => void;
    clip: TimelineClip | null;
    project: {
        title: string;
        fps: number;
        tracks: TimelineTrack[];
        aspectRatio: SequenceRatio;
        resolution: SequenceResolution;
    };
    timeline?: EditorTimeline | null;
    approval: "pending" | "approved";
    onUpdateClip?: (patch: Partial<Pick<TimelineClip, "start" | "duration" | "inPoint" | "speed" | "gainDb" | "fadeIn" | "fadeOut" | "videoFadeIn" | "videoFadeOut" | "videoFadeMode" | "colorGrade" | "transform">>) => void;
    onDetachAudio?: () => void;
    onFpsChange?: (fps: number) => void;
    onSequenceChange?: (patch: { aspectRatio?: AttributesInspectorProps["project"]["aspectRatio"]; resolution?: AttributesInspectorProps["project"]["resolution"] }) => void;
};

export function AttributesInspector({ item, frameRateError, onRetryProbe, clip, project, timeline, approval, onUpdateClip, onDetachAudio, onFpsChange, onSequenceChange }: AttributesInspectorProps) {
    const { t } = useTranslation();
    const Icon = clip && isAudioTrackId(clip.track) ? Music2 : item?.importKind === "image" ? Image : item ? Film : Clapperboard;

    if (!clip) {
        return (
            <div className="editor-inspector-content">
                <div className="editor-inspector-hero">
                    <div className="editor-inspector-icon">
                        <Clapperboard className="size-5" />
                    </div>
                    <div className="min-w-0">
                        <div className="editor-inspector-eyebrow">{t("editor.inspector.sequence")}</div>
                        <div className="truncate text-sm font-semibold">{project.title || t("editor.project.untitled")}</div>
                    </div>
                </div>
                <InspectorSection title={t("editor.inspector.sequenceSettings")}>
                    <InspectorRow label={t("editor.inspector.timeline")} value={timeline?.name || "—"} />
                    <div className="editor-inspector-row items-center">
                        <span>{t("editor.inspector.frameRate")}</span>
                        <Select size="small" className="w-28" value={project.fps || EDITOR_FPS} options={[23.976, 24, 25, 29.97, 30, 50, 60].map((fps) => ({ value: fps, label: `${fps} fps` }))} onChange={onFpsChange} />
                    </div>
                    <InspectorRow label={t("editor.inspector.trackCount")} value={String(project.tracks.length)} />
                    <InspectorRow label={t("editor.inspector.clipCount")} value={String(timeline?.clips.length ?? 0)} />
                    <InspectorRow label={t("editor.attributes.duration")} value={formatTimecode(Math.max(0, ...(timeline?.clips ?? []).map((entry) => entry.start + entry.duration)) / project.fps || 0)} />
                    <div className="editor-inspector-row items-center">
                        <span>{t("editor.inspector.canvasFormat")}</span>
                        <Select size="small" className="w-32" value={project.aspectRatio} options={[{ value: "16:9", label: t("editor.inspector.aspectLandscape") }, { value: "9:16", label: t("editor.inspector.aspectPortrait") }, { value: "1:1", label: t("editor.inspector.aspectSquare") }]} onChange={(aspectRatio) => onSequenceChange?.({ aspectRatio })} />
                    </div>
                    <div className="editor-inspector-row items-center">
                        <span>{t("editor.exportVideo.resolution")}</span>
                        <Select size="small" className="w-32" value={project.resolution} options={resolutionOptions(project.aspectRatio)} onChange={(resolution) => onSequenceChange?.({ resolution })} />
                    </div>
                </InspectorSection>
                <div className="editor-inspector-tip">{t("editor.inspector.sequenceTip")}</div>
            </div>
        );
    }

    if (!item) return <div className="editor-inspector-tip">{t("editor.inspector.missingClip")}</div>;
    const transform: ClipTransform = clip.transform || centered;
    const fill = transform.fit === "cover";
    const setFit = (fit: ClipTransform["fit"]) => onUpdateClip?.({ transform: { ...centered, fit, opacity: transform.opacity } });

    return (
        <div className="editor-inspector-content">
            <div className="editor-inspector-hero">
                <div className="editor-inspector-media">{item.url && item.importKind === "image" ? <img src={item.url} alt={item.title} /> : <Icon className="size-6" />}</div>
                <div className="min-w-0">
                    <div className="editor-inspector-eyebrow">{t(isAudioTrackId(clip.track) ? "editor.inspector.audioClip" : "editor.inspector.videoClip")}</div>
                    <div className="truncate text-sm font-semibold">{item.title}</div>
                    <div className="mt-1 truncate text-[11px] text-[var(--editor-text-faint)]">
                        {item.eps} · {item.shot}
                    </div>
                    <span className={cn("editor-status-pill", approval === "approved" ? "editor-status-pill-approved" : "editor-status-pill-pending")}>{approval === "approved" ? t("editor.header.approved") : t("editor.header.pending")}</span>
                </div>
            </div>

            <InspectorSection title={t("editor.inspector.timing")}>
                <InspectorRow label={t("editor.attributes.track")} value={clip.track} />
                <InspectorNumber label={t("editor.attributes.position")} value={clip.start / project.fps} min={0} max={86400} step={1 / project.fps} suffix="s" precision={3} onChange={(value) => onUpdateClip?.({ start: Math.round(value * project.fps) })} />
                <InspectorNumber label={t("editor.attributes.duration")} value={clip.duration / project.fps} min={1 / project.fps} max={86400} step={1 / project.fps} suffix="s" precision={3} onChange={(value) => onUpdateClip?.({ duration: Math.max(1, Math.round(value * project.fps)) })} />
                <InspectorNumber label={t("editor.attributes.inPoint")} value={clip.inPoint / project.fps} min={0} max={86400} step={1 / project.fps} suffix="s" precision={3} onChange={(value) => onUpdateClip?.({ inPoint: Math.max(0, Math.round(value * project.fps)) })} />
            </InspectorSection>

            {!isAudioTrackId(clip.track) ? (
                <InspectorSection title={t("editor.inspector.reframe")} reset={t("editor.inspector.resetTransform")} onReset={() => onUpdateClip?.({ transform: centered })}>
                    <Select className="w-full" size="small" value={transform.fit} placeholder={t("editor.inspector.legacyFit")} onChange={setFit}
                        options={["cover", "contain", "free"].map((value) => ({ value, label: t(`editor.inspector.fit_${value}`) }))} />
                    {transform.fit !== "contain" && <>
                        {fill && <div className="grid grid-cols-3 gap-1 py-2">
                            {([-1, 0, 1] as const).map((x) => <button type="button" key={x} className="rounded border px-1 py-1 text-xs hover:text-amber-500" onClick={() => onUpdateClip?.({ transform: { ...transform, x, y: x === 0 ? 0 : transform.y } })}>{t(`editor.inspector.align_${x + 1}`)}</button>)}
                        </div>}
                        <InspectorNumber label={t("editor.inspector.scale")} value={transform.scale * 100} min={fill ? 100 : 10} max={400} step={1} suffix="%" onChange={(value) => onUpdateClip?.({ transform: { ...transform, scale: value / 100 } })} />
                        <InspectorNumber label={t(fill ? "editor.inspector.cropX" : "editor.inspector.horizontalOffset")} value={transform.x * 100} min={fill ? -100 : -200} max={fill ? 100 : 200} step={1} suffix="%" onChange={(value) => onUpdateClip?.({ transform: { ...transform, x: value / 100 } })} />
                        <InspectorNumber label={t(fill ? "editor.inspector.cropY" : "editor.inspector.verticalOffset")} value={transform.y * 100} min={fill ? -100 : -200} max={fill ? 100 : 200} step={1} suffix="%" onChange={(value) => onUpdateClip?.({ transform: { ...transform, y: value / 100 } })} />
                        <div className="editor-inspector-tip">{t("editor.inspector.reframeHint")}</div>
                    </>}
                    <InspectorNumber label={t("editor.inspector.opacity")} value={transform.opacity * 100} min={0} max={100} step={1} suffix="%" onChange={(value) => onUpdateClip?.({ transform: { ...transform, opacity: value / 100 } })} />
                </InspectorSection>
            ) : null}

            <InspectorSection title={t("editor.inspector.media")}>
                <InspectorRow label={t("editor.attributes.file")} value={item.name} />
                <InspectorRow label={t("editor.attributes.version")} value={item.version ? `v${item.version}` : "—"} />
                <InspectorRow label={t("editor.attributes.type")} value={item.kind === "placeholder" ? "—" : item.importKind === "video" ? t("editor.video") : item.importKind === "audio" ? t("editor.audio") : t("editor.image")} />
                <InspectorRow label={t("editor.attributes.size")} value={item.size ? formatBytes(item.size) : "—"} />
                {item.importKind === "video" && (
                    item.sourceFps ? (
                        <InspectorRow label={t("editor.inspector.frameRate")} value={`${item.sourceFps.toFixed(item.sourceFps % 1 ? 3 : 0)} fps`} />
                    ) : frameRateError ? (
                        <div className="editor-inspector-row">
                            <span className="shrink-0">{t("editor.inspector.frameRate")}</span>
                            <span className="min-w-0 text-right break-words">
                                {frameRateError}
                                <button type="button" className="ml-1 text-amber-600 hover:underline dark:text-amber-400" onClick={onRetryProbe}>{t("common.retry")}</button>
                            </span>
                        </div>
                    ) : <InspectorRow label={t("editor.inspector.frameRate")} value={t("editor.loading")} muted />
                )}
                <InspectorRow label={t("editor.attributes.source")} value={item.sourcePath && !item.taskId ? t("editor.attributes.sourceXml") : item.storageKey ? t("editor.attributes.sourceUpload") : t("editor.attributes.sourceCgtw")} />
            </InspectorSection>

            <InspectorSection title={t("editor.inspector.effects")} reset={t("editor.inspector.resetEffects")} onReset={() => onUpdateClip?.({ speed: 1, gainDb: 0, fadeIn: 0, fadeOut: 0, videoFadeIn: 0, videoFadeOut: 0 })}>
                <InspectorNumber label={t("editor.inspector.speed")} value={clip.speed ?? 1} min={0.25} max={4} step={0.05} suffix="×" onChange={(value) => onUpdateClip?.({ speed: value })} />
                <InspectorNumber label={t("editor.attributes.volume")} value={clip.gainDb ?? 0} min={-24} max={12} step={1} suffix="dB" onChange={(value) => onUpdateClip?.({ gainDb: value })} />
                {!isAudioTrackId(clip.track) ? (
                    <>
                        <InspectorNumber label={t("editor.inspector.videoFadeIn")} value={(clip.videoFadeIn ?? 0) / project.fps} min={0} max={clip.duration / project.fps} step={0.1} suffix="s" onChange={(value) => onUpdateClip?.({ videoFadeIn: Math.round(value * project.fps) })} />
                        <InspectorNumber label={t("editor.inspector.videoFadeOut")} value={(clip.videoFadeOut ?? 0) / project.fps} min={0} max={clip.duration / project.fps} step={0.1} suffix="s" onChange={(value) => onUpdateClip?.({ videoFadeOut: Math.round(value * project.fps) })} />
                        <div className="editor-inspector-row items-center">
                            <span>{t("editor.inspector.transition")}</span>
                            <Select
                                size="small"
                                className="w-40"
                                value={clip.videoFadeMode || "dip-to-black"}
                                options={[
                                    { value: "dip-to-black", label: t("editor.inspector.dipToBlack") },
                                    { value: "cross-dissolve", label: t("editor.inspector.crossDissolve") },
                                ]}
                                onChange={(videoFadeMode) => onUpdateClip?.({ videoFadeMode })}
                            />
                        </div>
                    </>
                ) : (
                    <>
                        <InspectorNumber label={t("editor.inspector.audioFadeIn")} value={(clip.fadeIn ?? 0) / project.fps} min={0} max={clip.duration / project.fps} step={0.1} suffix="s" onChange={(value) => onUpdateClip?.({ fadeIn: Math.round(value * project.fps) })} />
                        <InspectorNumber label={t("editor.inspector.audioFadeOut")} value={(clip.fadeOut ?? 0) / project.fps} min={0} max={clip.duration / project.fps} step={0.1} suffix="s" onChange={(value) => onUpdateClip?.({ fadeOut: Math.round(value * project.fps) })} />
                    </>
                )}
            </InspectorSection>
            {clip.linkId ? (
                <button type="button" className="editor-inspector-detach" onClick={onDetachAudio}>
                    {t("editor.inspector.detachAudio")}
                </button>
            ) : null}
        </div>
    );
}

function InspectorSection({ title, reset, onReset, children }: { title: string; reset?: string; onReset?: () => void; children: React.ReactNode }) {
    return (
        <section className="editor-inspector-section">
            <div className="flex items-center justify-between">
                <div className="editor-inspector-section-title">{title}</div>
                {onReset ? (
                    <button type="button" className="editor-inspector-reset" title={reset} onClick={onReset}>
                        <RotateCcw className="size-3" />
                    </button>
                ) : null}
            </div>
            <div className="space-y-2.5">{children}</div>
        </section>
    );
}

function InspectorNumber({ label, value, min, max, step, suffix, precision = 2, onChange }: { label: string; value: number; min: number; max: number; step: number; suffix: string; precision?: number; onChange: (value: number) => void }) {
    const safeValue = Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
    const commit = (next: number) => onChange(Math.max(min, Math.min(max, Number(next))));
    return (
        <div className="editor-inspector-number-field">
            <div className="editor-inspector-row items-center">
                <span>{label}</span>
                <InputNumber
                    className="editor-inspector-number"
                    size="small"
                    value={Number(safeValue.toFixed(precision))}
                    min={min}
                    max={max}
                    step={step}
                    precision={precision}
                    addonAfter={suffix}
                    onChange={(next) => {
                        if (next === null || !Number.isFinite(Number(next))) return;
                        commit(Number(next));
                    }}
                />
            </div>
            <Slider
                className="editor-inspector-slider"
                min={min}
                max={max}
                step={step}
                value={safeValue}
                tooltip={{ formatter: (next) => `${Number(next).toFixed(precision)}${suffix}` }}
                onChange={commit}
            />
        </div>
    );
}

function InspectorRow({ label, value, mono, muted }: { label: string; value: string; mono?: boolean; muted?: boolean }) {
    return (
        <div className="editor-inspector-row">
            <span>{label}</span>
            <span className={cn("min-w-0 truncate text-right", mono && "font-mono tabular-nums", muted ? "text-[var(--editor-text-faint)]" : "text-[var(--editor-text)]")} title={value}>
                {value}
            </span>
        </div>
    );
}
