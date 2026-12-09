import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { App, Button, InputNumber, Modal } from "antd";
import { Download, Eye, EyeOff, MoveHorizontal, Pause, Play, Plus, Redo2, Scissors, SkipBack, SkipForward, Trash2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { nanoid } from "nanoid";

import { cn } from "@/lib/utils";
import { useThemeStore } from "@/stores/use-theme-store";

import { EDITOR_FPS, formatTimecode, readMediaDuration } from "./utils";
import { clipColorClass } from "./clip-colors";
import { clipsAfter, clipsBefore, clipsInRange, moveClipGroup, shiftClipsAfter } from "./timeline-selection";
import type { ReviewItem, TimelineClip, TimelineSpec } from "./types";

const peakCache = new Map<string, number[]>();
const videoTrackOrder: Exclude<TimelineClip["track"], "A1">[] = ["V1", "V2", "V3"];

export type RoughCutHandle = {
    seekSeconds: (seconds: number) => void;
    getTime: () => number;
    getClips: () => TimelineClip[];
    getPlayhead: () => number;
    setState: (clips: TimelineClip[], playhead: number) => void;
    getHiddenTracks: () => string[];
    setHiddenTracks: (tracks: string[]) => void;
    getInOut: () => { in: number | null; out: number | null };
    setInOut: (inFrame: number | null, outFrame: number | null) => void;
    getSelection: () => string[];
    selectAll: () => number;
    selectBefore: () => number;
    selectAfter: () => number;
    insertGap: (seconds: number) => number;
    selectClips: (ids: string[], additive?: boolean) => number;
    selectClipsAt: (seconds: number, track?: string, additive?: boolean) => number;
    moveClips: (ids: string[], opts: { toSeconds?: number; offsetSeconds?: number; track?: string }) => number;
    trimClip: (id: string | undefined, opts: { inPointSeconds?: number; durationSeconds?: number }) => { clipId: string; start: number; duration: number; inPoint: number };
    splitAtPlayhead: () => string;
    deleteClips: (ids: string[]) => number;
    insertMedia: (itemId: string, opts: { atSeconds?: number; track?: string }) => Promise<{ clipId: string; track: string; start: number; duration: number }>;
    undo: () => boolean;
    redo: () => boolean;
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
    const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(() => new Set());
    const [primaryClipId, setPrimaryClipId] = useState("");
    const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
    const [gapOpen, setGapOpen] = useState(false);
    const [gapSeconds, setGapSeconds] = useState(1);
    const [inFrame, setInFrame] = useState<number | null>(null);
    const [outFrame, setOutFrame] = useState<number | null>(null);
    const [historyVersion, setHistoryVersion] = useState(0);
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
    const pastRef = useRef<TimelineClip[][]>([]);
    const futureRef = useRef<TimelineClip[][]>([]);
    const playingRef = useRef(playing);
    const pxRef = useRef(pxPerFrame);
    const totalFramesRef = useRef(0);
    const programVideo = useRef<HTMLVideoElement>(null);
    const programFrameRef = useRef<HTMLCanvasElement>(null);
    const preloadVideoRef = useRef<HTMLVideoElement>(null);
    const lanesRef = useRef<HTMLDivElement>(null);
    const [frameHold, setFrameHold] = useState(false);
    const lastProgramClipIdRef = useRef("");
    const pendingVideoSeekRef = useRef<number | null>(null);
    const videoSeekTimerRef = useRef(0);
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
            clearHistory();
            setClips((previous) => [...previous.filter((clip) => clip.track !== targetTrack), ...built]);
            if (targetTrack !== "V1") {
                setExtraTracks((previous) => new Set([...previous, targetTrack]));
            }
            setHiddenTracks((previous) => {
                const next = new Set(previous);
                next.delete(targetTrack);
                return next;
            });
            selectOnly(built[0]?.id ?? "");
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
        commitClips((previous) => previous.map((clip) => (clip.id === target.id ? { ...clip, itemId: selected.id } : clip)));
        if (!active || active.id !== target.id) setPlayhead(target.start);
    }, [selectedItemId, mode, itemById]);

    useEffect(() => {
        if (mode === "review" && activeClip) onActiveItemChange?.(activeClip.itemId);
    }, [mode, activeClip?.itemId, onActiveItemChange]);
    const timelineWidth = Math.max(900, totalFrames * pxPerFrame + 240);
    const selectedClip = clips.find((clip) => clip.id === primaryClipId) ?? null;

    const selectOnly = (id: string) => {
        setSelectedClipIds(new Set(id ? [id] : []));
        setPrimaryClipId(id);
    };

    const selectClip = (id: string, additive: boolean) => {
        if (!additive) {
            selectOnly(id);
            return;
        }
        setSelectedClipIds((previous) => {
            const next = new Set(previous);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
        setPrimaryClipId(id);
    };

    const clearSelection = () => {
        setSelectedClipIds(new Set());
        setPrimaryClipId("");
    };

    const pushHistory = () => {
        pastRef.current = [...pastRef.current, clipsRef.current.map((clip) => ({ ...clip }))].slice(-3);
        futureRef.current = [];
        setHistoryVersion((value) => value + 1);
    };

    const commitClips = (update: TimelineClip[] | ((previous: TimelineClip[]) => TimelineClip[])) => {
        pushHistory();
        setClips(update);
    };

    const clearHistory = () => {
        pastRef.current = [];
        futureRef.current = [];
        setHistoryVersion((value) => value + 1);
    };

    const undo = () => {
        const previous = pastRef.current[pastRef.current.length - 1];
        if (!previous) return;
        futureRef.current = [...futureRef.current, clipsRef.current.map((clip) => ({ ...clip }))].slice(-3);
        pastRef.current = pastRef.current.slice(0, -1);
        setClips(previous);
        selectOnly(previous[0]?.id ?? "");
        setHistoryVersion((value) => value + 1);
    };

    const redo = () => {
        const next = futureRef.current[futureRef.current.length - 1];
        if (!next) return;
        pastRef.current = [...pastRef.current, clipsRef.current.map((clip) => ({ ...clip }))].slice(-3);
        futureRef.current = futureRef.current.slice(0, -1);
        setClips(next);
        selectOnly(next[0]?.id ?? "");
        setHistoryVersion((value) => value + 1);
    };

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
            lastProgramClipIdRef.current = "";
            setFrameHold(false);
            return;
        }
        let revealTimer = 0;
        const reveal = () => setFrameHold(false);
        const clipChanged = Boolean(activeClip && lastProgramClipIdRef.current && lastProgramClipIdRef.current !== activeClip.id);
        lastProgramClipIdRef.current = activeClip?.id ?? "";
        if (clipChanged) {
            pendingVideoSeekRef.current = null;
            if (videoSeekTimerRef.current) {
                window.clearTimeout(videoSeekTimerRef.current);
                videoSeekTimerRef.current = 0;
            }
        }
        if (clipChanged || video.getAttribute("src") !== activeItem.url) {
            const canvas = programFrameRef.current;
            if (canvas && video.videoWidth && video.videoHeight) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                canvas.getContext("2d")?.drawImage(video, 0, 0);
                setFrameHold(true);
            }
            if (video.getAttribute("src") !== activeItem.url) {
                pendingVideoSeekRef.current = null;
                if (videoSeekTimerRef.current) {
                    window.clearTimeout(videoSeekTimerRef.current);
                    videoSeekTimerRef.current = 0;
                }
                video.src = activeItem.url;
            }
        }
        const seek = () => {
            const clip = activeClip;
            if (!clip) return;
            const target = (clip.inPoint + Math.max(0, playheadRef.current - clip.start)) / EDITOR_FPS;
            const clamped = Math.max(0, Math.min(target, video.duration || target));
            video.currentTime = clamped;
            if (clamped <= 0.1) {
                if (video.readyState >= 2) reveal();
                else video.addEventListener("loadeddata", reveal, { once: true });
            }
            if (playingRef.current) void video.play().catch(() => {});
            revealTimer = window.setTimeout(reveal, 600);
        };
        video.addEventListener("seeked", reveal, { once: true });
        if (video.readyState >= 1) seek();
        else video.addEventListener("loadedmetadata", seek, { once: true });
        return () => {
            video.removeEventListener("loadedmetadata", seek);
            video.removeEventListener("seeked", reveal);
            video.removeEventListener("loadeddata", reveal);
            if (revealTimer) window.clearTimeout(revealTimer);
        };
    }, [activeItem?.id, activeClip?.id]);

    useEffect(() => {
        if (activeItem?.importKind !== "video") setFrameHold(false);
    }, [activeItem?.id, activeItem?.importKind]);

    useEffect(() => {
        const preload = preloadVideoRef.current;
        if (!preload) return;
        if (!playing || !activeClip) {
            preload.removeAttribute("src");
            return;
        }
        const currentItem = itemById.get(activeClip.itemId);
        const next = clipsRef.current
            .filter((clip) => clip.id !== activeClip.id && clip.start >= activeClip.start + activeClip.duration && visibleVideoTracks.includes(clip.track as "V1" | "V2" | "V3"))
            .sort((a, b) => a.start - b.start)[0];
        const nextItem = next ? itemById.get(next.itemId) : null;
        if (nextItem?.importKind === "video" && nextItem.url && nextItem.url !== currentItem?.url) {
            preload.src = nextItem.url;
            preload.load();
        } else {
            preload.removeAttribute("src");
        }
    }, [activeClip?.id, playing, itemById, visibleVideoTracks]);

    useEffect(() => {
        if (!playing) {
            programVideo.current?.pause();
            return;
        }
        if (pendingVideoSeekRef.current !== null) {
            pendingVideoSeekRef.current = null;
            if (videoSeekTimerRef.current) {
                window.clearTimeout(videoSeekTimerRef.current);
                videoSeekTimerRef.current = 0;
            }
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

    function flushVideoSeek() {
        if (videoSeekTimerRef.current) {
            window.clearTimeout(videoSeekTimerRef.current);
            videoSeekTimerRef.current = 0;
        }
        const video = programVideo.current;
        const target = pendingVideoSeekRef.current;
        if (!video || target === null) return;
        if (video.seeking) {
            videoSeekTimerRef.current = window.setTimeout(flushVideoSeek, 80);
            return;
        }
        pendingVideoSeekRef.current = null;
        video.currentTime = Math.max(0, Math.min(target, video.duration || target));
    }

    const scheduleVideoSeek = (target: number) => {
        pendingVideoSeekRef.current = target;
        if (!videoSeekTimerRef.current) videoSeekTimerRef.current = window.setTimeout(flushVideoSeek, 80);
    };

    const seek = (frame: number) => {
        const next = Math.max(0, Math.min(frame, totalFramesRef.current));
        setPlaying(false);
        setPlayhead(next);
        const clip = clipAt(next);
        const video = programVideo.current;
        const item = clip ? itemById.get(clip.itemId) : null;
        if (clip && video && item?.importKind === "video" && item.url && video.getAttribute("src") === item.url) {
            const target = (clip.inPoint + Math.max(0, next - clip.start)) / EDITOR_FPS;
            scheduleVideoSeek(Math.max(0, Math.min(target, video.duration || target)));
        }
    };

    useImperativeHandle(ref, () => ({
        seekSeconds: (seconds: number) => seek(seconds * EDITOR_FPS),
        getTime: () => playheadRef.current / EDITOR_FPS,
        getClips: () => clipsRef.current,
        getPlayhead: () => playheadRef.current,
        setState: (nextClips: TimelineClip[], nextPlayhead: number) => {
            clearHistory();
            setClips(nextClips);
            setExtraTracks((previous) => {
                const next = new Set(previous);
                for (const clip of nextClips) {
                    if (clip.track === "V2" || clip.track === "V3") next.add(clip.track);
                }
                return next;
            });
            clearSelection();
            setPlayhead(nextPlayhead);
            setPlaying(false);
        },
        getHiddenTracks: () => [...hiddenTracksRef.current],
        setHiddenTracks: (tracks: string[]) => setHiddenTracks(new Set(tracks)),
        getInOut: () => ({ in: inFrame, out: outFrame }),
        setInOut: (nextIn: number | null, nextOut: number | null) => {
            setInFrame(nextIn);
            setOutFrame(nextOut);
        },
        getSelection: () => [...selectedClipIds],
        selectAll: () => selectAll(),
        selectBefore: () => selectBefore(),
        selectAfter: () => selectAfter(),
        insertGap: (seconds: number) => insertGapBySeconds(seconds),
        selectClips: (ids, additive) => selectClips(ids, additive),
        selectClipsAt: (seconds, track, additive) => selectClipsAt(seconds, track, additive),
        moveClips: (ids, opts) => moveClips(ids, opts),
        trimClip: (id, opts) => trimClip(id, opts),
        splitAtPlayhead: () => splitAtPlayhead(),
        deleteClips: (ids) => deleteClips(ids),
        insertMedia: (itemId, opts) => insertMedia(itemId, opts),
        undo: () => {
            if (!pastRef.current.length) return false;
            undo();
            return true;
        },
        redo: () => {
            if (!futureRef.current.length) return false;
            redo();
            return true;
        },
    }), [inFrame, outFrame, selectedClipIds, primaryClipId, itemById]);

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
        commitClips((previous) => [...previous, clip]);
        selectOnly(clip.id);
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
        commitClips((previous) => previous.map((clip) => (clip.id === selectedClip.id ? { ...clip, duration: leftDuration } : clip)).concat(right));
        selectOnly(right.id);
    };

    const remove = () => {
        if (!selectedClipIds.size) return;
        commitClips((previous) => previous.filter((clip) => !selectedClipIds.has(clip.id)));
        clearSelection();
    };

    const markIn = () => {
        const frame = Math.round(playheadRef.current);
        setInFrame(frame);
        setOutFrame((previous) => (previous !== null && previous <= frame ? null : previous));
    };

    const markOut = () => {
        const frame = Math.round(playheadRef.current);
        if (inFrame !== null && frame <= inFrame) {
            message.warning(t("editor.rough.outAfterIn"));
            return;
        }
        setOutFrame(frame);
    };

    const clearInOut = () => {
        setInFrame(null);
        setOutFrame(null);
    };

    const selectAll = () => {
        const all = clipsRef.current;
        setSelectedClipIds(new Set(all.map((clip) => clip.id)));
        setPrimaryClipId(all[0]?.id ?? "");
        return all.length;
    };

    const selectBefore = () => {
        const hit = clipsBefore(clipsRef.current, playheadRef.current);
        setSelectedClipIds(new Set(hit.map((clip) => clip.id)));
        setPrimaryClipId(hit[0]?.id ?? "");
        return hit.length;
    };

    const selectAfter = () => {
        const hit = clipsAfter(clipsRef.current, playheadRef.current);
        setSelectedClipIds(new Set(hit.map((clip) => clip.id)));
        setPrimaryClipId(hit[0]?.id ?? "");
        return hit.length;
    };

    const insertGapBySeconds = (seconds: number) => {
        const frames = Math.max(1, Math.round(seconds * EDITOR_FPS));
        const at = Math.round(playheadRef.current);
        const shifted = clipsRef.current.filter((clip) => clip.start >= at).length;
        commitClips((previous) => shiftClipsAfter(previous, at, frames));
        return shifted;
    };

    const insertGap = () => {
        insertGapBySeconds(gapSeconds);
        setGapOpen(false);
    };

    const applySelection = (ids: string[], additive: boolean) => {
        const hit = clipsRef.current.filter((clip) => ids.includes(clip.id));
        if (additive) {
            setSelectedClipIds((previous) => new Set([...previous, ...hit.map((clip) => clip.id)]));
        } else {
            setSelectedClipIds(new Set(hit.map((clip) => clip.id)));
        }
        setPrimaryClipId(hit[0]?.id ?? "");
        return hit.length;
    };

    const selectClips = (ids: string[], additive = false) => applySelection(ids, additive);

    const selectClipsAt = (seconds: number, track?: string, additive = false) => {
        const at = Math.round(seconds * EDITOR_FPS);
        const hit = clipsRef.current.filter((clip) => (!track || clip.track === track) && clip.start <= at && at < clip.start + clip.duration);
        return applySelection(hit.map((clip) => clip.id), additive);
    };

    const moveClips = (ids: string[], opts: { toSeconds?: number; offsetSeconds?: number; track?: string }) => {
        const wanted = new Set(ids.length ? ids : [...selectedClipIds]);
        const targets = clipsRef.current.filter((clip) => wanted.has(clip.id));
        if (!targets.length) throw new Error("没有可移动的片段");
        const minStart = Math.min(...targets.map((clip) => clip.start));
        let delta = typeof opts.offsetSeconds === "number" ? Math.round(opts.offsetSeconds * EDITOR_FPS) : 0;
        if (typeof opts.toSeconds === "number") delta = Math.round(opts.toSeconds * EDITOR_FPS) - minStart;
        delta = Math.max(delta, -minStart);
        let trackMap: Map<string, TimelineClip["track"]> | null = null;
        if (opts.track) {
            const target = opts.track as TimelineClip["track"];
            const audioTargets = targets.filter((clip) => clip.track === "A1");
            if (target === "A1") {
                if (audioTargets.length !== targets.length) throw new Error("视频片段不能移动到音频轨 A1");
                trackMap = new Map(targets.map((clip) => [clip.id, "A1" as const]));
            } else {
                if (audioTargets.length) throw new Error("音频片段不能移动到视频轨");
                const primary = targets.find((clip) => clip.id === primaryClipId) ?? targets[0];
                const minOrigin = Math.min(...targets.map((clip) => videoTrackOrder.indexOf(clip.track as Exclude<TimelineClip["track"], "A1">)));
                const maxOrigin = Math.max(...targets.map((clip) => videoTrackOrder.indexOf(clip.track as Exclude<TimelineClip["track"], "A1">)));
                const requested = videoTrackOrder.indexOf(target as Exclude<TimelineClip["track"], "A1">) - videoTrackOrder.indexOf(primary.track as Exclude<TimelineClip["track"], "A1">);
                const rowDelta = Math.max(-minOrigin, Math.min(2 - maxOrigin, requested));
                trackMap = new Map(
                    targets.map((clip) => {
                        const row = Math.max(0, Math.min(2, videoTrackOrder.indexOf(clip.track as Exclude<TimelineClip["track"], "A1">) + rowDelta));
                        return [clip.id, videoTrackOrder[row] as TimelineClip["track"]];
                    }),
                );
                const revealed = [...trackMap.values()].filter((track) => track === "V2" || track === "V3");
                if (revealed.length) {
                    setExtraTracks((previous) => {
                        const next = new Set(previous);
                        revealed.forEach((track) => next.add(track as "V2" | "V3"));
                        return next;
                    });
                }
            }
        }
        commitClips((previous) =>
            previous.map((clip) => {
                if (!wanted.has(clip.id)) return clip;
                return { ...clip, start: clip.start + delta, track: trackMap?.get(clip.id) ?? clip.track };
            }),
        );
        return targets.length;
    };

    const trimClip = (id: string | undefined, opts: { inPointSeconds?: number; durationSeconds?: number }) => {
        const clip = clipsRef.current.find((item) => item.id === (id || primaryClipId));
        if (!clip) throw new Error("片段不存在");
        let next = { ...clip };
        if (typeof opts.inPointSeconds === "number") {
            const inPoint = Math.round(opts.inPointSeconds * EDITOR_FPS);
            if (inPoint < 0) throw new Error("inPoint 不能为负数");
            const shift = inPoint - clip.inPoint;
            if (clip.start + shift < 0) throw new Error("裁切后片段起点为负");
            if (clip.duration - shift < 1) throw new Error("入点超出片段长度");
            next = { ...next, start: clip.start + shift, inPoint, duration: clip.duration - shift };
        }
        if (typeof opts.durationSeconds === "number") {
            next = { ...next, duration: Math.max(1, Math.round(opts.durationSeconds * EDITOR_FPS)) };
        }
        commitClips((previous) => previous.map((item) => (item.id === clip.id ? next : item)));
        selectOnly(clip.id);
        return { clipId: clip.id, start: next.start / EDITOR_FPS, duration: next.duration / EDITOR_FPS, inPoint: next.inPoint / EDITOR_FPS };
    };

    const splitAtPlayhead = () => {
        const clip = clipsRef.current.find((item) => item.id === primaryClipId);
        if (!clip) throw new Error("请先选择要分割的片段");
        const at = Math.round(playheadRef.current);
        if (at <= clip.start || at >= clip.start + clip.duration) throw new Error("播放头不在选中片段内");
        const leftDuration = at - clip.start;
        const right: TimelineClip = { ...clip, id: nanoid(), start: at, duration: clip.duration - leftDuration, inPoint: clip.inPoint + leftDuration };
        commitClips((previous) => previous.map((item) => (item.id === clip.id ? { ...item, duration: leftDuration } : item)).concat(right));
        selectOnly(right.id);
        return right.id;
    };

    const deleteClips = (ids: string[]) => {
        const wanted = new Set(ids.length ? ids : [...selectedClipIds]);
        if (!wanted.size) throw new Error("没有可删除的片段");
        const count = clipsRef.current.filter((clip) => wanted.has(clip.id)).length;
        if (!count) throw new Error("片段不存在");
        commitClips((previous) => previous.filter((clip) => !wanted.has(clip.id)));
        clearSelection();
        return count;
    };

    const insertMedia = async (itemId: string, opts: { atSeconds?: number; track?: string }) => {
        const item = itemById.get(itemId);
        if (!item || item.kind !== "file" || !item.url) throw new Error("素材不存在或没有可播放地址");
        if (item.importKind !== "audio" && item.importKind !== "video" && item.importKind !== "image") throw new Error("该素材类型不支持加入时间线");
        const track = (opts.track as TimelineClip["track"]) || (item.importKind === "audio" ? "A1" : "V1");
        if (item.importKind === "audio" && track !== "A1") throw new Error("音频素材只能放入 A1");
        if (item.importKind !== "audio" && track === "A1") throw new Error("视频/图片素材只能放入视频轨");
        const seconds = item.importKind === "image" ? 5 : await readMediaDuration(item.url, item.importKind);
        const frames = Math.max(1, Math.round(seconds * EDITOR_FPS));
        const start =
            typeof opts.atSeconds === "number"
                ? Math.max(0, Math.round(opts.atSeconds * EDITOR_FPS))
                : clipsRef.current.filter((clip) => clip.track === track).reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
        const clip: TimelineClip = { id: nanoid(), itemId: item.id, track, start, duration: frames, inPoint: 0, label: item.title, sourcePath: item.sourcePath };
        if (track === "V2" || track === "V3") setExtraTracks((previous) => new Set([...previous, track]));
        commitClips((previous) => [...previous, clip]);
        selectOnly(clip.id);
        return { clipId: clip.id, track, start: start / EDITOR_FPS, duration: frames / EDITOR_FPS };
    };

    const snapFrame = (value: number, excludeIds?: Set<string> | string) => {
        const excluded = typeof excludeIds === "string" ? new Set([excludeIds]) : excludeIds;
        const threshold = 6 / Math.max(0.5, pxRef.current);
        const candidates = [0, Math.round(playheadRef.current), ...clipsRef.current.filter((clip) => !excluded?.has(clip.id)).flatMap((clip) => [clip.start, clip.start + clip.duration])];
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
        const groupIds = mode === "move" && selectedClipIds.has(clip.id) ? new Set(selectedClipIds) : new Set([clip.id]);
        if (groupIds.size === 1 && groupIds.has(clip.id)) selectOnly(clip.id);
        else setPrimaryClipId(clip.id);
        const origins = new Map(clipsRef.current.filter((item) => groupIds.has(item.id)).map((item) => [item.id, { ...item }]));
        const minStart = Math.min(...[...origins.values()].map((item) => item.start));
        const startRow = trackRows.indexOf(clip.track);
        const startX = event.clientX;
        let recorded = false;
        const record = () => {
            if (recorded) return;
            recorded = true;
            pushHistory();
        };
        const origin = { ...clip };
        const move = (moveEvent: PointerEvent) => {
            const delta = Math.round((moveEvent.clientX - startX) / pxRef.current);
            if (mode === "move") {
                record();
                const target = snapFrame(minStart + delta, groupIds);
                const nextDelta = Math.max(-minStart, target - minStart);
                let rowDelta = 0;
                const container = lanesRef.current;
                const originList = [...origins.values()];
                const videoOrigins = originList.filter((item) => item.track !== "A1");
                if (container && videoOrigins.length === originList.length && videoOrigins.length) {
                    const rect = container.getBoundingClientRect();
                    const targetRow = Math.max(0, Math.min(trackRows.length - 1, Math.floor((moveEvent.clientY - rect.top - 24) / 40)));
                    const videoRows = trackRows.map((track, index) => (track === "A1" ? -1 : index)).filter((index) => index >= 0);
                    const minOriginRow = Math.min(...videoOrigins.map((item) => trackRows.indexOf(item.track)));
                    const maxOriginRow = Math.max(...videoOrigins.map((item) => trackRows.indexOf(item.track)));
                    rowDelta = Math.max(Math.min(...videoRows) - minOriginRow, Math.min(Math.max(...videoRows) - maxOriginRow, targetRow - startRow));
                }
                setClips((previous) => moveClipGroup(previous, origins, nextDelta, trackRows, rowDelta));
                return;
            }
            if (mode === "trim-l") {
                record();
                const minStart = Math.max(0, origin.start - origin.inPoint);
                const maxStart = origin.start + origin.duration - 1;
                const nextStart = Math.min(maxStart, Math.max(minStart, snapFrame(origin.start + delta, clip.id)));
                const shift = nextStart - origin.start;
                setClips((previous) =>
                    previous.map((item) => (item.id === clip.id ? { ...item, start: nextStart, inPoint: origin.inPoint + shift, duration: origin.duration - shift } : item)),
                );
                return;
            }
            record();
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
            flushVideoSeek();
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    };

    const beginMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        if ((event.target as HTMLElement).closest("[data-timeline-clip]")) return;
        const container = lanesRef.current;
        if (!container) return;
        event.preventDefault();
        const rect = container.getBoundingClientRect();
        const startX = event.clientX - rect.left;
        const startY = event.clientY - rect.top - 24;
        const additive = event.ctrlKey || event.metaKey || event.shiftKey;
        let moved = false;
        const move = (moveEvent: PointerEvent) => {
            const x = moveEvent.clientX - rect.left;
            const y = moveEvent.clientY - rect.top - 24;
            if (Math.abs(x - startX) > 2 || Math.abs(y - startY) > 2) moved = true;
            setMarquee({ left: Math.min(startX, x), top: Math.min(startY, y), width: Math.abs(x - startX), height: Math.abs(y - startY) });
        };
        const up = (upEvent: PointerEvent) => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            setMarquee(null);
            const endX = upEvent.clientX - rect.left;
            const endY = upEvent.clientY - rect.top - 24;
            if (!moved) {
                if (!additive) clearSelection();
                return;
            }
            const startFrame = Math.max(0, Math.floor(Math.min(startX, endX) / pxRef.current));
            const endFrame = Math.max(0, Math.ceil(Math.max(startX, endX) / pxRef.current));
            const minRow = Math.max(0, Math.floor(Math.min(startY, endY) / 40));
            const maxRow = Math.min(trackRows.length - 1, Math.max(0, Math.floor(Math.max(startY, endY) / 40)));
            const hit = clipsInRange(clipsRef.current, { startFrame, endFrame, minRow, maxRow }, trackRows);
            const ids = hit.map((clip) => clip.id);
            if (additive) {
                setSelectedClipIds((previous) => new Set([...previous, ...ids]));
            } else {
                setSelectedClipIds(new Set(ids));
            }
            setPrimaryClipId(ids[0] || "");
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    };

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!active || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
                event.preventDefault();
                if (event.shiftKey) redo();
                else undo();
                return;
            }
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
                event.preventDefault();
                redo();
                return;
            }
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
            if (event.key === "i" || event.key === "I") {
                event.preventDefault();
                markIn();
            } else if (event.key === "o" || event.key === "O") {
                event.preventDefault();
                markOut();
            } else if (event.code === "Space") {
                event.preventDefault();
                toggle();
            } else if (editable && (event.key === "s" || event.key === "S")) {
                event.preventDefault();
                split();
            } else if (editable && (event.key === "Delete" || event.key === "Backspace")) {
                event.preventDefault();
                remove();
            } else if (editable && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
                event.preventDefault();
                setSelectedClipIds(new Set(clipsRef.current.map((clip) => clip.id)));
                setPrimaryClipId(clipsRef.current[0]?.id ?? "");
            } else if (event.key === "Escape") {
                clearSelection();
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
    }, [active, playing, selectedClipIds, selectedClip, clips, mode, activeClip, items, itemById, editable, onSelectItem, historyVersion, inFrame, outFrame]);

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
                            <>
                                <video ref={programVideo} playsInline className="h-full w-full bg-black object-contain" />
                                <canvas ref={programFrameRef} className={cn("pointer-events-none absolute inset-0 h-full w-full bg-black object-contain", frameHold ? "opacity-100" : "opacity-0")} />
                            </>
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
                            <button type="button" className="rounded px-1.5 py-1 text-[10px] text-emerald-600 hover:bg-black/5 dark:text-emerald-400 dark:hover:bg-white/10" title={t("editor.rough.markIn")} onClick={markIn}>
                                {t("editor.rough.inPointShort")}
                            </button>
                            <button type="button" className="rounded px-1.5 py-1 text-[10px] text-rose-500 hover:bg-black/5 dark:text-rose-400 dark:hover:bg-white/10" title={t("editor.rough.markOut")} onClick={markOut}>
                                {t("editor.rough.outPointShort")}
                            </button>
                            <button type="button" className="grid size-6 place-items-center rounded text-stone-400 hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10" title={t("editor.rough.clearInOut")} disabled={inFrame === null && outFrame === null} onClick={clearInOut}>
                                ×
                            </button>
                            <button type="button" className="grid size-6 place-items-center rounded hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10" title={t("editor.rough.undo")} disabled={!pastRef.current.length} onClick={undo}>
                                <Undo2 className="size-3.5" />
                            </button>
                            <button type="button" className="grid size-6 place-items-center rounded hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10" title={t("editor.rough.redo")} disabled={!futureRef.current.length} onClick={redo}>
                                <Redo2 className="size-3.5" />
                            </button>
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
                    <button type="button" className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] hover:bg-black/5 dark:hover:bg-white/10" title={t("editor.rough.insertGap")} onClick={() => setGapOpen(true)}>
                        <MoveHorizontal className="size-3.5" /> {t("editor.rough.insertGap")}
                    </button>
                    <button type="button" className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10" title={t("editor.rough.exportXml")} disabled={!clips.length} onClick={onExportXml}>
                        <Download className="size-3.5" /> XML
                    </button>
                    <button type="button" className="rounded px-1.5 py-1 text-[10px] hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10" title={t("editor.rough.selectAll")} disabled={!clips.length} onClick={selectAll}>
                        {t("editor.rough.selectAll")}
                    </button>
                    <button type="button" className="grid size-6 place-items-center rounded text-[11px] hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10" title={t("editor.rough.selectBefore")} disabled={!clips.length} onClick={selectBefore}>
                        [
                    </button>
                    <button type="button" className="grid size-6 place-items-center rounded text-[11px] hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10" title={t("editor.rough.selectAfter")} disabled={!clips.length} onClick={selectAfter}>
                        ]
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
                        <div ref={lanesRef} className="relative min-w-0 flex-1" style={{ width: timelineWidth }}>
                            <div className="relative h-6 cursor-ew-resize border-b border-stone-200 dark:border-stone-800" style={gridStyle} onPointerDown={beginScrub}>
                                {labels.map((second) => (
                                    <span key={second} className="absolute top-0.5 -translate-x-1/2 text-[10px] text-stone-500" style={{ left: second * secondWidth }}>
                                        {formatTimecode(second).slice(0, 8)}
                                    </span>
                                ))}
                                {inFrame !== null ? <span className="pointer-events-none absolute inset-y-0 z-10 border-l-2 border-emerald-500" style={{ left: inFrame * pxPerFrame }} title={t("editor.rough.markIn")} /> : null}
                                {outFrame !== null ? <span className="pointer-events-none absolute inset-y-0 z-10 border-l-2 border-rose-500" style={{ left: outFrame * pxPerFrame }} title={t("editor.rough.markOut")} /> : null}
                            </div>
                            {trackRows.map((track) => {
                                const hidden = hiddenTracks.has(track);
                                const audio = track === "A1";
                                return (
                                    <div key={track} className={cn("relative h-10 border-b border-stone-200 dark:border-stone-800", hidden && "opacity-40")} style={gridStyle} onPointerDown={beginMarquee}>
                                        {clips.filter((clip) => clip.track === track).map((clip) => {
                                            const item = itemById.get(clip.itemId);
                                            return <ClipView key={clip.id} clip={clip} item={item} selected={selectedClipIds.has(clip.id)} editable={editable} pxPerFrame={pxPerFrame} onSelect={(additive) => selectClip(clip.id, !!additive)} onPick={() => { setPlaying(false); setPlayhead(clip.start); }} onLoad={() => { selectOnly(clip.id); onSelectItem(clip.itemId); }} onReplace={() => onRequestReplace?.(clip.itemId)} onDrag={beginClipDrag} audio={audio} />;
                                        })}
                                        {audio && !clips.some((clip) => clip.track === "A1") ? <span className="absolute left-2 top-3 text-[10px] text-stone-500 dark:text-stone-600">{t("editor.rough.audioTrack")}</span> : null}
                                    </div>
                                );
                            })}
                            {inFrame !== null ? <div className="pointer-events-none absolute bottom-0 top-6 bg-black/20 dark:bg-black/45" style={{ left: 0, width: Math.max(0, inFrame * pxPerFrame) }} /> : null}
                            {outFrame !== null ? <div className="pointer-events-none absolute bottom-0 top-6 bg-black/20 dark:bg-black/45" style={{ left: outFrame * pxPerFrame, right: 0 }} /> : null}
                            {marquee ? <div className="pointer-events-none absolute z-20 border border-amber-500 bg-amber-500/10" style={{ left: marquee.left, top: marquee.top + 24, width: marquee.width, height: marquee.height }} /> : null}
                            <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-amber-500" style={{ left: playhead * pxPerFrame }}>
                                <span className="absolute -top-0.5 left-1/2 size-2 -translate-x-1/2 rotate-45 rounded-sm bg-amber-500" />
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            <video ref={preloadVideoRef} className="hidden" preload="auto" muted playsInline />
            <Modal open={gapOpen} title={t("editor.rough.insertGap")} okText={t("editor.rough.insertGap")} cancelText={t("editor.submit.cancel")} onOk={insertGap} onCancel={() => setGapOpen(false)} destroyOnHidden>
                <div className="space-y-2 text-xs text-stone-500">
                    <div>{t("editor.rough.insertGapHint")}</div>
                    <InputNumber min={0.04} step={0.5} value={gapSeconds} onChange={(value) => setGapSeconds(Number(value) || 1)} addonAfter="s" />
                </div>
            </Modal>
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
    onSelect: (additive?: boolean) => void;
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
            data-timeline-clip="true"
            className={cn(
                "absolute top-1 bottom-1 overflow-hidden rounded border text-[10px]",
                placeholder ? "border-dashed border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200" : missing ? "border-dashed border-stone-400 bg-stone-100 text-stone-500 dark:border-stone-600 dark:bg-stone-900 dark:text-stone-400" : audio ? "border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-700 dark:bg-violet-950/60 dark:text-violet-200" : colorClass ?? "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200",
                selected && "outline outline-2 outline-amber-500",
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
            <span className="absolute left-1 top-0.5 z-10 max-w-[calc(100%-8px)] truncate text-stone-800 dark:text-stone-100">{placeholder ? t("editor.rough.clipNotUploaded", { shot: item?.shot ?? "" }) : missing ? `${t("editor.rough.clipMissing")} · ${clip.label || clip.itemId}` : item?.title || clip.label || clip.itemId}</span>
            {!audio && !placeholder && item?.url ? <Waveform url={item.url} /> : null}
            {editable ? (
                <>
                    <button type="button" className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-ew-resize bg-amber-500/40" onPointerDown={(event) => { event.stopPropagation(); onSelect(false); onDrag(event, clip, "trim-l"); }} />
                    <button type="button" className="absolute inset-y-0 right-0 z-20 w-1.5 cursor-ew-resize bg-amber-500/40" onPointerDown={(event) => { event.stopPropagation(); onSelect(false); onDrag(event, clip, "trim-r"); }} />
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
