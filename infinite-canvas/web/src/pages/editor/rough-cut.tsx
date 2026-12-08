import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { App, Button } from "antd";
import { Download, Eye, EyeOff, Pause, Play, Plus, Scissors, SkipBack, SkipForward, Trash2, ZoomIn, ZoomOut } from "lucide-react";
import { nanoid } from "nanoid";

import { cn } from "@/lib/utils";
import { useThemeStore } from "@/stores/use-theme-store";

import { EDITOR_FPS, formatTimecode, readMediaDuration } from "./utils";
import { clipColorClass } from "./clip-colors";
import type { ReviewItem, TimelineClip, TimelineSpec } from "./types";

const peakCache = new Map<string, number[]>();

export type RoughCutHandle = {
    seekSeconds: (seconds: number) => void;
    getTime: () => number;
    getClips: () => TimelineClip[];
    getPlayhead: () => number;
    setState: (clips: TimelineClip[], playhead: number) => void;
    getHiddenTracks: () => string[];
    setHiddenTracks: (tracks: string[]) => void;
};

type RoughCutProps = {
    items: ReviewItem[];
    selectedItemId: string;
    active: boolean;
    mode?: "review" | "rough";
    timelineSpec?: TimelineSpec | null;
    trackLabels?: Partial<Record<"V1" | "V2" | "V3" | "A1", string>>;
    onSelectItem: (id: string) => void;
    onActiveItemChange?: (id: string) => void;
    onClipsChange?: () => void;
    onRequestReplace?: (itemId: string) => void;
    onSelectClip?: (clip: TimelineClip | null) => void;
    onExportXml?: () => void;
};

