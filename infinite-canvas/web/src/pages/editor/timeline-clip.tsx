import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { clipColorClass } from "./clip-colors";
import type { ReviewItem, TimelineClip } from "./types";

const peakCache = new Map<string, number[]>();

type TimelineClipViewProps = {
    clip: TimelineClip;
    item?: ReviewItem;
    selected: boolean;
    editable: boolean;
    pxPerFrame: number;
    audio?: boolean;
    onSelect: (additive?: boolean) => void;
    onPick: () => void;
    onLoad: () => void;
    onReplace?: () => void;
    onDrag: (event: ReactPointerEvent, clip: TimelineClip, mode: "move" | "trim-l" | "trim-r") => void;
};

export function TimelineClipView({ clip, item, selected, editable, pxPerFrame, audio, onSelect, onPick, onLoad, onReplace, onDrag }: TimelineClipViewProps) {
    const { t } = useTranslation();
    const placeholder = item?.kind === "placeholder";
    const missing = !item && !placeholder;
    const colorClass = !placeholder && !audio && !missing ? clipColorClass(clip.color) : undefined;

    return (
        <div
            role="button"
            tabIndex={0}
            data-timeline-clip="true"
            className={cn(
                "editor-timeline-clip",
                placeholder ? "editor-timeline-clip-placeholder" : missing ? "editor-timeline-clip-missing" : audio ? "editor-timeline-clip-audio" : (colorClass ?? "editor-timeline-clip-video"),
                selected && "editor-timeline-clip-selected",
            )}
            style={{ left: clip.start * pxPerFrame, width: Math.max(2, clip.duration * pxPerFrame) }}
            onPointerDown={(event) => {
                event.preventDefault();
                onSelect(event.ctrlKey || event.metaKey || event.shiftKey);
                if (!editable) {
                    event.stopPropagation();
                    onPick();
                    return;
                }
                onDrag(event, clip, "move");
            }}
            onDoubleClick={(event) => {
                event.stopPropagation();
                onSelect(false);
                onLoad();
            }}
            onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onSelect(false);
                onLoad();
                onReplace?.();
            }}
            onKeyDown={(event) => {
                if (event.key === "Enter") onSelect(false);
            }}
        >
            <span className="editor-timeline-clip-label">
                {placeholder ? t("editor.rough.clipNotUploaded", { shot: item?.shot ?? "" }) : missing ? `${t("editor.rough.clipMissing")} · ${clip.label || clip.itemId}` : item?.title || clip.label || clip.itemId}
            </span>
            {!audio && !placeholder && item?.url ? <Waveform url={item.url} /> : null}
            {editable ? (
                <>
                    <button
                        type="button"
                        className="editor-trim-handle editor-trim-handle-left"
                        onPointerDown={(event) => {
                            event.stopPropagation();
                            onSelect(false);
                            onDrag(event, clip, "trim-l");
                        }}
                    />
                    <button
                        type="button"
                        className="editor-trim-handle editor-trim-handle-right"
                        onPointerDown={(event) => {
                            event.stopPropagation();
                            onSelect(false);
                            onDrag(event, clip, "trim-r");
                        }}
                    />
                </>
            ) : null}
        </div>
    );
}

function Waveform({ url }: { url: string }) {
    const [peaks, setPeaks] = useState<number[]>(() => peakCache.get(url) ?? []);

    useEffect(() => {
        if (peakCache.has(url)) {
            setPeaks(peakCache.get(url) ?? []);
            return;
        }
        let cancelled = false;
        void (async () => {
            try {
                const response = await fetch(url);
                const buffer = await response.arrayBuffer();
                const context = new AudioContext();
                const decoded = await context.decodeAudioData(buffer);
                await context.close();
                const data = decoded.getChannelData(0);
                const buckets = 140;
                const step = Math.max(1, Math.floor(data.length / buckets));
                const result: number[] = [];
                for (let index = 0; index < buckets; index += 1) {
                    let max = 0;
                    const start = index * step;
                    for (let offset = start; offset < Math.min(data.length, start + step); offset += Math.max(1, Math.floor(step / 16))) {
                        max = Math.max(max, Math.abs(data[offset] ?? 0));
                    }
                    result.push(max);
                }
                peakCache.set(url, result);
                if (!cancelled) setPeaks(result);
            } catch {
                peakCache.set(url, []);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [url]);

    if (!peaks.length) return null;
    return (
        <svg className="editor-clip-waveform" viewBox="0 0 140 40" preserveAspectRatio="none">
            {peaks.map((peak, index) => (
                <rect key={index} x={index} y={20 - peak * 18} width={0.7} height={peak * 36} fill="currentColor" />
            ))}
        </svg>
    );
}
