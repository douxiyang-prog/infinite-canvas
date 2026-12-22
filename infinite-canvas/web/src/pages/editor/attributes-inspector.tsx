import { useTranslation } from "react-i18next";
import { Clapperboard, Film, Image, Music2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { EDITOR_FPS, formatBytes, formatTimecode } from "./utils";
import type { EditorTimeline, ReviewItem, TimelineClip, TimelineTrack } from "./types";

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
};

export function AttributesInspector({ item, clip, project, timeline, approval }: AttributesInspectorProps) {
    const { t } = useTranslation();
    const Icon = clip?.track === "A1" ? Music2 : item?.importKind === "image" ? Image : item ? Film : Clapperboard;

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
                    <InspectorRow label={t("editor.inspector.frameRate")} value={`${project.fps || EDITOR_FPS} fps`} />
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
                    <div className="editor-inspector-eyebrow">{t(clip.track === "A1" ? "editor.inspector.audioClip" : "editor.inspector.videoClip")}</div>
                    <div className="truncate text-sm font-semibold">{item.title}</div>
                    <div className="mt-1 truncate text-[11px] text-[var(--editor-text-faint)]">
                        {item.eps} · {item.shot}
                    </div>
                    <span className={cn("editor-status-pill", approval === "approved" ? "editor-status-pill-approved" : "editor-status-pill-pending")}>{approval === "approved" ? t("editor.header.approved") : t("editor.header.pending")}</span>
                </div>
            </div>

            <InspectorSection title={t("editor.inspector.timing")}>
                <InspectorRow label={t("editor.attributes.track")} value={clip.track} />
                <InspectorRow label={t("editor.attributes.position")} value={formatTimecode(clip.start / EDITOR_FPS)} mono />
                <InspectorRow label={t("editor.attributes.duration")} value={formatTimecode(clip.duration / EDITOR_FPS)} mono />
                <InspectorRow label={t("editor.attributes.inPoint")} value={formatTimecode(clip.inPoint / EDITOR_FPS)} mono />
            </InspectorSection>

            <InspectorSection title={t("editor.inspector.media")}>
                <InspectorRow label={t("editor.attributes.file")} value={item.name} />
                <InspectorRow label={t("editor.attributes.version")} value={item.version ? `v${item.version}` : "—"} />
                <InspectorRow label={t("editor.attributes.type")} value={item.kind === "placeholder" ? "—" : item.importKind === "video" ? t("editor.video") : item.importKind === "audio" ? t("editor.audio") : t("editor.image")} />
                <InspectorRow label={t("editor.attributes.size")} value={item.size ? formatBytes(item.size) : "—"} />
                <InspectorRow label={t("editor.attributes.source")} value={item.sourcePath && !item.taskId ? t("editor.attributes.sourceXml") : item.storageKey ? t("editor.attributes.sourceUpload") : t("editor.attributes.sourceCgtw")} />
            </InspectorSection>

            <InspectorSection title={t("editor.inspector.effects")}>
                <InspectorRow label={t("editor.attributes.volume")} value={t("editor.attributes.reserved")} muted />
                <InspectorRow label={t("editor.attributes.fade")} value={t("editor.attributes.reserved")} muted />
            </InspectorSection>
        </div>
    );
}

function InspectorSection({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="editor-inspector-section">
            <div className="editor-inspector-section-title">{title}</div>
            <div className="space-y-2.5">{children}</div>
        </section>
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