export const RoughCut = forwardRef<RoughCutHandle, RoughCutProps>(function RoughCut({ items, selectedItemId, active, mode = "rough", timelineSpec, trackLabels, onSelectItem, onActiveItemChange, onClipsChange, onRequestReplace, onSelectClip, onExportXml }, ref) {
    const { message } = App.useApp();
    const theme = useThemeStore((state) => state.theme);
    const { t } = useTranslation();
    const [clips, setClips] = useState<TimelineClip[]>([]);
    const [selectedClipId, setSelectedClipId] = useState("");
    const [playhead, setPlayhead] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [pxPerFrame, setPxPerFrame] = useState(2);
    const [building, setBuilding] = useState(false);
    const [buildProgress, setBuildProgress] = useState({ done: 0, total: 0 });
    const [hiddenTracks, setHiddenTracks] = useState<Set<string>>(() => new Set());
    const [extraTracks, setExtraTracks] = useState<Set<"V2" | "V3">>(() => new Set());
    const playheadRef = useRef(0);
    const hiddenTracksRef = useRef(hiddenTracks);
    hiddenTracksRef.current = hiddenTracks;
    const clipsRef = useRef(clips);
    const playingRef = useRef(playing);
    const pxRef = useRef(pxPerFrame);
    const totalFramesRef = useRef(0);
    const programVideo = useRef<HTMLVideoElement>(null);
    const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

    useEffect(() => {
        if (!timelineSpec) return;
        const targetTrack = timelineSpec.track || "V1";
        let cancelled = false;
        setBuilding(true);
        setPlaying(false);
        setBuildProgress({ done: 0, total: timelineSpec.shots.length });
        void (async () => {
            const built: TimelineClip[] = [];
            let start = 0;
            for (const [index, shot] of timelineSpec.shots.entries()) {
                const item = itemById.get(shot.itemId);
                if (!item) continue;
                let seconds = 2;
                if (item.kind === "file" && item.importKind === "video" && item.url) {
                    seconds = await readMediaDuration(item.url, "video");
                } else if (item.kind === "file" && item.importKind === "image") {
                    seconds = 5;
                }
                const duration = Math.max(1, Math.round(seconds * EDITOR_FPS));
                built.push({ id: nanoid(), itemId: shot.itemId, track: targetTrack, start, duration, inPoint: 0, label: item.title, sourcePath: item.sourcePath });
                start += duration;
                setBuildProgress({ done: index + 1, total: timelineSpec.shots.length });
                if (cancelled) return;
            }
            if (cancelled) return;
            setClips((previous) => [...previous.filter((clip) => clip.track !== targetTrack), ...built]);
            if (targetTrack !== "V1") {
                setExtraTracks((previous) => new Set([...previous, targetTrack]));
            }
            setHiddenTracks((previous) => {
                const next = new Set(previous);
                next.delete(targetTrack);
                return next;
            });
            setSelectedClipId(built[0]?.id ?? "");
            setPlayhead(0);
            setBuilding(false);
        })();
        return () => {
            cancelled = true;
        };
    }, [timelineSpec?.token]);

    playheadRef.current = playhead;
    clipsRef.current = clips;
    playingRef.current = playing;
    pxRef.current = pxPerFrame;

    const sourceItem = selectedItemId ? itemById.get(selectedItemId) ?? null : null;
    const totalFrames = useMemo(() => Math.max(EDITOR_FPS * 10, ...clips.map((clip) => clip.start + clip.duration)), [clips]);
    totalFramesRef.current = totalFrames;
    const shownVideoTracks = useMemo(
        () => (["V3", "V2", "V1"] as const).filter((track) => track === "V1" || extraTracks.has(track as "V2" | "V3") || clips.some((clip) => clip.track === track)),
        [extraTracks, clips],
    );
    const trackRows: ("V1" | "V2" | "V3" | "A1")[] = [...shownVideoTracks, "A1"];
    const visibleVideoTracks = useMemo(
        () => shownVideoTracks.filter((track) => !hiddenTracks.has(track)),
        [hiddenTracks, shownVideoTracks],
    );
    const clipAt = (frame: number) => {
        for (const track of visibleVideoTracks) {
            const clip = clipsRef.current.find((item) => item.track === track && item.start <= frame && frame < item.start + item.duration);
            if (clip) return clip;
        }
        return null;
    };
    const activeClip = useMemo(
        () => clipAt(playhead),
        [clips, playhead, visibleVideoTracks],
    );
    const activeItem = activeClip ? itemById.get(activeClip.itemId) ?? null : null;
    const editable = mode === "rough";

    useEffect(() => {
        if (mode !== "review" || !selectedItemId) return;
        const selected = itemById.get(selectedItemId);
        if (!selected || selected.kind !== "file") return;
        const clipsNow = clipsRef.current;
        const active = clipsNow.find((clip) => clip.track === "V1" && clip.start <= playheadRef.current && playheadRef.current < clip.start + clip.duration);
        const activeClipItem = active ? itemById.get(active.itemId) : null;
        const target = activeClipItem && activeClipItem.shot === selected.shot ? active : clipsNow.find((clip) => itemById.get(clip.itemId)?.shot === selected.shot);
        if (!target) return;
        const targetItem = itemById.get(target.itemId);
        if (targetItem?.id === selected.id) return;
        setClips((previous) => previous.map((clip) => (clip.id === target.id ? { ...clip, itemId: selected.id } : clip)));
        if (!active || active.id !== target.id) setPlayhead(target.start);
    }, [selectedItemId, mode, itemById]);

    useEffect(() => {
        if (mode === "review" && activeClip) onActiveItemChange?.(activeClip.itemId);
    }, [mode, activeClip?.itemId, onActiveItemChange]);
    const timelineWidth = Math.max(900, totalFrames * pxPerFrame + 240);
    const selectedClip = clips.find((clip) => clip.id === selectedClipId) ?? null;

    useEffect(() => {
        onSelectClip?.(selectedClip);
    }, [selectedClip, onSelectClip]);

    useEffect(() => {
        if (!active) setPlaying(false);
    }, [active]);

    useEffect(() => {
        onClipsChange?.();
    }, [clips]);

    useEffect(() => {
        setPlaying(false);
    }, [mode]);

    useEffect(() => {
        const video = programVideo.current;
        if (!video) return;
        if (!activeItem || activeItem.importKind !== "video" || !activeItem.url) {
            video.pause();
            video.removeAttribute("src");
            return;
        }
        if (video.getAttribute("src") !== activeItem.url) video.src = activeItem.url;
        const seek = () => {
            const clip = activeClip;
            if (!clip) return;
            const target = (clip.inPoint + Math.max(0, playheadRef.current - clip.start)) / EDITOR_FPS;
            video.currentTime = Math.max(0, Math.min(target, video.duration || target));
            if (playingRef.current) void video.play().catch(() => {});
        };
        if (video.readyState >= 1) seek();
        else video.addEventListener("loadedmetadata", seek, { once: true });
        return () => video.removeEventListener("loadedmetadata", seek);
    }, [activeItem?.id, activeClip?.id]);

    useEffect(() => {
        if (!playing) {
            programVideo.current?.pause();
            return;
        }
        let raf = 0;
        let last = performance.now();
        const tick = () => {
            const now = performance.now();
            const video = programVideo.current;
            const clip = activeClip;
            let next = playheadRef.current;
            if (clip && video && video.readyState >= 2 && !video.paused) {
                next = clip.start + (video.currentTime * EDITOR_FPS - clip.inPoint);
                if (next >= clip.start + clip.duration) {
                    const following = clipsRef.current
                        .filter((item) => visibleVideoTracks.includes(item.track as "V1" | "V2" | "V3") && item.start >= clip.start + clip.duration)
                        .sort((a, b) => a.start - b.start)[0];
                    if (following) {
                        setPlayhead(following.start);
                        raf = requestAnimationFrame(tick);
                        return;
                    }
                    setPlayhead(clip.start + clip.duration);
                    setPlaying(false);
                    return;
                }
            } else {
                next += ((now - last) / 1000) * EDITOR_FPS;
            }
            last = now;
            if (next >= totalFramesRef.current) {
                setPlayhead(totalFramesRef.current);
                setPlaying(false);
                return;
            }
            setPlayhead(Math.max(0, next));
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [playing, activeClip]);

    const seek = (frame: number) => {
        const next = Math.max(0, Math.min(frame, totalFramesRef.current));
        setPlaying(false);
        setPlayhead(next);
        const clip = clipAt(next);
        const video = programVideo.current;
        const item = clip ? itemById.get(clip.itemId) : null;
        if (clip && video && item?.importKind === "video" && item.url && video.getAttribute("src") === item.url) {
            const target = (clip.inPoint + Math.max(0, next - clip.start)) / EDITOR_FPS;
            video.currentTime = Math.max(0, Math.min(target, video.duration || target));
        }
    };

    useImperativeHandle(ref, () => ({
        seekSeconds: (seconds: number) => seek(seconds * EDITOR_FPS),
        getTime: () => playheadRef.current / EDITOR_FPS,
        getClips: () => clipsRef.current,
        getPlayhead: () => playheadRef.current,
        setState: (nextClips: TimelineClip[], nextPlayhead: number) => {
            setClips(nextClips);
            setExtraTracks((previous) => {
                const next = new Set(previous);
                for (const clip of nextClips) {
                    if (clip.track === "V2" || clip.track === "V3") next.add(clip.track);
                }
                return next;
            });
            setSelectedClipId("");
            setPlayhead(nextPlayhead);
            setPlaying(false);
        },
        getHiddenTracks: () => [...hiddenTracksRef.current],
        setHiddenTracks: (tracks: string[]) => setHiddenTracks(new Set(tracks)),
    }), []);

    const step = (delta: number) => {
        seek(playheadRef.current + delta);
    };

    const toggle = () => {
        if (!clips.length) {
            message.info(t("editor.messages.addTimelineFirst"));
            return;
        }
        if (playing) {
            setPlaying(false);
            return;
        }
        if (playheadRef.current >= totalFrames) seek(0);
        const next = clips
            .filter((clip) => visibleVideoTracks.includes(clip.track as "V1" | "V2" | "V3") && clip.start + clip.duration > playheadRef.current)
            .sort((a, b) => a.start - b.start)[0];
        if (!activeClip && next) setPlayhead(next.start);
        setPlaying(true);
    };

    const addSelected = async () => {
        if (!sourceItem || sourceItem.kind !== "file" || !sourceItem.url) {
            message.info(t("editor.messages.selectMediaVersion"));
            return;
        }
        const kind = sourceItem.importKind === "audio" ? "audio" : sourceItem.importKind === "image" ? null : "video";
        const seconds = kind ? await readMediaDuration(sourceItem.url, kind) : 5;
        const frames = Math.max(1, Math.round(seconds * EDITOR_FPS));
        const track: "V1" | "A1" = sourceItem.importKind === "audio" ? "A1" : "V1";
        const start = clipsRef.current.filter((clip) => clip.track === track).reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
        const clip: TimelineClip = { id: nanoid(), itemId: sourceItem.id, track, start, duration: frames, inPoint: 0, label: sourceItem.title, sourcePath: sourceItem.sourcePath };
        setClips((previous) => [...previous, clip]);
        setSelectedClipId(clip.id);
        message.success(t("editor.messages.addedTo", { track }));
    };

    const split = () => {
        if (!selectedClip) {
            message.info(t("editor.messages.selectClip"));
            return;
        }
        const at = Math.round(playheadRef.current);
        if (at <= selectedClip.start || at >= selectedClip.start + selectedClip.duration) {
            message.info(t("editor.messages.playheadOutside"));
            return;
        }
        const leftDuration = at - selectedClip.start;
        const right: TimelineClip = {
            ...selectedClip,
            id: nanoid(),
            start: at,
            duration: selectedClip.duration - leftDuration,
            inPoint: selectedClip.inPoint + leftDuration,
        };
        setClips((previous) => previous.map((clip) => (clip.id === selectedClip.id ? { ...clip, duration: leftDuration } : clip)).concat(right));
        setSelectedClipId(right.id);
    };

    const remove = () => {
        if (!selectedClipId) return;
        setClips((previous) => previous.filter((clip) => clip.id !== selectedClipId));
        setSelectedClipId("");
    };

    const snapFrame = (value: number, excludeId?: string) => {
        const threshold = 6 / Math.max(0.5, pxRef.current);
        const candidates = [0, Math.round(playheadRef.current), ...clipsRef.current.filter((clip) => clip.id !== excludeId).flatMap((clip) => [clip.start, clip.start + clip.duration])];
        let best = Math.round(value);
        let distance = threshold;
        for (const candidate of candidates) {
            const diff = Math.abs(candidate - value);
            if (diff < distance) {
                distance = diff;
                best = candidate;
            }
        }
        return best;
    };

    const beginClipDrag = (event: ReactPointerEvent, clip: TimelineClip, mode: "move" | "trim-l" | "trim-r") => {
        event.preventDefault();
        event.stopPropagation();
        setSelectedClipId(clip.id);
        const startX = event.clientX;
        const origin = { ...clip };
        const move = (moveEvent: PointerEvent) => {
            const delta = Math.round((moveEvent.clientX - startX) / pxRef.current);
            if (mode === "move") {
                const nextStart = Math.max(0, snapFrame(origin.start + delta, clip.id));
                setClips((previous) => previous.map((item) => (item.id === clip.id ? { ...item, start: nextStart } : item)));
                return;
            }
            if (mode === "trim-l") {
                const minStart = Math.max(0, origin.start - origin.inPoint);
                const maxStart = origin.start + origin.duration - 1;
                const nextStart = Math.min(maxStart, Math.max(minStart, snapFrame(origin.start + delta, clip.id)));
                const shift = nextStart - origin.start;
                setClips((previous) =>
                    previous.map((item) => (item.id === clip.id ? { ...item, start: nextStart, inPoint: origin.inPoint + shift, duration: origin.duration - shift } : item)),
                );
                return;
            }
            const end = Math.max(origin.start + 1, snapFrame(origin.start + origin.duration + delta, clip.id));
            setClips((previous) => previous.map((item) => (item.id === clip.id ? { ...item, duration: end - origin.start } : item)));
        };
        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    };

    const beginScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        const element = event.currentTarget;
        const update = (clientX: number) => {
            const rect = element.getBoundingClientRect();
            seek((clientX - rect.left) / pxRef.current);
        };
        update(event.clientX);
        const move = (moveEvent: PointerEvent) => update(moveEvent.clientX);
        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    };

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!active || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
            if (mode === "review" && (event.key === "n" || event.key === "p")) {
                event.preventDefault();
                const clip = activeClip;
                const current = clip ? itemById.get(clip.itemId) : null;
                if (current) {
                    const versions = items.filter((item) => item.kind === "file" && item.shot === current.shot).sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
                    const index = versions.findIndex((item) => item.id === current.id);
                    if (index >= 0) {
                        const next = versions[Math.max(0, Math.min(versions.length - 1, index + (event.key === "n" ? 1 : -1)))];
                        if (next) onSelectItem(next.id);
                    }
                }
                return;
            }
            if (event.code === "Space") {
                event.preventDefault();
                toggle();
            } else if (editable && (event.key === "s" || event.key === "S")) {
                event.preventDefault();
                split();
            } else if (editable && (event.key === "Delete" || event.key === "Backspace")) {
                event.preventDefault();
                remove();
            } else if (event.key === "ArrowLeft") {
                event.preventDefault();
                step(-1);
            } else if (event.key === "ArrowRight") {
                event.preventDefault();
                step(1);
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [active, playing, selectedClipId, selectedClip, clips, mode, activeClip, items, itemById, editable, onSelectItem]);

    const secondWidth = pxPerFrame * EDITOR_FPS;
    const labelEvery = secondWidth >= 100 ? 1 : secondWidth >= 50 ? 2 : 5;
    const labels = Array.from({ length: Math.ceil(totalFrames / EDITOR_FPS / labelEvery) + 1 }, (_, index) => index * labelEvery);
    const isDark = theme === "dark";
    const gridStyle = {
        backgroundImage: `repeating-linear-gradient(to right, ${isDark ? "rgba(255,255,255,.16)" : "rgba(0,0,0,.12)"} 0 1px, transparent 1px ${secondWidth}px), repeating-linear-gradient(to right, ${isDark ? "rgba(255,255,255,.06)" : "rgba(0,0,0,.05)"} 0 1px, transparent 1px ${Math.max(4, pxPerFrame * 5)}px)`,
    };

    return (
        <div className="flex min-h-0 flex-1 select-none flex-col bg-background dark:bg-black">
            <div className="flex min-h-0 flex-1">
                {mode === "rough" ? (
                    <>
                <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-stone-200 bg-stone-100 px-3 text-[11px] text-stone-500 dark:border-stone-800 dark:bg-stone-950 dark:text-stone-400">
                        <span className="rounded border border-stone-300 px-1.5 text-stone-600 dark:border-stone-700 dark:text-stone-300">{t("editor.rough.source")}</span>
                        <span className="min-w-0 flex-1 truncate text-stone-800 dark:text-stone-200">{sourceItem ? (sourceItem.kind === "placeholder" ? `${t("editor.rough.notUploaded")} · ${sourceItem.shot}` : sourceItem.title) : t("editor.noVersion")}</span>
                        <Button size="small" type="text" disabled={!sourceItem || sourceItem.kind !== "file" || !sourceItem.url} onClick={() => void addSelected()}>
                            {t("editor.rough.addToV1")}
                        </Button>
                    </div>
                    <div className="relative min-h-0 flex-1 bg-stone-100 dark:bg-black">
                        {sourceItem?.kind === "file" && sourceItem.importKind === "video" && sourceItem.url ? (
                            <video key={sourceItem.id} src={sourceItem.url} controls className="h-full w-full bg-black object-contain" />
                        ) : sourceItem?.kind === "file" && sourceItem.importKind === "image" && sourceItem.url ? (
                            <img src={sourceItem.url} alt={sourceItem.title} className="h-full w-full bg-black object-contain" />
                        ) : sourceItem?.kind === "placeholder" ? (
                            <div className="flex h-full flex-col items-center justify-center gap-1 text-sm text-stone-500">
                                <span>{t("editor.rough.notUploaded")}</span>
                                <span className="text-xs text-stone-600">{sourceItem.shot}</span>
                            </div>
                        ) : (
                            <div className="flex h-full items-center justify-center text-sm text-stone-600">{t("editor.rough.selectInMedia")}</div>
                        )}
                    </div>
                </div>
                <div className="w-px shrink-0 bg-stone-800" />
                    </>
                ) : null}
                <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-stone-200 bg-stone-100 px-3 text-[11px] text-stone-500 dark:border-stone-800 dark:bg-stone-950 dark:text-stone-400">
                        <span className="rounded border border-amber-700 bg-amber-950/40 px-1.5 text-amber-300">{mode === "review" ? t("editor.rough.review") : t("editor.rough.program")}</span>
                        <span className="min-w-0 flex-1 truncate text-stone-800 dark:text-stone-200">{activeItem ? (activeItem.kind === "placeholder" ? `${t("editor.rough.notUploaded")} · ${activeItem.shot}` : activeItem.title) : t("editor.rough.timelineEmpty")}</span>
                        <span className="shrink-0 tabular-nums text-stone-500 dark:text-stone-400">{formatTimecode(playhead / EDITOR_FPS)}</span>
                    </div>
                    <div className="relative min-h-0 flex-1 bg-stone-100 dark:bg-black">
                        {activeItem?.kind === "placeholder" ? (
                            <div className="flex h-full flex-col items-center justify-center gap-1 text-sm text-stone-500">
                                <span>{t("editor.rough.notUploaded")}</span>
                                <span className="text-xs text-stone-600">{activeItem.shot}</span>
                            </div>
                        ) : activeItem?.importKind === "video" && activeItem.url ? (
                            <video ref={programVideo} src={activeItem.url} playsInline className="h-full w-full bg-black object-contain" />
                        ) : activeItem?.importKind === "image" && activeItem.url ? (
                            <img src={activeItem.url} alt={activeItem.title} className="h-full w-full bg-black object-contain" />
                        ) : (
                            <div className="flex h-full items-center justify-center text-sm text-stone-600">{t("editor.rough.previewHint")}</div>
                        )}
                    </div>
                </div>
            </div>

            <div className="flex h-12 shrink-0 items-center gap-2 border-t border-stone-200 bg-stone-100 px-3 text-xs text-stone-500 dark:border-stone-800 dark:bg-stone-950 dark:text-stone-400">
                <button type="button" className="grid size-7 place-items-center rounded hover:bg-black/5 dark:hover:bg-white/10" onClick={() => step(-1)} title={t("editor.rough.prevFrame")}>
                    <SkipBack className="size-3.5" />
                </button>
                <button type="button" className="grid size-8 place-items-center rounded hover:bg-black/5 dark:hover:bg-white/10" onClick={toggle} title={playing ? t("editor.rough.pause") : t("editor.rough.play")}>
                    {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
                </button>
                <button type="button" className="grid size-7 place-items-center rounded hover:bg-black/5 dark:hover:bg-white/10" onClick={() => step(1)} title={t("editor.rough.nextFrame")}>
                    <SkipForward className="size-3.5" />
                </button>
                <input
                    type="range"
                    min={0}
                    max={totalFrames}
                    step={1 / EDITOR_FPS}
                    value={Math.min(playhead, totalFrames)}
                    onChange={(event) => seek(Number(event.target.value))}
                    className="min-w-0 flex-1 accent-amber-500"
                />
                <span className="shrink-0 tabular-nums text-stone-700 dark:text-stone-300">{formatTimecode(playhead / EDITOR_FPS)}</span>
                <span className="shrink-0 text-stone-400 dark:text-stone-600">/ {formatTimecode(totalFrames / EDITOR_FPS)}</span>
            </div>

            <div className="flex h-72 shrink-0 flex-col border-t border-stone-200 bg-stone-100 dark:border-stone-800 dark:bg-stone-950">
                <div className="flex h-9 shrink-0 items-center gap-1 border-b border-stone-200 px-2 text-[11px] text-stone-500 dark:border-stone-800 dark:text-stone-400">
                    {editable ? (
                        <>
                            <button type="button" className="flex items-center gap-1 rounded px-1.5 py-1 hover:bg-black/5 dark:hover:bg-white/10" onClick={split}>
                                <Scissors className="size-3.5" /> {t("editor.rough.split")}
                            </button>
                            <button type="button" className="flex items-center gap-1 rounded px-1.5 py-1 hover:bg-black/5 dark:hover:bg-white/10" onClick={remove}>
                                <Trash2 className="size-3.5" /> {t("editor.rough.delete")}
                            </button>
                            <span className="ml-2 text-stone-500 dark:text-stone-600">{t("editor.rough.dragHint")}</span>
                        </>
                    ) : (
                        <span className="ml-2 text-stone-500 dark:text-stone-600">{t("editor.rough.reviewHint")}</span>
                    )}
                    {building ? (
                        <div className="flex items-center gap-2 text-amber-500">
                            <span>{t("editor.rough.building")} {buildProgress.done}/{buildProgress.total}</span>
                            <div className="h-1 w-24 overflow-hidden rounded bg-stone-200 dark:bg-stone-800">
                                <div className="h-full bg-amber-500 transition-[width]" style={{ width: `${buildProgress.total ? (buildProgress.done / buildProgress.total) * 100 : 0}%` }} />
                            </div>
                        </div>
                    ) : null}
                    <button
                        type="button"
                        className="grid size-6 place-items-center rounded hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10"
                        title={t("editor.rough.addTrack")}
                        disabled={shownVideoTracks.includes("V2") && shownVideoTracks.includes("V3")}
                        onClick={() => setExtraTracks((previous) => {
                            const next = new Set(previous);
                            if (!shownVideoTracks.includes("V2")) next.add("V2");
                            else if (!shownVideoTracks.includes("V3")) next.add("V3");
                            return next;
                        })}
                    >
                        <Plus className="size-3.5" />
                    </button>
                    <button type="button" className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10" title={t("editor.rough.exportXml")} disabled={!clips.length} onClick={onExportXml}>
                        <Download className="size-3.5" /> XML
                    </button>
                    <span className="ml-auto">{t("editor.rough.zoom")}</span>
                    <button type="button" className="grid size-6 place-items-center rounded hover:bg-black/5 dark:hover:bg-white/10" onClick={() => setPxPerFrame((value) => Math.max(0.5, value - 0.5))}>
                        <ZoomOut className="size-3.5" />
                    </button>
                    <span className="w-8 text-center tabular-nums">{pxPerFrame.toFixed(1)}</span>
                    <button type="button" className="grid size-6 place-items-center rounded hover:bg-black/5 dark:hover:bg-white/10" onClick={() => setPxPerFrame((value) => Math.min(8, value + 0.5))}>
                        <ZoomIn className="size-3.5" />
                    </button>
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                    <div className="relative flex" style={{ width: timelineWidth + 96 }}>
                        <div className="w-24 shrink-0">
                            <div className="h-6 border-b border-stone-200 dark:border-stone-800" />
                            {trackRows.map((track) => {
                                const hidden = hiddenTracks.has(track);
                                const audio = track === "A1";
                                const label = trackLabels?.[track];
                                return (
                                    <div key={track} className={cn("flex h-10 items-center gap-1 border-b border-stone-200 px-1 text-[10px] text-stone-500 dark:border-stone-800 dark:text-stone-400", hidden && "opacity-50")}>
                                        <span className="grid size-4 shrink-0 place-items-center rounded bg-stone-200 text-[9px] text-stone-600 dark:bg-stone-800 dark:text-stone-300">{audio ? "A" : "V"}</span>
                                        <span className="min-w-0 flex-1 truncate" title={label ? `${track} · ${label}` : track}>{track}{label ? ` · ${label}` : ""}</span>
                                        <button
                                            type="button"
                                            className="grid size-5 shrink-0 place-items-center rounded hover:bg-black/5 dark:hover:bg-white/10"
                                            title={hidden ? t("editor.rough.showTrack") : t("editor.rough.hideTrack")}
                                            onClick={() => setHiddenTracks((previous) => {
                                                const next = new Set(previous);
                                                if (next.has(track)) next.delete(track);
                                                else next.add(track);
                                                return next;
                                            })}
                                        >
                                            {hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                        <div className="relative min-w-0 flex-1" style={{ width: timelineWidth }}>
                            <div className="relative h-6 cursor-ew-resize border-b border-stone-200 dark:border-stone-800" style={gridStyle} onPointerDown={beginScrub}>
                                {labels.map((second) => (
                                    <span key={second} className="absolute top-0.5 -translate-x-1/2 text-[10px] text-stone-500" style={{ left: second * secondWidth }}>
                                        {formatTimecode(second).slice(0, 8)}
                                    </span>
                                ))}
                            </div>
                            {trackRows.map((track) => {
                                const hidden = hiddenTracks.has(track);
                                const audio = track === "A1";
                                return (
                                    <div key={track} className={cn("relative h-10 border-b border-stone-200 dark:border-stone-800", hidden && "opacity-40")} style={gridStyle}>
                                        {clips.filter((clip) => clip.track === track).map((clip) => {
                                            const item = itemById.get(clip.itemId);
                                            return <ClipView key={clip.id} clip={clip} item={item} selected={selectedClipId === clip.id} editable={editable} pxPerFrame={pxPerFrame} onSelect={() => setSelectedClipId(clip.id)} onPick={() => { setPlaying(false); setPlayhead(clip.start); }} onLoad={() => { setSelectedClipId(clip.id); onSelectItem(clip.itemId); }} onReplace={() => onRequestReplace?.(clip.itemId)} onDrag={beginClipDrag} audio={audio} />;
                                        })}
                                        {audio && !clips.some((clip) => clip.track === "A1") ? <span className="absolute left-2 top-3 text-[10px] text-stone-500 dark:text-stone-600">{t("editor.rough.audioTrack")}</span> : null}
                                    </div>
                                );
                            })}
                            <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-amber-500" style={{ left: playhead * pxPerFrame }}>
                                <span className="absolute -top-0.5 left-1/2 size-2 -translate-x-1/2 rotate-45 rounded-sm bg-amber-500" />
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
});

function ClipView({
    clip,
    item,
    selected,
    editable,
    pxPerFrame,
    onSelect,
    onPick,
    onLoad,
    onReplace,
    onDrag,
    audio,
}: {
    clip: TimelineClip;
    item?: ReviewItem;
    selected: boolean;
    editable: boolean;
    pxPerFrame: number;
    onSelect: () => void;
    onPick: () => void;
    onLoad: () => void;
    onReplace?: () => void;
    onDrag: (event: ReactPointerEvent, clip: TimelineClip, mode: "move" | "trim-l" | "trim-r") => void;
    audio?: boolean;
}) {
    const { t } = useTranslation();
    const placeholder = item?.kind === "placeholder";
    const missing = !item && !placeholder;
    const colorClass = !placeholder && !audio && !missing ? clipColorClass(clip.color) : undefined;
    return (
        <div
            role="button"
            tabIndex={0}
            className={cn(
                "absolute top-1 bottom-1 overflow-hidden rounded border text-[10px]",
                placeholder ? "border-dashed border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200" : missing ? "border-dashed border-stone-400 bg-stone-100 text-stone-500 dark:border-stone-600 dark:bg-stone-900 dark:text-stone-400" : audio ? "border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-700 dark:bg-violet-950/60 dark:text-violet-200" : colorClass ?? "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200",
                selected && "outline outline-2 outline-amber-500",
            )}
            style={{ left: clip.start * pxPerFrame, width: Math.max(2, clip.duration * pxPerFrame) }}
            onPointerDown={(event) => {
                event.preventDefault();
                onSelect();
                if (!editable) {
                    event.stopPropagation();
                    onPick();
                    return;
                }
                onDrag(event, clip, "move");
            }}
            onDoubleClick={(event) => {
                event.stopPropagation();
                onSelect();
                onLoad();
            }}
            onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onSelect();
                onLoad();
                onReplace?.();
            }}
            onKeyDown={(event) => {
                if (event.key === "Enter") onSelect();
            }}
        >
            <span className="absolute left-1 top-0.5 z-10 max-w-[calc(100%-8px)] truncate text-stone-800 dark:text-stone-100">{placeholder ? t("editor.rough.clipNotUploaded", { shot: item?.shot ?? "" }) : missing ? `${t("editor.rough.clipMissing")} · ${clip.label || clip.itemId}` : item?.title || clip.label || clip.itemId}</span>
            {!audio && !placeholder && item?.url ? <Waveform url={item.url} /> : null}
            {editable ? (
                <>
                    <button type="button" className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-ew-resize bg-amber-500/40" onPointerDown={(event) => { event.stopPropagation(); onSelect(); onDrag(event, clip, "trim-l"); }} />
                    <button type="button" className="absolute inset-y-0 right-0 z-20 w-1.5 cursor-ew-resize bg-amber-500/40" onPointerDown={(event) => { event.stopPropagation(); onSelect(); onDrag(event, clip, "trim-r"); }} />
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
        <svg className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 opacity-40" viewBox="0 0 140 40" preserveAspectRatio="none">
            {peaks.map((peak, index) => (
                <rect key={index} x={index} y={20 - peak * 18} width={0.7} height={peak * 36} fill="currentColor" />
            ))}
        </svg>
    );
}
