import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { fetchMediaWaveform } from "@/services/api/media-cache";
import { clipColorClass } from "./clip-colors";
import type { ReviewItem, TimelineClip } from "./types";
import { waveformClipPath, type WaveformData } from "./waveform-render";
import { deleteCachedWaveform, getCachedWaveform, setCachedWaveform } from "./waveform-cache";
import { formatFrameTimecode } from "./utils";

const filmstripCache = new Map<string, string>();

type TimelineClipViewProps = {
    clip: TimelineClip;
    item?: ReviewItem;
    selected: boolean;
    editable: boolean;
    pxPerFrame: number;
    fps: number;
    audio?: boolean;
    onSelect: (additive?: boolean) => void;
    onPick: () => void;
    onLoad: () => void;
    onReplace?: () => void;
    onDrag: (event: ReactPointerEvent, clip: TimelineClip, mode: "move" | "trim-l" | "trim-r") => void;
    onFadeDrag?: (event: ReactPointerEvent, clip: TimelineClip, edge: "in" | "out") => void;
};

export function TimelineClipView({ clip, item, selected, editable, pxPerFrame, fps, audio, onSelect, onPick, onLoad, onReplace, onDrag, onFadeDrag }: TimelineClipViewProps) {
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
                const additive = event.ctrlKey || event.metaKey || event.shiftKey;
                onSelect(additive);
                if (additive) {
                    event.stopPropagation();
                    return;
                }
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
            {selected ? (
                <span className="editor-timeline-clip-timecode">
                    {formatFrameTimecode(clip.start, fps)} · {formatFrameTimecode(clip.start + clip.duration, fps)} · {formatFrameTimecode(clip.duration, fps)}
                </span>
            ) : null}
            {!placeholder && item?.url ? (
                <>
                    {!audio ? <Filmstrip url={item.url} mediaKind={item.importKind} /> : null}
                    <Waveform url={item.url} sourcePath={item.sourcePath} cacheKey={item.storageKey || item.proxyStorageKey || item.id} clip={clip} fps={fps} />
                </>
            ) : null}
            {audio ? <FadeOverlay clip={clip} pxPerFrame={pxPerFrame} selected={selected} editable={editable} onDrag={onFadeDrag} /> : null}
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

function FadeOverlay({ clip, pxPerFrame, selected, editable, onDrag }: { clip: TimelineClip; pxPerFrame: number; selected: boolean; editable: boolean; onDrag?: (event: ReactPointerEvent, clip: TimelineClip, edge: "in" | "out") => void }) {
    const width = Math.max(2, clip.duration * pxPerFrame);
    const fadeIn = Math.min(width - 1, (clip.fadeIn ?? 0) * pxPerFrame);
    const fadeOut = Math.min(width - 1, (clip.fadeOut ?? 0) * pxPerFrame);
    const path = [fadeIn > 0 ? `M 0 40 L ${fadeIn} 0` : "", fadeOut > 0 ? `M ${width - fadeOut} 0 L ${width} 40` : ""].filter(Boolean).join(" ");
    return (
        <>
            {fadeIn > 0 || fadeOut > 0 ? (
                <svg className="editor-fade-lines" viewBox={`0 0 ${width} 40`} preserveAspectRatio="none">
                    <path d={path} />
                </svg>
            ) : null}
            {selected && editable ? (
                <>
                    <button
                        type="button"
                        className="editor-fade-handle editor-fade-handle-in"
                        style={{ left: Math.max(4, fadeIn - 4) }}
                        onPointerDown={(event) => {
                            event.stopPropagation();
                            onDrag?.(event, clip, "in");
                        }}
                    />
                    <button
                        type="button"
                        className="editor-fade-handle editor-fade-handle-out"
                        style={{ left: Math.max(4, width - fadeOut - 9) }}
                        onPointerDown={(event) => {
                            event.stopPropagation();
                            onDrag?.(event, clip, "out");
                        }}
                    />
                </>
            ) : null}
        </>
    );
}

function Filmstrip({ url, mediaKind }: { url: string; mediaKind: ReviewItem["importKind"] }) {
    const [thumbnail, setThumbnail] = useState<string>(() => filmstripCache.get(url) ?? (mediaKind === "image" ? url : ""));

    useEffect(() => {
        if (mediaKind === "image" || filmstripCache.has(url)) {
            setThumbnail(filmstripCache.get(url) ?? url);
            return;
        }

        let cancelled = false;
        const video = document.createElement("video");
        const canvas = document.createElement("canvas");
        video.preload = "metadata";
        video.muted = true;
        video.playsInline = true;
        video.crossOrigin = "anonymous";
        const cleanup = () => {
            video.removeAttribute("src");
            video.load();
        };
        const capture = () => {
            try {
                canvas.width = 192;
                canvas.height = 108;
                const context = canvas.getContext("2d");
                if (!context) return;
                context.drawImage(video, 0, 0, canvas.width, canvas.height);
                const data = canvas.toDataURL("image/jpeg", 0.62);
                filmstripCache.set(url, data);
                if (!cancelled) setThumbnail(data);
            } catch {
                // A third-party media URL may block canvas reads; the clip keeps its type color.
            } finally {
                cleanup();
            }
        };
        video.onloadedmetadata = () => {
            video.currentTime = Math.min(Math.max(0.05, video.duration * 0.12), Math.max(0.05, video.duration - 0.05));
        };
        video.onseeked = capture;
        video.onerror = cleanup;
        video.src = url;
        return () => {
            cancelled = true;
            cleanup();
        };
    }, [mediaKind, url]);

    if (!thumbnail) return null;
    return <div className="editor-clip-filmstrip" style={{ backgroundImage: `url("${thumbnail}")` }} />;
}

function Waveform({ url, sourcePath, cacheKey, clip, fps }: { url: string; sourcePath?: string; cacheKey: string; clip: TimelineClip; fps: number }) {
    const [waveform, setWaveform] = useState<WaveformData | null>(() => getCachedWaveform(cacheKey) ?? null);

    useEffect(() => {
        const cached = getCachedWaveform(cacheKey);
        if (cached) {
            setWaveform(cached);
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
                const browserWaveform: WaveformData = { version: 1, peaksPerSecond: result.length / Math.max(0.001, decoded.duration), peaks: result, left: result, right: result, rms: result };
                setCachedWaveform(cacheKey, browserWaveform);
                if (!cancelled) setWaveform(browserWaveform);
            } catch {
                try {
                    const result = await fetchMediaWaveform({ source: sourcePath, url, key: cacheKey });
                    setCachedWaveform(cacheKey, result);
                    if (!cancelled) setWaveform(result);
                } catch {
                    deleteCachedWaveform(cacheKey);
                }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [cacheKey, sourcePath, url]);

    if (!waveform?.peaks.length) return null;
    const path = waveformClipPath(waveform, {
        sourceInSeconds: clip.inPoint / fps,
        durationSeconds: clip.duration / fps,
        speed: clip.speed ?? 1,
        width: 280,
        height: 40,
        gainDb: clip.gainDb ?? 0,
    });
    if (!path) return null;
    return (
        <svg className="editor-clip-waveform" viewBox="0 0 280 40" preserveAspectRatio="none" aria-hidden="true">
            <path d={path} fill="currentColor" />
        </svg>
    );
}
