import { useTranslation } from "react-i18next";
import { InputNumber, Select } from "antd";
import { Clapperboard, Film, Image, Music2, RotateCcw } from "lucide-react";

import { cn } from "@/lib/utils";
import { EDITOR_FPS, formatBytes, formatTimecode } from "./utils";
import { isAudioTrackId, type EditorTimeline, type ReviewItem, type TimelineClip, type TimelineTrack } from "./types";

type AttributesInspectorProps = {
    item: ReviewItem | null;
    clip: TimelineClip | null;
    project: {
        title: string;
        fps: number;
        tracks: TimelineTrack[];
    };
    timeline?: EditorTimeline | null;
    approval: "pending" | "approved";
    onUpdateClip?: (patch: Partial<Pick<TimelineClip, "start" | "duration" | "inPoint" | "speed" | "gainDb" | "fadeIn" | "fadeOut" | "colorGrade">>) => void;
    onDetachAudio?: () => void;
    onFpsChange?: (fps: number) => void;
};

export function AttributesInspector({ item, clip, project, timeline, approval, onUpdateClip, onDetachAudio, onFpsChange }: AttributesInspectorProps) {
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
                </InspectorSection>
                <div className="editor-inspector-tip">{t("editor.inspector.sequenceTip")}</div>
            </div>
        );
    }

    if (!item) return <div className="editor-inspector-tip">{t("editor.inspector.missingClip")}</div>;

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

            <InspectorSection title={t("editor.inspector.media")}>
                <InspectorRow label={t("editor.attributes.file")} value={item.name} />
                <InspectorRow label={t("editor.attributes.version")} value={item.version ? `v${item.version}` : "—"} />
                <InspectorRow label={t("editor.attributes.type")} value={item.kind === "placeholder" ? "—" : item.importKind === "video" ? t("editor.video") : item.importKind === "audio" ? t("editor.audio") : t("editor.image")} />
                <InspectorRow label={t("editor.attributes.size")} value={item.size ? formatBytes(item.size) : "—"} />
                <InspectorRow label={t("editor.attributes.source")} value={item.sourcePath && !item.taskId ? t("editor.attributes.sourceXml") : item.storageKey ? t("editor.attributes.sourceUpload") : t("editor.attributes.sourceCgtw")} />
            </InspectorSection>

            <InspectorSection title={t("editor.inspector.effects")} reset={t("editor.inspector.resetEffects")} onReset={() => onUpdateClip?.({ speed: 1, gainDb: 0, fadeIn: 0, fadeOut: 0 })}>
                <InspectorNumber label={t("editor.inspector.speed")} value={clip.speed ?? 1} min={0.25} max={4} step={0.05} suffix="×" onChange={(value) => onUpdateClip?.({ speed: value })} />
                <InspectorNumber label={t("editor.attributes.volume")} value={clip.gainDb ?? 0} min={-24} max={12} step={1} suffix="dB" onChange={(value) => onUpdateClip?.({ gainDb: value })} />
                <InspectorNumber
                    label={t("editor.inspector.fadeIn")}
                    value={(clip.fadeIn ?? 0) / project.fps}
                    min={0}
                    max={clip.duration / project.fps}
                    step={0.1}
                    suffix="s"
                    onChange={(value) => onUpdateClip?.({ fadeIn: Math.round(value * project.fps) })}
                />
                <InspectorNumber
                    label={t("editor.inspector.fadeOut")}
                    value={(clip.fadeOut ?? 0) / project.fps}
                    min={0}
                    max={clip.duration / project.fps}
                    step={0.1}
                    suffix="s"
                    onChange={(value) => onUpdateClip?.({ fadeOut: Math.round(value * project.fps) })}
                />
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
    return (
        <div className="editor-inspector-row items-center">
            <span>{label}</span>
            <InputNumber
                className="editor-inspector-number"
                size="small"
                value={Number.isFinite(value) ? Number(value.toFixed(precision)) : min}
                min={min}
                max={max}
                step={step}
                precision={precision}
                addonAfter={suffix}
                onChange={(next) => {
                    if (next === null || !Number.isFinite(Number(next))) return;
                    onChange(Math.max(min, Math.min(max, Number(next))));
                }}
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
