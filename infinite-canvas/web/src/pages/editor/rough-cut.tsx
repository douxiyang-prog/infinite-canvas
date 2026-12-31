import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { App, Button, InputNumber, Modal, Select } from "antd";
import { Download, Eye, EyeOff, Lock, MoveHorizontal, PanelLeftClose, PanelLeftOpen, Plus, Redo2, Scissors, Trash2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { nanoid } from "nanoid";

import { cn } from "@/lib/utils";
import { mediaCrossOrigin } from "@/services/api/media-cache";
import { useThemeStore } from "@/stores/use-theme-store";

import { formatFrameTimecode, formatTimecode, probeVideoMetadata, readMediaDuration } from "./utils";
import { clipPreviewVolume, clipSourceFrameAt, clipVideoOpacity } from "./clip-playback";
import { isShortcutIgnoredTarget, matchShortcut, useEditorShortcutStore, type EditorShortcutActionId } from "./editor-shortcuts";
import { availableAudioTrack, detachClipLink, linkedAudioClip, linkedClipIds } from "./linked-clips";
import { audioTrackIds } from "./audio-tracks";
import { bakeGradeLut, hasColorGrade } from "./color-grade";
import { ColorGradeInspector } from "./color-grade-inspector";
import { WorkspaceDivider } from "./workspace-divider";
import { LutPreview } from "./lut-preview";
import { centered, frameLayout, panFrame } from "./reframe";
import type { ClipTransform } from "./types";
import { normalizeCaptionStyle } from "./captions";
import { getCachedWaveform } from "./waveform-cache";
import { meterLevelFromWaveform } from "./meter-level";
import type { MeterLevel } from "./level-meter";
import { MasterMeter } from "./master-meter";
import { captionsInRange, clipsAfter, clipsBefore, clipsInRange, isDragIntent, mixedMarqueeRows, moveClipGroup, removeUnlockedClips, rippleDeleteClips, shiftClipsAfter, timelineEndFrames } from "./timeline-selection";
import { TimelineClipView } from "./timeline-clip";
import { TimelineRuler } from "./timeline-ruler";
import { TrackHeader } from "./track-header";
import { TransportBar } from "./transport-bar";
import { isAudioTrackId, type CaptionBlock, type CaptionStyle, type ReviewItem, type TimelineClip, type TimelineSpec } from "./types";

const videoTrackOrder = ["V1", "V2", "V3"] as const;
const isAudioTrack = isAudioTrackId;
const silentMeter: MeterLevel = { db: -60, peak: -60, clipped: false };


async function probeBrowserVideoAudio(url?: string) {
    if (!url) return false;
    return await new Promise<boolean>((resolve) => {
        const video = document.createElement("video");
        let finished = false;
        const finish = (hasAudio: boolean) => {
            if (finished) return;
            finished = true;
            window.clearInterval(check);
            window.clearTimeout(timeout);
            video.pause();
            video.removeAttribute("src");
            video.load();
            resolve(hasAudio);
        };
        const audioBytes = () => Number((video as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount || 0);
        const check = window.setInterval(() => {
            if (audioBytes() > 0 || (video.readyState >= 2 && video.currentTime > 0.6)) finish(audioBytes() > 0);
        }, 100);
        const timeout = window.setTimeout(() => finish(audioBytes() > 0), 2500);
        video.preload = "auto";
        video.muted = false;
        video.volume = 0;
        video.playsInline = true;
        video.onloadedmetadata = () => {
            void video.play().catch(() => finish(false));
        };
        video.onerror = () => finish(false);
        video.src = url;
    });
}

async function probeVideoAudio(item: ReviewItem) {
    if (item.hasAudio !== undefined) return item.hasAudio;
    try {
        return (await probeVideoMetadata(item)).hasAudio;
    } catch {
        return probeBrowserVideoAudio(item.url);
    }
}

export type RoughCutHandle = {
    seekSeconds: (seconds: number) => void;
    getTime: () => number;
    getFrame: () => Promise<
        | { mimeType: string; width: number; height: number; dataUrl: string }
        | { capture: "agent"; sourcePath?: string; url?: string; sourceSeconds: number; width: number; height: number }
        | null
    >;
    getClips: () => TimelineClip[];
    getPlayhead: () => number;
    setState: (clips: TimelineClip[], playhead: number) => void;
    resampleFps: (fromFps: number, toFps: number) => void;
    getHiddenTracks: () => string[];
    setHiddenTracks: (tracks: string[]) => void;
    getMutedTracks: () => string[];
    setMutedTracks: (tracks: string[]) => void;
    getSoloTracks: () => string[];
    setSoloTracks: (tracks: string[]) => void;
    getLockedTracks: () => string[];
    setLockedTracks: (tracks: string[]) => void;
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
    updateClip: (id: string, patch: Partial<Pick<TimelineClip, "start" | "duration" | "inPoint" | "speed" | "gainDb" | "fadeIn" | "fadeOut" | "videoFadeIn" | "videoFadeOut" | "videoFadeMode" | "colorGrade" | "transform">>) => TimelineClip | null;
    detachAudio: (id: string) => boolean;
    splitAtPlayhead: () => string;
    deleteClips: (ids: string[]) => number;
    insertMedia: (itemId: string, opts: { atSeconds?: number; track?: string }) => Promise<{ clipId: string; track: string; start: number; duration: number }>;
    undo: () => boolean;
    redo: () => boolean;
};

type RoughCutProps = {
    monitor: "pool" | "source";
    onMonitorChange: (value: "pool" | "source") => void;
    monitorHidden: boolean;
    onToggleMonitor: () => void;
    mediaPool: ReactNode;
    items: ReviewItem[];
    selectedItemId: string;
    active: boolean;
    mode?: "rough" | "color" | "review";
    timelineHidden?: boolean;
    preventPageZoom?: boolean;
    onTogglePreventPageZoom?: () => void;
    fps: number;
    timelineSpec?: TimelineSpec | null;
    aspectRatio?: "16:9" | "9:16" | "1:1";
    trackLabels?: Partial<Record<TimelineClip["track"], string>>;
    onSelectItem: (id: string) => void;
    onActiveItemChange?: (id: string) => void;
    onClipsChange?: () => void;
    onRequestReplace?: (itemId: string) => void;
    onSelectClip?: (clip: TimelineClip | null) => void;
    onReframingChange?: (active: boolean) => void;
    onExportXml?: () => void;
    captions?: CaptionBlock[];
    captionStyle?: CaptionStyle;
    onCaptionChange?: (captions: CaptionBlock[]) => void;
    onSelectCaption?: (caption: CaptionBlock | null) => void;
    onAddCaption?: (start: number) => void;
};

export const RoughCut = forwardRef<RoughCutHandle, RoughCutProps>(function RoughCut(
    { monitor, onMonitorChange, monitorHidden, onToggleMonitor, mediaPool, items, selectedItemId, active, mode = "rough", timelineHidden = false, preventPageZoom = true, onTogglePreventPageZoom, fps = 25, timelineSpec, aspectRatio = "16:9", trackLabels, onSelectItem, onActiveItemChange, onClipsChange, onRequestReplace, onSelectClip, onReframingChange, onExportXml, captions = [], captionStyle, onCaptionChange, onSelectCaption, onAddCaption },
    ref,
) {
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
    const [mutedTracks, setMutedTracks] = useState<Set<string>>(() => new Set());
    const [soloTracks, setSoloTracks] = useState<Set<string>>(() => new Set());
    const [lockedTracks, setLockedTracks] = useState<Set<string>>(() => new Set());
    const [extraTracks, setExtraTracks] = useState<Set<"V2" | "V3">>(() => new Set());
    const [selectedTrack, setSelectedTrack] = useState<TimelineClip["track"] | null>(null);
    const [selectedCaptionId, setSelectedCaptionId] = useState("");
    const [selectedCaptionIds, setSelectedCaptionIds] = useState<Set<string>>(() => new Set());
    const [captionTrackHidden, setCaptionTrackHidden] = useState(false);
    const [captionTrackLocked, setCaptionTrackLocked] = useState(false);
    const [insertTrack, setInsertTrack] = useState<"auto" | TimelineClip["track"]>("auto");
    const [trackMeters, setTrackMeters] = useState<Record<string, MeterLevel>>({ A1: silentMeter, A2: silentMeter });
    const [masterMeters, setMasterMeters] = useState<[MeterLevel, MeterLevel]>([
        { db: -60, peak: -60, clipped: false },
        { db: -60, peak: -60, clipped: false },
    ]);
    const meterPeaksRef = useRef<Record<string, { value: number; until: number }>>({});
    const playheadRef = useRef(0);
    const hiddenTracksRef = useRef(hiddenTracks);
    hiddenTracksRef.current = hiddenTracks;
    const mutedTracksRef = useRef(mutedTracks);
    mutedTracksRef.current = mutedTracks;
    const soloTracksRef = useRef(soloTracks);
    soloTracksRef.current = soloTracks;
    const lockedTracksRef = useRef(lockedTracks);
    lockedTracksRef.current = lockedTracks;
    const clipsRef = useRef(clips);
    const clipboardRef = useRef<TimelineClip[]>([]);
    const extraTracksRef = useRef(extraTracks);
    extraTracksRef.current = extraTracks;
    type TimelineSnapshot = { clips: TimelineClip[]; extraTracks: Set<"V2" | "V3"> };
    const snapshot = (): TimelineSnapshot => ({ clips: clipsRef.current.map((clip) => ({ ...clip })), extraTracks: new Set(extraTracksRef.current) });
    const pastRef = useRef<TimelineSnapshot[]>([]);
    const futureRef = useRef<TimelineSnapshot[]>([]);
    const playingRef = useRef(playing);
    const pxRef = useRef(pxPerFrame);
    const totalFramesRef = useRef(0);
    const programVideo = useRef<HTMLVideoElement>(null);
    const programPictureRef = useRef<HTMLDivElement>(null);
    const programAudioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
    const programFrameRef = useRef<HTMLCanvasElement>(null);
    const programImageRef = useRef<HTMLImageElement>(null);
    const preloadVideoRef = useRef<HTMLVideoElement>(null);
    const lanesRef = useRef<HTMLDivElement>(null);
    const [frameHold, setFrameHold] = useState(false);
    const [programContentBox, setProgramContentBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
    const lastProgramClipIdRef = useRef("");
    const pendingVideoSeekRef = useRef<number | null>(null);
    const videoSeekTimerRef = useRef(0);
    const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
    const audioTrackOrder = useMemo(() => audioTrackIds(clips), [clips]);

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
                const duration = Math.max(1, Math.round(seconds * fps));
                const videoClip: TimelineClip = { id: nanoid(), itemId: shot.itemId, track: targetTrack, start, duration, inPoint: 0, label: item.title, sourcePath: item.sourcePath };
                built.push(videoClip);
                let hasAudio = false;
                if (item.importKind === "video") {
                    try {
                        hasAudio = await probeVideoAudio(item);
                    } catch (error) {
                        message.warning(error instanceof Error ? error.message : t("editor.rough.audioProbeFailed"));
                    }
                }
                if (item.importKind === "video" && hasAudio) {
                    videoClip.linkId = nanoid();
                    const audioTrack = availableAudioTrack(built, start, duration);
                    if (audioTrack) built.push({ ...videoClip, id: nanoid(), track: audioTrack });
                    else videoClip.linkId = undefined;
                }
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
            setSelectedClipIds(new Set(built[0] ? [built[0].id] : []));
            setPrimaryClipId(built[0]?.id ?? "");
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

    const sourceItem = selectedItemId ? (itemById.get(selectedItemId) ?? null) : null;
    const totalFrames = useMemo(() => timelineEndFrames(clips, captions, fps), [clips, captions, fps]);
    totalFramesRef.current = totalFrames;
    const shownVideoTracks = useMemo(() => (["V3", "V2", "V1"] as const).filter((track) => track === "V1" || extraTracks.has(track as "V2" | "V3") || clips.some((clip) => clip.track === track)), [extraTracks, clips]);
    const trackRows: TimelineClip["track"][] = [...shownVideoTracks, ...audioTrackOrder];
    const visibleVideoTracks = useMemo(() => shownVideoTracks.filter((track) => !hiddenTracks.has(track)), [hiddenTracks, shownVideoTracks]);
    const clipAt = (frame: number) => {
        for (const track of visibleVideoTracks) {
            const clip = clipsRef.current.find((item) => item.track === track && item.start <= frame && frame < item.start + item.duration);
            if (clip) return clip;
        }
        return null;
    };
    const activeClip = useMemo(() => clipAt(playhead), [clips, playhead, visibleVideoTracks]);
    const activeItem = activeClip ? (itemById.get(activeClip.itemId) ?? null) : null;
    const activeAudioClips = useMemo(
        () => audioTrackOrder.map((track) => (hiddenTracks.has(track) || mutedTracks.has(track) || (soloTracks.size > 0 && !soloTracks.has(track)) ? null : (clips.find((clip) => clip.track === track && clip.start <= playhead && playhead < clip.start + clip.duration) ?? null))),
        [clips, playhead, hiddenTracks, mutedTracks, soloTracks],
    );
    const activeAudioSignature = activeAudioClips.map((clip) => (clip ? `${clip.id}:${clip.itemId}:${clip.speed ?? 1}:${clip.gainDb ?? 0}:${clip.fadeIn ?? 0}:${clip.fadeOut ?? 0}` : "")).join("|");
    const editable = mode === "rough";
    const activeCaption = captionTrackHidden ? undefined : captions.find((caption) => caption.start <= playhead && playhead < caption.end);
    const effectiveCaptionStyle = normalizeCaptionStyle(captionStyle);

    useEffect(() => {
        setInsertTrack("auto");
    }, [sourceItem?.id, sourceItem?.importKind]);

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
    const outputRatio = aspectRatio === "9:16" ? 9 / 16 : aspectRatio === "1:1" ? 1 : 16 / 9;
    const selectedClip = clips.find((clip) => clip.id === primaryClipId) ?? null;
    const activeGrade = activeClip?.colorGrade;
    const activeLut = useMemo(() => (hasColorGrade(activeGrade) ? bakeGradeLut(activeGrade) : null), [activeGrade]);
    const [lutStatus, setLutStatus] = useState<"idle" | "ready" | "failed">("idle");
    const graded = Boolean(activeLut) && lutStatus === "ready";
    const [sourceRatio, setSourceRatio] = useState(0);
    const [draft, setDraft] = useState<ClipTransform | null>(null);
    const frameHandle = useRef<HTMLDivElement>(null);
    const drag = useRef<{ x: number; y: number; value: ClipTransform } | null>(null);
    const canFrame = editable && active && activeClip && !lockedTracks.has(activeClip.track) && activeItem?.url && (activeItem.importKind === "video" || activeItem.importKind === "image");
    const framing = draft ?? activeClip?.transform ?? centered;
    const layout = frameLayout(framing, sourceRatio || outputRatio, outputRatio);
    const programMediaStyle: React.CSSProperties = {
        opacity: activeClip ? clipVideoOpacity(activeClip, playhead) : 1,
        ...(framing.fit && sourceRatio ? {
            width: layout.width * 100 + "%", height: layout.height * 100 + "%",
            left: layout.left * 100 + "%", top: layout.top * 100 + "%",
            maxWidth: "none", maxHeight: "none", objectFit: "fill" as const,
        } : {
            transform: `translate(${framing.x * 100}%, ${framing.y * 100}%) scale(${framing.scale})`,
        }),
    };

    const selectOnly = (id: string) => {
        setSelectedTrack(null);
        setSelectedClipIds(id ? new Set([id]) : new Set());
        setPrimaryClipId(id);
        if (id) {
            setSelectedCaptionIds(new Set());
            setSelectedCaptionId("");
            onSelectCaption?.(null);
        }
    };

    const selectClip = (id: string, additive: boolean) => {
        setSelectedTrack(null);
        if (!additive) {
            if (selectedClipIds.has(id) && (selectedClipIds.size > 1 || selectedCaptionIds.size)) return;
            setSelectedCaptionIds(new Set());
            setSelectedCaptionId("");
            onSelectCaption?.(null);
            selectOnly(id);
            return;
        }
        setSelectedCaptionIds((previous) => new Set(previous));
        const group = new Set([id]);
        const removing = selectedClipIds.has(id);
        setSelectedClipIds((previous) => {
            const next = new Set(previous);
            group.forEach((groupId) => (removing ? next.delete(groupId) : next.add(groupId)));
            return next;
        });
        setPrimaryClipId(id);
    };

    const clearSelection = () => {
        setSelectedTrack(null);
        setSelectedClipIds(new Set());
        setPrimaryClipId("");
        setSelectedCaptionIds(new Set());
        setSelectedCaptionId("");
        onSelectCaption?.(null);
    };

    const selectCaption = (caption: CaptionBlock, additive: boolean) => {
        setSelectedTrack(null);
        if (!additive) {
            if (selectedCaptionIds.has(caption.id) && (selectedCaptionIds.size > 1 || selectedClipIds.size)) return;
            setSelectedClipIds(new Set());
            setPrimaryClipId("");
            setSelectedCaptionIds(new Set([caption.id]));
            setSelectedCaptionId(caption.id);
            onSelectCaption?.(caption);
            return;
        }
        const next = new Set(selectedCaptionIds);
        if (next.has(caption.id)) next.delete(caption.id);
        else next.add(caption.id);
        setSelectedCaptionIds(next);
        setSelectedCaptionId(next.has(caption.id) ? caption.id : [...next][0] || "");
        const primary = captions.find((item) => item.id === caption.id && next.has(item.id)) || captions.find((item) => next.has(item.id)) || null;
        onSelectCaption?.(primary);
    };

    const pushHistory = () => {
        pastRef.current = [...pastRef.current, snapshot()].slice(-3);
        futureRef.current = [];
        setHistoryVersion((value) => value + 1);
    };

    const commitClips = (update: TimelineClip[] | ((previous: TimelineClip[]) => TimelineClip[])) => {
        pushHistory();
        setClips(update);
    };

    const beginFrame = () => {
        if (!canFrame || !activeClip || draft) return;
        setPlaying(false);
        selectOnly(activeClip.id);
        setDraft(framing.fit === "cover" || framing.fit === "free" ? framing : { ...centered, opacity: framing.opacity });
    };
    const applyFrame = () => {
        if (!draft || !canFrame || !activeClip) return;
        commitClips((previous) => previous.map((clip) => clip.id === activeClip.id ? { ...clip, transform: draft } : clip));
        setDraft(null);
    };
    useEffect(() => {
        drag.current = null;
        setDraft(null);
    }, [activeClip?.id, activeClip?.transform, activeItem?.url, aspectRatio, canFrame]);
    useEffect(() => {
        if (playing) setDraft(null);
    }, [playing]);
    const editingFrame = Boolean(draft);
    useEffect(() => {
        onReframingChange?.(editingFrame);
        return () => onReframingChange?.(false);
    }, [editingFrame, onReframingChange]);
    useEffect(() => {
        const element = frameHandle.current;
        if (!element) return;
        const zoom = (event: WheelEvent) => {
            event.preventDefault();
            event.stopPropagation();
            if (drag.current) return;
            setDraft((current) => current && ({ ...current, scale: Math.max(current.fit === "cover" ? 1 : 0.1, Math.min(4, Math.round((current.scale - Math.sign(event.deltaY) * 0.05) * 100) / 100)) }));
        };
        element.addEventListener("wheel", zoom, { passive: false });
        return () => element.removeEventListener("wheel", zoom);
    }, [editingFrame]);
    useEffect(() => {
        if (!draft) return;
        const handle = (event: KeyboardEvent) => {
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
            if (event.key === "Enter" || event.key === "Escape") {
                event.preventDefault();
                event.stopImmediatePropagation();
                if (event.key === "Enter") applyFrame();
                else setDraft(null);
            }
        };
        window.addEventListener("keydown", handle, true);
        return () => window.removeEventListener("keydown", handle, true);
    }, [draft, activeClip?.id, canFrame]);

    const clearHistory = () => {
        pastRef.current = [];
        futureRef.current = [];
        setHistoryVersion((value) => value + 1);
    };

    const undo = () => {
        const previous = pastRef.current[pastRef.current.length - 1];
        if (!previous) return;
        futureRef.current = [...futureRef.current, snapshot()].slice(-3);
        pastRef.current = pastRef.current.slice(0, -1);
        setClips(previous.clips);
        setExtraTracks(previous.extraTracks);
        selectOnly(previous.clips[0]?.id ?? "");
        setHistoryVersion((value) => value + 1);
    };

    const redo = () => {
        const next = futureRef.current[futureRef.current.length - 1];
        if (!next) return;
        pastRef.current = [...pastRef.current, snapshot()].slice(-3);
        futureRef.current = futureRef.current.slice(0, -1);
        setClips(next.clips);
        setExtraTracks(next.extraTracks);
        selectOnly(next.clips[0]?.id ?? "");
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
            const target = clipSourceFrameAt(clip, playheadRef.current) / fps;
            const clamped = Math.max(0, Math.min(target, video.duration || target));
            video.currentTime = clamped;
            video.playbackRate = clip.speed ?? 1;
            video.volume = mutedTracksRef.current.has(clip.track) || (soloTracksRef.current.size > 0 && !soloTracksRef.current.has(clip.track)) || linkedAudioClip(clipsRef.current, clip.id) ? 0 : clipPreviewVolume(clip, playheadRef.current);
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
    }, [activeItem?.id, activeClip?.id, activeClip?.speed, activeClip?.gainDb, activeClip?.fadeIn, activeClip?.fadeOut, activeClip?.transform, activeClip?.colorGrade]);

    useEffect(() => {
        if (activeItem?.importKind !== "video") setFrameHold(false);
    }, [activeItem?.id, activeItem?.importKind]);

    useEffect(() => {
        const picture = programPictureRef.current;
        if (!picture) return;
        const update = () => {
            const rect = picture.getBoundingClientRect();
            if (!rect.width || !rect.height) {
                setProgramContentBox(null);
                return;
            }
            const scale = Math.min(rect.width / outputRatio, rect.height);
            const width = outputRatio * scale;
            const height = scale;
            setProgramContentBox({ left: (rect.width - width) / 2, top: (rect.height - height) / 2, width, height });
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(picture);
        return () => {
            observer.disconnect();
        };
    }, [outputRatio, mode, timelineHidden]);

    useEffect(() => {
        audioTrackOrder.forEach((track, index) => {
            const audio = programAudioRefs.current.get(track);
            if (!audio) return;
            const clip = activeAudioClips[index];
            const item = clip ? (itemById.get(clip.itemId) ?? null) : null;
            if (!clip || item?.kind !== "file" || !item.url) {
                audio.pause();
                audio.removeAttribute("src");
                return;
            }
            const seek = () => {
                const target = clipSourceFrameAt(clip, playheadRef.current) / fps;
                audio.currentTime = Math.max(0, Math.min(target, audio.duration || target));
                audio.playbackRate = clip.speed ?? 1;
                audio.volume = clipPreviewVolume(clip, playheadRef.current);
                if (playingRef.current) void audio.play().catch(() => {});
            };
            if (audio.getAttribute("src") !== item.url) audio.src = item.url;
            if (audio.readyState >= 1) seek();
            else audio.addEventListener("loadedmetadata", seek, { once: true });
        });
    }, [activeAudioSignature, audioTrackOrder, itemById]);

    useEffect(() => {
        const preload = preloadVideoRef.current;
        if (!preload) return;
        if (!playing || !activeClip) {
            preload.removeAttribute("src");
            return;
        }
        const currentItem = itemById.get(activeClip.itemId);
        const next = clipsRef.current.filter((clip) => clip.id !== activeClip.id && clip.start >= activeClip.start + activeClip.duration && visibleVideoTracks.includes(clip.track as "V1" | "V2" | "V3")).sort((a, b) => a.start - b.start)[0];
        const nextItem = next ? itemById.get(next.itemId) : null;
        if (nextItem?.importKind === "video" && nextItem.url && nextItem.url !== currentItem?.url) {
            preload.crossOrigin = mediaCrossOrigin(nextItem.url) ?? null;
            preload.src = nextItem.url;
            preload.load();
        } else {
            preload.removeAttribute("src");
        }
    }, [activeClip?.id, playing, itemById, visibleVideoTracks]);

    useEffect(() => {
        if (!playing) {
            programVideo.current?.pause();
            programAudioRefs.current.forEach((audio) => audio.pause());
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
            audioTrackOrder.forEach((track, index) => {
                const audio = programAudioRefs.current.get(track);
                const audioClip = activeAudioClips[index];
                if (!audioClip || !audio) return;
                audio.volume = clipPreviewVolume(audioClip, next);
                if (audio.paused && audio.readyState >= 2) void audio.play().catch(() => {});
            });
            if (clip && lastProgramClipIdRef.current === clip.id && video && video.readyState >= 2 && !video.paused) {
                next = clip.start + (video.currentTime * fps - clip.inPoint) / (clip.speed ?? 1);
                video.volume = mutedTracksRef.current.has(clip.track) || (soloTracksRef.current.size > 0 && !soloTracksRef.current.has(clip.track)) || linkedAudioClip(clipsRef.current, clip.id) ? 0 : clipPreviewVolume(clip, next);
                if (next >= clip.start + clip.duration) {
                    const following = clipsRef.current.filter((item) => visibleVideoTracks.includes(item.track as "V1" | "V2" | "V3") && item.start >= clip.start + clip.duration).sort((a, b) => a.start - b.start)[0];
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
                next += ((now - last) / 1000) * fps;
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
    }, [playing, activeClip, activeAudioSignature, audioTrackOrder]);

    useEffect(() => {
        if (!playing) {
            setTrackMeters(Object.fromEntries(audioTrackOrder.map((track) => [track, silentMeter])));
            setMasterMeters([
                { db: -60, peak: -60, clipped: false },
                { db: -60, peak: -60, clipped: false },
            ]);
            return;
        }
        let timer = 0;
        const update = () => {
            const next = {} as Record<string, MeterLevel>;
            audioTrackOrder.forEach((track, index) => {
                const clip = activeAudioClips[index];
                const item = clip ? (itemById.get(clip.itemId) ?? null) : null;
                const waveform = item ? getCachedWaveform(item.storageKey || item.proxyStorageKey || item.id) : undefined;
                const reading = clip && waveform ? meterLevelFromWaveform(clip, waveform, playheadRef.current) : { db: -60, clipped: false, linear: 0 };
                const held = meterPeaksRef.current[track] ?? { value: -60, until: 0 };
                meterPeaksRef.current[track] = held;
                const currentTime = performance.now();
                if (reading.db >= held.value) {
                    held.value = reading.db;
                    held.until = currentTime + 500;
                } else if (currentTime > held.until) held.value = Math.max(-60, held.value - 2.5);
                next[track] = { db: reading.db, peak: held.value, clipped: reading.clipped };
            });
            setTrackMeters(next);
            const readings = Object.values(next);
            const mixedDb = Math.max(-60, ...readings.map((reading) => reading.db));
            const mixedPeak = Math.max(-60, ...readings.map((reading) => reading.peak));
            const mixed = { db: mixedDb, peak: mixedPeak, clipped: readings.some((reading) => reading.clipped) };
            setMasterMeters([mixed, mixed]);
            timer = window.setTimeout(update, 70);
        };
        update();
        return () => window.clearTimeout(timer);
    }, [playing, activeAudioSignature, audioTrackOrder, itemById]);

    useEffect(() => {
        if (!playing) return;
        const startVideo = () => {
            const video = programVideo.current;
            if (!video || !activeClip || activeItem?.importKind !== "video" || !activeItem.url) return;
            if (video.getAttribute("src") !== activeItem.url) video.src = activeItem.url;
            video.playbackRate = activeClip.speed ?? 1;
            video.volume = mutedTracksRef.current.has(activeClip.track) || (soloTracksRef.current.size > 0 && !soloTracksRef.current.has(activeClip.track)) || linkedAudioClip(clipsRef.current, activeClip.id) ? 0 : clipPreviewVolume(activeClip, playheadRef.current);
            void video.play().catch(() => {});
        };
        const video = programVideo.current;
        if (video) {
            if (video.readyState >= 2) startVideo();
            else {
                video.addEventListener("loadeddata", startVideo, { once: true });
                video.load();
                return () => video.removeEventListener("loadeddata", startVideo);
            }
        }
    }, [playing, activeClip?.id, activeItem?.id, activeItem?.url, activeItem?.importKind]);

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
            const target = clipSourceFrameAt(clip, next) / fps;
            scheduleVideoSeek(Math.max(0, Math.min(target, video.duration || target)));
        }
        audioTrackOrder.forEach((track) => {
            const audio = programAudioRefs.current.get(track);
            const audioClip = hiddenTracksRef.current.has(track) || mutedTracksRef.current.has(track) || (soloTracksRef.current.size > 0 && !soloTracksRef.current.has(track)) ? null : clipsRef.current.find((entry) => entry.track === track && entry.start <= next && next < entry.start + entry.duration);
            const audioItem = audioClip ? (itemById.get(audioClip.itemId) ?? null) : null;
            if (audioClip && audio && audioItem?.url && audio.getAttribute("src") === audioItem.url) {
                const target = clipSourceFrameAt(audioClip, next) / fps;
                audio.currentTime = Math.max(0, Math.min(target, audio.duration || target));
                audio.volume = clipPreviewVolume(audioClip, next);
            }
        });
    };

    useImperativeHandle(
        ref,
        () => ({
            seekSeconds: (seconds: number) => seek(seconds * fps),
            getTime: () => playheadRef.current / fps,
            getFrame: async () => {
                const video = programVideo.current;
                const image = programImageRef.current;
                const source = video && video.readyState >= 2 ? video : image?.complete && image.naturalWidth ? image : null;
                if (!source) return null;
                const width = video && source === video ? video.videoWidth : image?.naturalWidth || 0;
                const height = video && source === video ? video.videoHeight : image?.naturalHeight || 0;
                if (!width || !height) return null;
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const context = canvas.getContext("2d");
                if (!context) throw new Error("无法创建预览帧画布");
                context.drawImage(source, 0, 0, width, height);
                const fallback = {
                    capture: "agent" as const,
                    sourcePath: activeClip?.sourcePath || activeItem?.sourcePath,
                    url: activeItem?.url,
                    sourceSeconds: activeClip ? clipSourceFrameAt(activeClip, playheadRef.current) / fps : 0,
                    width,
                    height,
                };
                try {
                    return { mimeType: "image/png", width, height, dataUrl: canvas.toDataURL("image/png") };
                } catch (error) {
                    if (error instanceof DOMException && error.name === "SecurityError") return fallback;
                    throw error;
                }
            },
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
            resampleFps: (fromFps: number, toFps: number) => {
                if (fromFps <= 0 || toFps <= 0 || fromFps === toFps) return;
                const ratio = toFps / fromFps;
                commitClips((previous) =>
                    previous.map((clip) => ({
                        ...clip,
                        start: Math.round(clip.start * ratio),
                        duration: Math.max(1, Math.round(clip.duration * ratio)),
                        inPoint: Math.round(clip.inPoint * ratio),
                        fadeIn: clip.fadeIn === undefined ? undefined : Math.round(clip.fadeIn * ratio),
                        fadeOut: clip.fadeOut === undefined ? undefined : Math.round(clip.fadeOut * ratio),
                    })),
                );
                setPlayhead((value) => Math.round(value * ratio));
                setInFrame((value) => (value === null ? null : Math.round(value * ratio)));
                setOutFrame((value) => (value === null ? null : Math.round(value * ratio)));
            },
            getHiddenTracks: () => [...hiddenTracksRef.current],
            setHiddenTracks: (tracks: string[]) => setHiddenTracks(new Set(tracks)),
            getMutedTracks: () => [...mutedTracksRef.current],
            setMutedTracks: (tracks: string[]) => setMutedTracks(new Set(tracks)),
            getSoloTracks: () => [...soloTracksRef.current],
            setSoloTracks: (tracks: string[]) => setSoloTracks(new Set(tracks)),
            getLockedTracks: () => [...lockedTracksRef.current],
            setLockedTracks: (tracks: string[]) => setLockedTracks(new Set(tracks)),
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
            updateClip: (id, patch) => {
                const current = clipsRef.current.find((clip) => clip.id === id);
                if (!current) return null;
                if (lockedTracksRef.current.has(current.track)) throw new Error(t("editor.rough.trackLocked"));
                const next = { ...current, ...patch };
                if (!Number.isFinite(next.speed ?? 1) || (next.speed ?? 1) <= 0) throw new Error("speed must be positive");
                if (next.start < 0 || next.duration < 1 || next.inPoint < 0) throw new Error("invalid clip timing");
                commitClips((previous) => previous.map((clip) => (clip.id === id ? { ...clip, ...patch } : clip)));
                return next;
            },
            detachAudio: (id) => {
                const linked = linkedClipIds(clipsRef.current, [id]);
                if (linked.size < 2) return false;
                commitClips(detachClipLink(clipsRef.current, id));
                setSelectedClipIds(new Set([id]));
                setPrimaryClipId(id);
                return true;
            },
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
        }),
        [inFrame, outFrame, selectedClipIds, primaryClipId, itemById, fps],
    );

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
        const next = clips.filter((clip) => visibleVideoTracks.includes(clip.track as "V1" | "V2" | "V3") && clip.start + clip.duration > playheadRef.current).sort((a, b) => a.start - b.start)[0];
        if (!activeClip && next) setPlayhead(next.start);
        setPlaying(true);
    };

    const resolveInsertTrack = (kind: ReviewItem["importKind"]) => {
        if (insertTrack !== "auto") return insertTrack;
        if (kind === "audio") {
            return audioTrackOrder.map((track) => ({ track, end: clipsRef.current.filter((clip) => clip.track === track).reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0) })).sort((a, b) => a.end - b.end)[0].track;
        }
        return "V1" as const;
    };

    const addSelected = async () => {
        if (!sourceItem || sourceItem.kind !== "file" || !sourceItem.url) {
            message.info(t("editor.messages.selectMediaVersion"));
            return;
        }
        const kind = sourceItem.importKind === "audio" ? "audio" : sourceItem.importKind === "image" ? null : "video";
        const seconds = kind ? await readMediaDuration(sourceItem.url, kind) : 5;
        const frames = Math.max(1, Math.round(seconds * fps));
        const track = resolveInsertTrack(sourceItem.importKind);
        if (sourceItem.importKind === "audio" && !isAudioTrack(track)) {
            message.warning(t("editor.rough.audioTrackRequired"));
            return;
        }
        if (sourceItem.importKind !== "audio" && isAudioTrack(track)) {
            message.warning(t("editor.rough.videoTrackRequired"));
            return;
        }
        const start = clipsRef.current.filter((clip) => clip.track === track).reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
        const clip: TimelineClip = { id: nanoid(), itemId: sourceItem.id, track, start, duration: frames, inPoint: 0, label: sourceItem.title, sourcePath: sourceItem.sourcePath };
        const additions: TimelineClip[] = [clip];
        let hasAudio = false;
        if (sourceItem.importKind === "video") {
            try {
                hasAudio = await probeVideoAudio(sourceItem);
            } catch (error) {
                message.warning(error instanceof Error ? error.message : t("editor.rough.audioProbeFailed"));
            }
        }
        if (sourceItem.importKind === "video" && hasAudio) {
            const audioTrack = availableAudioTrack([...clipsRef.current, clip], start, frames, lockedTracksRef.current);
            if (audioTrack) {
                clip.linkId = nanoid();
                additions.push({ ...clip, id: nanoid(), track: audioTrack });
            }
        }
        commitClips((previous) => [...previous, ...additions]);
        setSelectedClipIds(new Set([clip.id]));
        setPrimaryClipId(clip.id);
        message.success(t("editor.messages.addedTo", { track }));
    };

    const split = () => {
        if (!selectedClip) {
            message.info(t("editor.messages.selectClip"));
            return;
        }
        if (lockedTracks.has(selectedClip.track)) {
            message.warning(t("editor.rough.trackLocked"));
            return;
        }
        const at = Math.round(playheadRef.current);
        if (at <= selectedClip.start || at >= selectedClip.start + selectedClip.duration) {
            message.info(t("editor.messages.playheadOutside"));
            return;
        }
        const leftDuration = at - selectedClip.start;
        const group = new Set([selectedClip.id]);
        const rightLink = undefined;
        const rightClips = clipsRef.current.filter((clip) => group.has(clip.id)).map((clip) => ({ ...clip, id: nanoid(), start: at, duration: clip.duration - leftDuration, inPoint: clip.inPoint + leftDuration * (clip.speed ?? 1), linkId: rightLink }));
        commitClips((previous) => previous.map((clip) => (group.has(clip.id) ? { ...clip, duration: leftDuration } : clip)).concat(rightClips));
        setSelectedClipIds(new Set(rightClips.map((clip) => clip.id)));
        setPrimaryClipId(rightClips.find((clip) => clip.track === selectedClip.track)?.id ?? rightClips[0]?.id ?? "");
    };

    const remove = () => {
        if (selectedTrack) {
            if (lockedTracks.has(selectedTrack)) {
                message.warning(t("editor.rough.trackLocked"));
                return;
            }
            const isOptionalTrack = selectedTrack === "V2" || selectedTrack === "V3";
            if (!isOptionalTrack && !clipsRef.current.some((clip) => clip.track === selectedTrack)) return;
            commitClips((previous) => removeUnlockedClips(previous, new Set(previous.filter((clip) => clip.track === selectedTrack).map((clip) => clip.id)), lockedTracks));
            clearSelection();
            if (isOptionalTrack) {
                setExtraTracks((previous) => {
                    const next = new Set(previous);
                    next.delete(selectedTrack);
                    return next;
                });
            }
            return;
        }
        if (!selectedClipIds.size && !selectedCaptionIds.size) return;
        if (selectedCaptionIds.size) {
            if (captionTrackLocked) {
                message.warning(t("editor.rough.trackLocked"));
            } else {
                onCaptionChange?.(captions.filter((caption) => !selectedCaptionIds.has(caption.id)));
            }
        }
        if (!selectedClipIds.size) {
            clearSelection();
            return;
        }
        const selected = new Set(selectedClipIds);
        const removable = clipsRef.current.filter((clip) => selected.has(clip.id) && !lockedTracks.has(clip.track));
        if (!removable.length) {
            message.warning(t("editor.rough.trackLocked"));
            return;
        }
        if (removable.length < selected.size) message.warning(t("editor.rough.lockedSelectionSkipped"));
        const removableIds = new Set(removable.map((clip) => clip.id));
        commitClips((previous) => removeUnlockedClips(previous, removableIds, lockedTracks));
        clearSelection();
    };

    const rippleDelete = () => {
        if (!selectedClipIds.size || selectedTrack) return;
        const selected = new Set(selectedClipIds);
        const removable = clipsRef.current.filter((clip) => selected.has(clip.id) && !lockedTracks.has(clip.track));
        if (!removable.length) {
            message.warning(t("editor.rough.trackLocked"));
            return;
        }
        const removableIds = new Set(removable.map((clip) => clip.id));
        commitClips((previous) => rippleDeleteClips(previous, removableIds, lockedTracks));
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
        setSelectedTrack(null);
        const all = clipsRef.current;
        setSelectedClipIds(new Set(all.map((clip) => clip.id)));
        setPrimaryClipId(all[0]?.id ?? "");
        return all.length;
    };

    const selectBefore = () => {
        setSelectedTrack(null);
        const hit = clipsBefore(clipsRef.current, playheadRef.current);
        setSelectedClipIds(new Set(hit.map((clip) => clip.id)));
        setPrimaryClipId(hit[0]?.id ?? "");
        return hit.length;
    };

    const selectAfter = () => {
        setSelectedTrack(null);
        const hit = clipsAfter(clipsRef.current, playheadRef.current);
        setSelectedClipIds(new Set(hit.map((clip) => clip.id)));
        setPrimaryClipId(hit[0]?.id ?? "");
        return hit.length;
    };

    const insertGapBySeconds = (seconds: number) => {
        const frames = Math.max(1, Math.round(seconds * fps));
        const at = Math.round(playheadRef.current);
        const shifted = clipsRef.current.filter((clip) => clip.start >= at && !lockedTracks.has(clip.track)).length;
        commitClips((previous) => shiftClipsAfter(previous, at, frames, lockedTracks));
        return shifted;
    };

    const insertGap = () => {
        insertGapBySeconds(gapSeconds);
        setGapOpen(false);
    };

    const applySelection = (ids: string[], additive: boolean) => {
        setSelectedTrack(null);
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
        const at = Math.round(seconds * fps);
        const hit = clipsRef.current.filter((clip) => (!track || clip.track === track) && clip.start <= at && at < clip.start + clip.duration);
        return applySelection(
            hit.map((clip) => clip.id),
            additive,
        );
    };

    const moveClips = (ids: string[], opts: { toSeconds?: number; offsetSeconds?: number; track?: string }) => {
        const wanted = new Set(ids.length ? ids : [...selectedClipIds]);
        const targets = clipsRef.current.filter((clip) => wanted.has(clip.id));
        if (!targets.length) throw new Error("没有可移动的片段");
        if (targets.some((clip) => lockedTracksRef.current.has(clip.track))) throw new Error(t("editor.rough.trackLocked"));
        const minStart = Math.min(...targets.map((clip) => clip.start));
        let delta = typeof opts.offsetSeconds === "number" ? Math.round(opts.offsetSeconds * fps) : 0;
        if (typeof opts.toSeconds === "number") delta = Math.round(opts.toSeconds * fps) - minStart;
        delta = Math.max(delta, -minStart);
        let trackMap: Map<string, TimelineClip["track"]> | null = null;
        if (opts.track) {
            const target = opts.track as TimelineClip["track"];
            const audioTargets = targets.filter((clip) => isAudioTrack(clip.track));
            if (isAudioTrack(target)) {
                if (!audioTargets.length) throw new Error("视频片段不能移动到音频轨");
                trackMap = new Map(audioTargets.map((clip) => [clip.id, target]));
            } else {
                const videoTargets = targets.filter((clip) => !isAudioTrack(clip.track));
                if (!videoTargets.length) throw new Error("音频片段不能移动到视频轨");
                const primary = videoTargets.find((clip) => clip.id === primaryClipId) ?? videoTargets[0];
                const minOrigin = Math.min(...videoTargets.map((clip) => videoTrackOrder.indexOf(clip.track as (typeof videoTrackOrder)[number])));
                const maxOrigin = Math.max(...videoTargets.map((clip) => videoTrackOrder.indexOf(clip.track as (typeof videoTrackOrder)[number])));
                const requested = videoTrackOrder.indexOf(target as (typeof videoTrackOrder)[number]) - videoTrackOrder.indexOf(primary.track as (typeof videoTrackOrder)[number]);
                const rowDelta = Math.max(-minOrigin, Math.min(2 - maxOrigin, requested));
                trackMap = new Map(
                    videoTargets.map((clip) => {
                        const row = Math.max(0, Math.min(2, videoTrackOrder.indexOf(clip.track as (typeof videoTrackOrder)[number]) + rowDelta));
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
        if (lockedTracksRef.current.has(clip.track)) throw new Error(t("editor.rough.trackLocked"));
        const group = new Set([clip.id]);
        let next = { ...clip };
        if (typeof opts.inPointSeconds === "number") {
            const inPoint = Math.round(opts.inPointSeconds * fps);
            if (inPoint < 0) throw new Error("inPoint 不能为负数");
            const timelineShift = (inPoint - clip.inPoint) / (clip.speed ?? 1);
            if (clip.start + timelineShift < 0) throw new Error("裁切后片段起点为负");
            if (clip.duration - timelineShift < 1) throw new Error("入点超出片段长度");
            next = { ...next, start: clip.start + timelineShift, inPoint, duration: clip.duration - timelineShift };
        }
        if (typeof opts.durationSeconds === "number") {
            next = { ...next, duration: Math.max(1, Math.round(opts.durationSeconds * fps)) };
        }
        commitClips((previous) =>
            previous.map((item) => {
                if (!group.has(item.id)) return item;
                return { ...item, start: next.start, inPoint: next.inPoint, duration: next.duration };
            }),
        );
        setSelectedClipIds(group);
        setPrimaryClipId(clip.id);
        return { clipId: clip.id, start: next.start / fps, duration: next.duration / fps, inPoint: next.inPoint / fps };
    };

    const splitAtPlayhead = () => {
        const clip = clipsRef.current.find((item) => item.id === primaryClipId);
        if (!clip) throw new Error("请先选择要分割的片段");
        if (lockedTracksRef.current.has(clip.track)) throw new Error(t("editor.rough.trackLocked"));
        const at = Math.round(playheadRef.current);
        if (at <= clip.start || at >= clip.start + clip.duration) throw new Error("播放头不在选中片段内");
        const leftDuration = at - clip.start;
        const group = new Set([clip.id]);
        const rightLink = undefined;
        const rights = clipsRef.current.filter((item) => group.has(item.id)).map((item) => ({ ...item, id: nanoid(), start: at, duration: item.duration - leftDuration, inPoint: item.inPoint + leftDuration * (item.speed ?? 1), linkId: rightLink }));
        commitClips((previous) => previous.map((item) => (group.has(item.id) ? { ...item, duration: leftDuration } : item)).concat(rights));
        const primaryRight = rights.find((item) => item.track === clip.track) ?? rights[0];
        setSelectedClipIds(new Set(rights.map((item) => item.id)));
        setPrimaryClipId(primaryRight?.id ?? "");
        return primaryRight?.id ?? "";
    };

    const deleteClips = (ids: string[]) => {
        const wanted = new Set(ids.length ? ids : [...selectedClipIds]);
        if (!wanted.size) throw new Error("没有可删除的片段");
        const count = clipsRef.current.filter((clip) => wanted.has(clip.id) && !lockedTracksRef.current.has(clip.track)).length;
        if (!count) throw new Error("片段不存在");
        commitClips((previous) => removeUnlockedClips(previous, wanted, lockedTracksRef.current));
        clearSelection();
        return count;
    };

    const insertMedia = async (itemId: string, opts: { atSeconds?: number; track?: string }) => {
        const item = itemById.get(itemId);
        if (!item || item.kind !== "file" || !item.url) throw new Error("素材不存在或没有可播放地址");
        if (item.importKind !== "audio" && item.importKind !== "video" && item.importKind !== "image") throw new Error("该素材类型不支持加入时间线");
        const track = (opts.track as TimelineClip["track"]) || (item.importKind === "audio" ? resolveInsertTrack("audio") : "V1");
        if (item.importKind === "audio" && !isAudioTrack(track)) throw new Error("音频素材只能放入音频轨");
        if (item.importKind !== "audio" && isAudioTrack(track)) throw new Error("视频/图片素材只能放入视频轨");
        if (lockedTracksRef.current.has(track)) throw new Error(t("editor.rough.trackLocked"));
        const seconds = item.importKind === "image" ? 5 : await readMediaDuration(item.url, item.importKind);
        const frames = Math.max(1, Math.round(seconds * fps));
        const start = typeof opts.atSeconds === "number" ? Math.max(0, Math.round(opts.atSeconds * fps)) : clipsRef.current.filter((clip) => clip.track === track).reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0);
        const clip: TimelineClip = { id: nanoid(), itemId: item.id, track, start, duration: frames, inPoint: 0, label: item.title, sourcePath: item.sourcePath };
        const additions: TimelineClip[] = [clip];
        if (item.importKind === "video") {
            try {
                if (await probeVideoAudio(item)) {
                    const audioTrack = availableAudioTrack([...clipsRef.current, clip], start, frames, lockedTracksRef.current);
                    if (audioTrack) {
                        clip.linkId = nanoid();
                        additions.push({ ...clip, id: nanoid(), track: audioTrack });
                    }
                }
            } catch (error) {
                message.info(t("editor.messages.videoAddedWithoutAudio"));
            }
        }
        if (track === "V2" || track === "V3") setExtraTracks((previous) => new Set([...previous, track]));
        commitClips((previous) => [...previous, ...additions]);
        setSelectedClipIds(new Set([clip.id]));
        setPrimaryClipId(clip.id);
        setSelectedCaptionIds(new Set());
        setSelectedCaptionIds(new Set());
        setSelectedCaptionId("");
        onSelectCaption?.(null);
        return { clipId: clip.id, track, start: start / fps, duration: frames / fps };
    };

    const dropMedia = async (event: ReactDragEvent<HTMLDivElement>, track: TimelineClip["track"]) => {
        event.preventDefault();
        event.stopPropagation();
        const itemId = event.dataTransfer.getData("application/x-infinite-canvas-media") || event.dataTransfer.getData("text/plain");
        const item = itemById.get(itemId);
        if (!item || item.kind !== "file" || !item.url) return;
        const rect = lanesRef.current?.getBoundingClientRect();
        const atSeconds = rect ? Math.max(0, (event.clientX - rect.left) / pxRef.current / fps) : undefined;
        try {
            const inserted = await insertMedia(item.id, { track, atSeconds });
            message.success(t("editor.messages.addedTo", { track: inserted.track }));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("editor.messages.addFailed"));
        }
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
        if (lockedTracksRef.current.has(clip.track)) {
            selectOnly(clip.id);
            message.warning(t("editor.rough.trackLocked"));
            return;
        }
        const groupIds = mode === "move" && selectedClipIds.has(clip.id) ? new Set(selectedClipIds) : new Set([clip.id]);
        if (
            [...groupIds].some((id) => {
                const target = clipsRef.current.find((item) => item.id === id);
                return target && lockedTracksRef.current.has(target.track);
            })
        ) {
            message.warning(t("editor.rough.trackLocked"));
            return;
        }
        if (groupIds.size === 1 && groupIds.has(clip.id) && !selectedCaptionIds.size) selectOnly(clip.id);
        else setPrimaryClipId(clip.id);
        const origins = new Map(clipsRef.current.filter((item) => groupIds.has(item.id)).map((item) => [item.id, { ...item }]));
        const minStart = Math.min(...[...origins.values()].map((item) => item.start));
        const captionOrigins = selectedCaptionIds.size ? captions.filter((item) => selectedCaptionIds.has(item.id)).map((item) => ({ ...item })) : [];
        const startRow = trackRows.indexOf(clip.track);
        const startX = event.clientX;
        const startY = event.clientY;
        let moving = false;
        let recorded = false;
        const record = () => {
            if (recorded) return;
            recorded = true;
            pushHistory();
        };

        const origin = { ...clip };
        const move = (moveEvent: PointerEvent) => {
            if (!moving) {
                if (!isDragIntent(startX, startY, moveEvent.clientX, moveEvent.clientY)) return;
                moving = true;
            }
            const delta = Math.round((moveEvent.clientX - startX) / pxRef.current);
            if (mode === "move") {
                record();
                const target = snapFrame(minStart + delta, groupIds);
                const combinedMinStart = Math.min(minStart, ...captionOrigins.map((item) => item.start));
                const nextDelta = Math.max(-combinedMinStart, target - minStart);
                let rowDelta = 0;
                const container = lanesRef.current;
                const originList = [...origins.values()];
                const audioOrigins = originList.filter((item) => isAudioTrack(item.track));
                const videoOrigins = originList.filter((item) => !isAudioTrack(item.track));
                const sameKind = videoOrigins.length === originList.length || audioOrigins.length === originList.length;
                if (container && sameKind && originList.length) {
                    const rect = container.getBoundingClientRect();
                    const timelineRowOffset = 24 + (captions.length ? 52 : 0);
                    const targetRow = Math.max(0, Math.min(trackRows.length - 1, Math.floor((moveEvent.clientY - rect.top - timelineRowOffset) / 52)));
                    const sameKindRows = trackRows.map((track, index) => (isAudioTrack(track) === audioOrigins.length > 0 ? index : -1)).filter((index) => index >= 0);
                    const minOriginRow = Math.min(...originList.map((item) => trackRows.indexOf(item.track)));
                    const maxOriginRow = Math.max(...originList.map((item) => trackRows.indexOf(item.track)));
                    rowDelta = Math.max(Math.min(...sameKindRows) - minOriginRow, Math.min(Math.max(...sameKindRows) - maxOriginRow, targetRow - startRow));
                }
                setClips((previous) => moveClipGroup(previous, origins, nextDelta, trackRows, rowDelta));
                if (captionOrigins.length && !captionTrackLocked) {
                    onCaptionChange?.(captions.map((item) => {
                        const originCaption = captionOrigins.find((candidate) => candidate.id === item.id);
                        return originCaption ? { ...originCaption, start: originCaption.start + nextDelta, end: originCaption.end + nextDelta } : item;
                    }));
                }
                return;
            }
            if (mode === "trim-l") {
                record();
                const minStart = Math.max(0, origin.start - origin.inPoint);
                const maxStart = origin.start + origin.duration - 1;
                const nextStart = Math.min(maxStart, Math.max(minStart, snapFrame(origin.start + delta, clip.id)));
                const shift = nextStart - origin.start;
                setClips((previous) => previous.map((item) => (groupIds.has(item.id) ? { ...item, start: nextStart, inPoint: origin.inPoint + shift * (origin.speed ?? 1), duration: origin.duration - shift } : item)));
                return;
            }
            record();
            const end = Math.max(origin.start + 1, snapFrame(origin.start + origin.duration + delta, clip.id));
            setClips((previous) => previous.map((item) => (groupIds.has(item.id) ? { ...item, duration: end - origin.start } : item)));
        };
        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    };

    const beginFadeDrag = (event: ReactPointerEvent, clip: TimelineClip, edge: "in" | "out") => {
        event.preventDefault();
        event.stopPropagation();
        selectOnly(clip.id);
        if (lockedTracksRef.current.has(clip.track)) {
            message.warning(t("editor.rough.trackLocked"));
            return;
        }
        const startX = event.clientX;
        const originFadeIn = clip.fadeIn ?? 0;
        const originFadeOut = clip.fadeOut ?? 0;
        const group = new Set([clip.id]);
        let recorded = false;
        const move = (moveEvent: PointerEvent) => {
            if (!recorded && Math.abs(moveEvent.clientX - startX) < 2) return;
            if (!recorded) {
                pushHistory();
                recorded = true;
            }
            const delta = Math.round((moveEvent.clientX - startX) / pxRef.current);
            setClips((previous) =>
                previous.map((item) => {
                    if (!group.has(item.id)) return item;
                    if (edge === "in") return { ...item, fadeIn: Math.max(0, Math.min(item.duration - (item.fadeOut ?? 0), originFadeIn + delta)) };
                    return { ...item, fadeOut: Math.max(0, Math.min(item.duration - (item.fadeIn ?? 0), originFadeOut - delta)) };
                }),
            );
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
        setSelectedCaptionIds(new Set());
        setSelectedCaptionId("");
        onSelectCaption?.(null);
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
        setSelectedTrack(null);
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
            const { hitsCaptions, minRow, maxRow } = mixedMarqueeRows(startY, endY, captions.length > 0, trackRows.length);
            const captionIds = hitsCaptions ? captionsInRange(captions, startFrame, endFrame).map((caption) => caption.id) : [];
            const hit = maxRow >= minRow ? clipsInRange(clipsRef.current, { startFrame, endFrame, minRow, maxRow }, trackRows) : [];
            const ids = hit.map((clip) => clip.id);
            if (additive) {
                setSelectedClipIds((previous) => new Set([...previous, ...ids]));
            } else {
                setSelectedClipIds(new Set(ids));
            }
            setPrimaryClipId(ids[0] || "");
            const selectedCaptions = additive ? new Set([...selectedCaptionIds, ...captionIds]) : new Set(captionIds);
            setSelectedCaptionIds(selectedCaptions);
            const primaryCaption = captions.find((caption) => selectedCaptions.has(caption.id)) || null;
            setSelectedCaptionId(primaryCaption?.id || "");
            onSelectCaption?.(primaryCaption);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    };

    const snapCaptionFrame = (value: number, captionId: string) => {
        const candidates = [
            0,
            Math.round(playheadRef.current),
            ...clipsRef.current.flatMap((clip) => [clip.start, clip.start + clip.duration]),
            ...captions.filter((caption) => caption.id !== captionId).flatMap((caption) => [caption.start, caption.end]),
        ];
        const threshold = 6 / Math.max(0.5, pxRef.current);
        let best = Math.round(value);
        let distance = threshold;
        for (const candidate of candidates) {
            const delta = Math.abs(candidate - value);
            if (delta < distance) {
                distance = delta;
                best = candidate;
            }
        }
        return best;
    };

    const shortcutKeys = useEditorShortcutStore((state) => state.keys);

    const jumpToEditPoint = (direction: -1 | 1) => {
        const points = new Set<number>();
        clipsRef.current.forEach((clip) => {
            points.add(Math.round(clip.start));
            points.add(Math.round(clip.start + clip.duration));
        });
        const current = Math.round(playheadRef.current);
        const candidates = [...points].filter((point) => (direction > 0 ? point > current : point < current)).sort((a, b) => a - b);
        if (!candidates.length) return;
        seek(direction > 0 ? candidates[0] : candidates[candidates.length - 1]);
    };

    const copySelectedClips = () => {
        const selected = clipsRef.current.filter((clip) => selectedClipIds.has(clip.id));
        if (!selected.length) return false;
        clipboardRef.current = selected.map((clip) => JSON.parse(JSON.stringify(clip)) as TimelineClip);
        return true;
    };

    const pasteClipsAtPlayhead = () => {
        const source = clipboardRef.current;
        if (!source.length) return;
        const at = Math.round(playheadRef.current);
        const origin = Math.min(...source.map((clip) => clip.start));
        const linkIds = new Map<string, string>();
        const pasted = source
            .filter((clip) => !lockedTracks.has(clip.track))
            .map((clip) => {
                let linkId = clip.linkId;
                if (linkId) {
                    if (!linkIds.has(linkId)) linkIds.set(linkId, nanoid());
                    linkId = linkIds.get(linkId);
                }
                return { ...(JSON.parse(JSON.stringify(clip)) as TimelineClip), id: nanoid(), start: at + (clip.start - origin), linkId };
            });
        if (!pasted.length) {
            message.warning(t("editor.rough.trackLocked"));
            return;
        }
        commitClips((previous) => [...previous, ...pasted]);
        setExtraTracks((previous) => {
            const next = new Set(previous);
            pasted.forEach((clip) => {
                if (clip.track === "V2" || clip.track === "V3") next.add(clip.track);
            });
            return next;
        });
        setSelectedTrack(null);
        setSelectedClipIds(new Set(pasted.map((clip) => clip.id)));
        setPrimaryClipId(pasted[0].id);
    };

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!active || isShortcutIgnoredTarget(event.target)) return;
            const matches = (action: EditorShortcutActionId) => matchShortcut(event, shortcutKeys[action]);
            if (matches("redo")) {
                event.preventDefault();
                redo();
                return;
            }
            if (matches("undo")) {
                event.preventDefault();
                undo();
                return;
            }
            if (mode === "review" && (matches("prevVersion") || matches("nextVersion"))) {
                event.preventDefault();
                const clip = activeClip;
                const current = clip ? itemById.get(clip.itemId) : null;
                if (current) {
                    const versions = items.filter((item) => item.kind === "file" && item.shot === current.shot).sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
                    const index = versions.findIndex((item) => item.id === current.id);
                    const direction = matches("nextVersion") ? 1 : -1;
                    if (index >= 0) {
                        const next = versions[Math.max(0, Math.min(versions.length - 1, index + direction))];
                        if (next) onSelectItem(next.id);
                    }
                }
                return;
            }
            if (matches("markIn")) {
                event.preventDefault();
                markIn();
            } else if (matches("markOut")) {
                event.preventDefault();
                markOut();
            } else if (matches("playPause")) {
                event.preventDefault();
                toggle();
            } else if (editable && matches("split")) {
                event.preventDefault();
                split();
            } else if (editable && matches("deleteSelection")) {
                event.preventDefault();
                remove();
            } else if (editable && matches("copy")) {
                event.preventDefault();
                copySelectedClips();
            } else if (editable && matches("cut")) {
                event.preventDefault();
                if (copySelectedClips()) remove();
            } else if (editable && matches("paste")) {
                event.preventDefault();
                pasteClipsAtPlayhead();
            } else if (editable && matches("selectAll")) {
                event.preventDefault();
                if (selectedCaptionIds.size) {
                    const ids = new Set(captions.map((caption) => caption.id));
                    setSelectedCaptionIds(ids);
                    const primary = captions[0] || null;
                    setSelectedCaptionId(primary?.id || "");
                    onSelectCaption?.(primary);
                } else {
                    setSelectedClipIds(new Set(clipsRef.current.map((clip) => clip.id)));
                    setPrimaryClipId(clipsRef.current[0]?.id ?? "");
                }
            } else if (matches("clearSelection")) {
                event.preventDefault();
                if (editable && !monitorHidden && monitor === "source") return onMonitorChange("pool");
                clearSelection();
            } else if (matches("prevFrame")) {
                event.preventDefault();
                step(-1);
            } else if (matches("nextFrame")) {
                event.preventDefault();
                step(1);
            } else if (matches("prevEdit")) {
                event.preventDefault();
                jumpToEditPoint(-1);
            } else if (matches("nextEdit")) {
                event.preventDefault();
                jumpToEditPoint(1);
            } else if (matches("goStart")) {
                event.preventDefault();
                seek(0);
            } else if (matches("goEnd")) {
                event.preventDefault();
                seek(totalFramesRef.current);
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [monitor, monitorHidden, onMonitorChange, active, playing, selectedClipIds, selectedClip, selectedTrack, clips, mode, activeClip, items, itemById, editable, onSelectItem, historyVersion, inFrame, outFrame, shortcutKeys, captions]);

    const secondWidth = pxPerFrame * fps;
    const desiredLabelWidth = 86;
    const baseLabelSeconds = desiredLabelWidth / Math.max(1, secondWidth);
    const labelEvery = [0.25, 0.5, 1, 2, 5, 10, 30, 60].find((step) => step >= baseLabelSeconds) ?? 120;
    const minorDivisions = secondWidth >= 180 ? 10 : secondWidth >= 110 ? 4 : secondWidth >= 55 ? 2 : 1;
    const labels = Array.from({ length: Math.ceil(totalFrames / fps / labelEvery) + 1 }, (_, index) => index * labelEvery);
    const isDark = theme === "dark";
    const gridStyle = {
        backgroundImage: `repeating-linear-gradient(to right, ${isDark ? "rgba(255,255,255,.10)" : "rgba(0,0,0,.08)"} 0 1px, transparent 1px ${secondWidth}px)`,
    };

    return (
        <div className="editor-stage flex min-h-0 flex-1 select-none flex-col">
            <div className="flex min-h-0 flex-1">
                {editable && (
                    <div className={cn("editor-source-panel min-w-0 shrink-0 flex-col overflow-hidden border-r border-stone-500/25", monitorHidden ? "hidden" : "flex")}>
                        <div className="editor-monitor-header flex h-8 shrink-0 items-center gap-2 overflow-x-auto border-b px-2 text-[11px]">
                            {(["pool", "source"] as const).map((view) => (
                                <button key={view} type="button" aria-pressed={monitor === view}
                                    className={cn("h-full shrink-0 border-b-2 px-1", monitor === view ? "border-amber-500 font-medium" : "border-transparent opacity-65 hover:opacity-100")}
                                    onClick={() => onMonitorChange(view)}>
                                    {view === "pool" ? t("editor.tabs.media") : t("editor.pool.source")}
                                </button>
                            ))}
                            {monitor === "source" && <>
                                <span className="min-w-0 flex-1 truncate text-stone-800 dark:text-stone-200">
                                    {sourceItem ? (sourceItem.kind === "placeholder" ? `${t("editor.rough.notUploaded")} · ${sourceItem.shot}` : sourceItem.title) : t("editor.noVersion")}
                                </span>
                                <div className="flex shrink-0 items-center gap-1">
                                    <Select
                                        size="small"
                                        className="w-20"
                                        value={insertTrack}
                                        title={t("editor.rough.insertTrack")}
                                        options={
                                            (sourceItem?.importKind === "audio"
                                                ? [
                                                      { value: "auto", label: t("editor.rough.autoTrack") },
                                                      ...audioTrackOrder.map((track) => ({ value: track, label: track })),
                                                  ]
                                                : [
                                                      { value: "auto", label: t("editor.rough.autoTrack") },
                                                      { value: "V1", label: "V1" },
                                                      { value: "V2", label: "V2" },
                                                      { value: "V3", label: "V3" },
                                                  ]) as { value: "auto" | TimelineClip["track"]; label: string }[]
                                        }
                                        onChange={setInsertTrack}
                                    />
                                    <Button size="small" type="text" disabled={!sourceItem || sourceItem.kind !== "file" || !sourceItem.url} onClick={() => void addSelected()}>
                                        {t("editor.rough.addToTrack")}
                                    </Button>
                                </div>
                            </>}
                            <button type="button" className="ml-auto shrink-0 p-1" title={t("editor.pool.hide")} onClick={onToggleMonitor}><PanelLeftClose className="size-4" /></button>
                        </div>
                        <div className="min-h-0 flex-1" hidden={monitor !== "pool"}>{mediaPool}</div>
                        {!monitorHidden && monitor === "source" && (
                            <div className="editor-monitor relative min-h-0 flex-1">
                                {sourceItem?.kind === "file" && sourceItem.importKind === "video" && sourceItem.url ? (
                                    <video key={sourceItem.id} src={sourceItem.url} controls className="h-full w-full bg-black object-contain" />
                                ) : sourceItem?.kind === "file" && sourceItem.importKind === "image" && sourceItem.url ? (
                                    <img src={sourceItem.url} alt={sourceItem.title} className="h-full w-full bg-black object-contain" />
                                ) : sourceItem?.importKind === "audio" && sourceItem.url ? (
                                    <div className="grid h-full place-items-center"><audio src={sourceItem.url} controls className="max-w-full" /></div>
                                ) : sourceItem?.kind === "placeholder" ? (
                                    <div className="flex h-full flex-col items-center justify-center gap-1 text-sm text-stone-500">
                                        <span>{t("editor.rough.notUploaded")}</span>
                                        <span className="text-xs text-stone-600">{sourceItem.shot}</span>
                                    </div>
                                ) : (
                                    <div className="flex h-full items-center justify-center text-sm text-stone-600">{t("editor.rough.selectInMedia")}</div>
                                )}
                            </div>
                        )}
                    </div>
                )}
                {editable && !monitorHidden && <WorkspaceDivider panel="monitor" />}
                <div className="flex min-w-0 flex-1 flex-col">
                    <div className="editor-monitor-header flex h-8 shrink-0 items-center gap-2 border-b px-3 text-[11px]">
                        {editable && monitorHidden && <button type="button" className="flex shrink-0 items-center gap-1" title={t("editor.pool.show")} onClick={onToggleMonitor}><PanelLeftOpen className="size-4" />{t("editor.tabs.media")}</button>}
                        <span className="rounded border border-amber-700 bg-amber-950/40 px-1.5 text-amber-300">{mode === "review" ? t("editor.rough.review") : t("editor.rough.program")}</span>
                        <span className="min-w-0 flex-1 truncate text-stone-800 dark:text-stone-200">
                            {activeItem ? (activeItem.kind === "placeholder" ? `${t("editor.rough.notUploaded")} · ${activeItem.shot}` : activeItem.title) : t("editor.rough.timelineEmpty")}
                        </span>
                        {canFrame && (draft ? <>
                            <span>{Math.round(draft.scale * 100)}%</span>
                            <button type="button" onClick={() => setDraft(null)}>{t("common.cancel")}</button>
                            <button type="button" className="text-amber-500" onClick={applyFrame}>{t("editor.inspector.applyFrame")}</button>
                        </> : <button type="button" className="text-amber-500" onClick={beginFrame}>{t("editor.inspector.reframe")}</button>)}
                        <span className="shrink-0 tabular-nums text-stone-500 dark:text-stone-400">{formatTimecode(playhead / fps, fps)}</span>
                    </div>
                    <div className="editor-program-monitor relative min-h-0 flex-1">
                        <div ref={programPictureRef} className={cn("editor-program-picture", draft && "is-reframing")} onDoubleClick={beginFrame}>
                            <div className="editor-program-canvas" style={programContentBox ? { left: programContentBox.left, top: programContentBox.top, width: programContentBox.width, height: programContentBox.height, right: "auto", bottom: "auto" } : { aspectRatio: String(outputRatio) }}>
                            {activeItem?.kind === "placeholder" ? (
                                <div className="flex h-full flex-col items-center justify-center gap-1 text-sm text-stone-500">
                                    <span>{t("editor.rough.notUploaded")}</span>
                                    <span className="text-xs text-stone-600">{activeItem.shot}</span>
                                </div>
                            ) : activeItem?.importKind === "video" && activeItem.url ? (
                                <>
                                    <video ref={programVideo} onLoadedMetadata={({ currentTarget: v }) => setSourceRatio(v.videoWidth / v.videoHeight)} playsInline crossOrigin={mediaCrossOrigin(activeItem.url)} className="editor-program-media" style={{ ...programMediaStyle, opacity: graded ? 0 : programMediaStyle.opacity }} />
                                    <canvas ref={programFrameRef} className={cn("editor-program-media pointer-events-none", frameHold ? "opacity-100" : "opacity-0")} style={{ ...programMediaStyle, opacity: frameHold && activeClip && !graded ? programMediaStyle.opacity : 0 }} />
                                    {activeLut ? <LutPreview lut={activeLut} getSource={() => programVideo.current} onStatus={setLutStatus} className="editor-program-media pointer-events-none" style={programMediaStyle} /> : null}
                                </>
                            ) : activeItem?.importKind === "image" && activeItem.url ? (
                                <>
                                    <img ref={programImageRef} onLoad={({ currentTarget: img }) => setSourceRatio(img.naturalWidth / img.naturalHeight)} crossOrigin={mediaCrossOrigin(activeItem.url)} src={activeItem.url} alt={activeItem.title} className="editor-program-media" style={{ ...programMediaStyle, opacity: graded ? 0 : programMediaStyle.opacity }} />
                                    {activeLut ? <LutPreview lut={activeLut} getSource={() => programImageRef.current} onStatus={setLutStatus} className="editor-program-media pointer-events-none" style={programMediaStyle} /> : null}
                                </>
                            ) : (
                                <div className="flex h-full items-center justify-center text-sm text-stone-600">{t("editor.rough.previewHint")}</div>
                            )}
                            {activeLut && lutStatus === "failed" ? <div className="pointer-events-none absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] text-amber-300">{t("editor.color.previewUnavailable")}</div> : null}
                            {activeCaption ? (
                                <div
                                    className="pointer-events-none absolute max-w-[84%] -translate-x-1/2 -translate-y-1/2 whitespace-pre-line text-center leading-tight"
                                    style={{
                                        left: `${effectiveCaptionStyle.x * 100}%`,
                                        top: `${effectiveCaptionStyle.y * 100}%`,
                                        color: effectiveCaptionStyle.color,
                                        fontFamily: effectiveCaptionStyle.fontFamily,
                                        fontSize: Math.max(10, effectiveCaptionStyle.fontSize * ((programContentBox?.height ?? 720) / 720)),
                                        fontWeight: effectiveCaptionStyle.bold ? 700 : 400,
                                        textShadow: effectiveCaptionStyle.shadow ? "0 2px 6px rgba(0,0,0,.85)" : "none",
                                        WebkitTextStroke: effectiveCaptionStyle.outline ? `2px ${effectiveCaptionStyle.outlineColor}` : undefined,
                                    }}
                                >
                                    {activeCaption.text}
                                </div>
                            ) : null}
                            {draft && <div ref={frameHandle} className="editor-frame-handle" title={t("editor.inspector.reframeHint")}
                                onPointerDown={(e) => {
                                    if (e.button !== 0) return;
                                    e.preventDefault();
                                    e.currentTarget.setPointerCapture(e.pointerId);
                                    drag.current = { x: e.clientX, y: e.clientY, value: draft };
                                }}
                                onPointerMove={(e) => {
                                    if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                                    const box = e.currentTarget.getBoundingClientRect();
                                    const start = drag.current;
                                    setDraft(panFrame(start.value, layout, (e.clientX - start.x) / box.width, (e.clientY - start.y) / box.height));
                                }}
                                onLostPointerCapture={() => { drag.current = null; }}
                                onDoubleClick={(e) => { e.stopPropagation(); setDraft({ ...centered, opacity: draft.opacity }); }}
                            />}
                            </div>
                        </div>
                        <MasterMeter levels={masterMeters} />
                    </div>
                </div>
            </div>

            <TransportBar playhead={playhead} playing={playing} totalFrames={totalFrames} fps={fps} onSeek={seek} onStep={step} onToggle={toggle} />

            {!timelineHidden && <WorkspaceDivider panel="timeline" />}
            {timelineHidden && mode === "color" ? (
                <div className="editor-color-bottom-panel">
                    <ColorGradeInspector
                        clip={selectedClip}
                        horizontal
                        onChange={(colorGrade) => {
                            if (!selectedClip) return;
                            commitClips((previous) => previous.map((clip) => (clip.id === selectedClip.id ? { ...clip, colorGrade } : clip)));
                        }}
                    />
                </div>
            ) : timelineHidden ? null : <div className="editor-timeline-panel">
                <div className="editor-timeline-toolbar">
                    {editable ? (
                        <>
                            <button type="button" className="rounded px-1.5 py-1 text-[10px] text-emerald-600 hover:bg-black/5 dark:text-emerald-400 dark:hover:bg-white/10" title={t("editor.rough.markIn")} onClick={markIn}>
                                {t("editor.rough.inPointShort")}
                            </button>
                            <button type="button" className="rounded px-1.5 py-1 text-[10px] text-rose-500 hover:bg-black/5 dark:text-rose-400 dark:hover:bg-white/10" title={t("editor.rough.markOut")} onClick={markOut}>
                                {t("editor.rough.outPointShort")}
                            </button>
                            <button
                                type="button"
                                className="grid size-6 place-items-center rounded text-stone-400 hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10"
                                title={t("editor.rough.clearInOut")}
                                disabled={inFrame === null && outFrame === null}
                                onClick={clearInOut}
                            >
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
                            <button type="button" className="flex items-center gap-1 rounded px-1.5 py-1 hover:bg-black/5 dark:hover:bg-white/10" title={selectedTrack ? t("editor.rough.deleteTrackHint") : t("editor.rough.delete")} onClick={remove}>
                                <Trash2 className="size-3.5" /> {t("editor.rough.delete")}
                            </button>
                            <button type="button" className="flex items-center gap-1 rounded px-1.5 py-1 hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10" title={t("editor.rough.rippleDelete")} disabled={!selectedClipIds.size || Boolean(selectedTrack)} onClick={rippleDelete}>
                                <MoveHorizontal className="size-3.5" /> {t("editor.rough.rippleDelete")}
                            </button>
                            <span className="ml-2 text-stone-500 dark:text-stone-600">{t("editor.rough.dragHint")}</span>
                        </>
                    ) : (
                        <span className="ml-2 text-stone-500 dark:text-stone-600">{t("editor.rough.reviewHint")}</span>
                    )}
                    {building ? (
                        <div className="flex items-center gap-2 text-amber-500">
                            <span>
                                {t("editor.rough.building")} {buildProgress.done}/{buildProgress.total}
                            </span>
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
                        onClick={() =>
                            setExtraTracks((previous) => {
                                const next = new Set(previous);
                                if (!shownVideoTracks.includes("V2")) next.add("V2");
                                else if (!shownVideoTracks.includes("V3")) next.add("V3");
                                return next;
                            })
                        }
                    >
                        <Plus className="size-3.5" />
                    </button>
                    <button type="button" className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] hover:bg-black/5 dark:hover:bg-white/10" title={t("editor.rough.insertGap")} onClick={() => setGapOpen(true)}>
                        <MoveHorizontal className="size-3.5" /> {t("editor.rough.insertGap")}
                    </button>
                    <button type="button" className="rounded px-1.5 py-1 text-[10px] text-amber-400 hover:bg-amber-500/10" title={t("editor.captions.addAtPlayhead")} onClick={() => onAddCaption?.(playheadRef.current)}>
                        {t("editor.captions.add")}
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
                    <button
                        type="button"
                        className={cn("rounded px-1.5 py-1 text-[10px]", preventPageZoom ? "bg-amber-500/15 text-amber-400" : "hover:bg-black/5 dark:hover:bg-white/10")}
                        title={t("editor.rough.preventPageZoomHint")}
                        onClick={onTogglePreventPageZoom}
                    >
                        {t(preventPageZoom ? "editor.rough.preventPageZoomOn" : "editor.rough.preventPageZoomOff")}
                    </button>
                    <button type="button" className="grid size-6 place-items-center rounded hover:bg-black/5 dark:hover:bg-white/10" onClick={() => setPxPerFrame((value) => Math.max(0.5, value - 0.5))}>
                        <ZoomOut className="size-3.5" />
                    </button>
                    <span className="w-8 text-center tabular-nums">{pxPerFrame.toFixed(1)}</span>
                    <button type="button" className="grid size-6 place-items-center rounded hover:bg-black/5 dark:hover:bg-white/10" onClick={() => setPxPerFrame((value) => Math.min(8, value + 0.5))}>
                        <ZoomIn className="size-3.5" />
                    </button>
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                    <div className="relative flex" style={{ width: timelineWidth + 176 }}>
                        <div className="sticky left-0 z-30 w-44 shrink-0 border-r border-[var(--editor-stroke)] bg-[var(--editor-panel)] shadow-[4px_0_8px_rgba(0,0,0,0.08)]">
                            <div className="h-6 border-b border-stone-200 dark:border-stone-800" />
                            {captions.length ? (
                                <div className={cn("editor-track-header", captionTrackHidden && "editor-track-header-hidden")} role="button" onClick={() => onSelectCaption?.(selectedCaptionId ? captions.find((caption) => caption.id === selectedCaptionId) || null : null)}>
                                    <span className="editor-track-kind bg-amber-700">C</span>
                                    <span className="min-w-0 flex-1">{t("editor.captions.title")}</span>
                                    <button type="button" className={cn("editor-track-visibility", captionTrackLocked && "editor-track-lock-on")} title={t(captionTrackLocked ? "editor.rough.unlockTrack" : "editor.rough.lockTrack")} onClick={(event) => { event.stopPropagation(); setCaptionTrackLocked((value) => !value); }}><Lock className="size-3" /></button>
                                    <button type="button" className="editor-track-visibility" title={t(captionTrackHidden ? "editor.rough.showTrack" : "editor.rough.hideTrack")} onClick={(event) => { event.stopPropagation(); setCaptionTrackHidden((value) => !value); }}>{captionTrackHidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}</button>
                                </div>
                            ) : null}
                            {trackRows.map((track) => {
                                const hidden = hiddenTracks.has(track);
                                const muted = mutedTracks.has(track);
                                const solo = soloTracks.has(track);
                                const locked = lockedTracks.has(track);
                                const label = trackLabels?.[track];
                                return (
                                    <TrackHeader
                                        key={track}
                                        track={track}
                                        label={label}
                                        hidden={hidden}
                                        muted={muted}
                                        solo={solo}
                                        locked={locked}
                                        selected={selectedTrack === track}
                                        onSelect={() => {
                                            setSelectedClipIds(new Set());
                                            setPrimaryClipId("");
                                            setSelectedTrack(track);
                                        }}
                                        onToggle={() =>
                                            setHiddenTracks((previous) => {
                                                const next = new Set(previous);
                                                if (next.has(track)) next.delete(track);
                                                else next.add(track);
                                                return next;
                                            })
                                        }
                                        onToggleMute={() => {
                                            setMutedTracks((previous) => {
                                                const next = new Set(previous);
                                                if (next.has(track)) next.delete(track);
                                                else next.add(track);
                                                return next;
                                            });
                                            onClipsChange?.();
                                        }}
                                        onToggleSolo={() => {
                                            setSoloTracks((previous) => {
                                                const next = new Set(previous);
                                                if (next.has(track)) next.delete(track);
                                                else next.add(track);
                                                return next;
                                            });
                                            onClipsChange?.();
                                        }}
                                        onToggleLock={() => {
                                            setLockedTracks((previous) => {
                                                const next = new Set(previous);
                                                if (next.has(track)) next.delete(track);
                                                else next.add(track);
                                                return next;
                                            });
                                            onClipsChange?.();
                                        }}
                                        meter={isAudioTrack(track) ? trackMeters[track] : undefined}
                                    />
                                );
                            })}
                        </div>
                        <div ref={lanesRef} className="relative min-w-0 flex-1" style={{ width: timelineWidth }}>
                            <TimelineRuler labels={labels} secondWidth={secondWidth} inFrame={inFrame} outFrame={outFrame} pxPerFrame={pxPerFrame} fps={fps} minorDivisions={minorDivisions} gridStyle={gridStyle} onPointerDown={beginScrub} />
                            {captions.length ? (
                                <div className={cn("editor-timeline-lane editor-caption-lane", captionTrackHidden && "opacity-20", captionTrackLocked && "editor-timeline-lane-locked")} onPointerDown={beginMarquee}>
                                    {captions.map((caption) => (
                                        <button
                                            key={caption.id}
                                            type="button"
                                            className={cn("editor-caption-block", selectedCaptionIds.has(caption.id) && "editor-caption-block-selected")}
                                            style={{ left: caption.start * pxPerFrame, width: Math.max(24, (caption.end - caption.start) * pxPerFrame) }}
                                            onPointerDown={(event) => {
                                                event.stopPropagation();
                                                const additive = event.ctrlKey || event.metaKey || event.shiftKey;
                                                selectCaption(caption, additive);
                                                if (additive) return;
                                                if (!editable || captionTrackLocked) return;
                                                if ([...selectedClipIds].some((id) => {
                                                    const selected = clipsRef.current.find((item) => item.id === id);
                                                    return selected && lockedTracksRef.current.has(selected.track);
                                                })) {
                                                    message.warning(t("editor.rough.trackLocked"));
                                                    return;
                                                }
                                                const startX = event.clientX;
                                                const origins = captions.filter((item) => selectedCaptionIds.has(item.id) || item.id === caption.id).map((item) => ({ ...item }));
                                                const draggedOrigins = selectedCaptionIds.has(caption.id) ? origins : [{ ...caption }];
                                                const origin = draggedOrigins.find((item) => item.id === caption.id) || { ...caption };
                                                const clipOrigins = selectedClipIds.size ? new Map(clipsRef.current.filter((item) => selectedClipIds.has(item.id)).map((item) => [item.id, { ...item }])) : new Map();
                                                const move = (moveEvent: PointerEvent) => {
                                                    const delta = Math.round((moveEvent.clientX - startX) / pxPerFrame);
                                                    const start = Math.max(0, snapCaptionFrame(origin.start + delta, caption.id));
                                                    const boundedDelta = start - origin.start;
                                                    const combinedMinStart = Math.min(...draggedOrigins.map((item) => item.start), ...[...clipOrigins.values()].map((item) => item.start));
                                                    const earliestDelta = Math.max(-combinedMinStart, boundedDelta);
                                                    onCaptionChange?.(captions.map((item) => {
                                                        const moved = draggedOrigins.find((candidate) => candidate.id === item.id);
                                                        return moved ? { ...moved, start: moved.start + earliestDelta, end: moved.end + earliestDelta } : item;
                                                    }));
                                                    if (clipOrigins.size) setClips((previous) => moveClipGroup(previous, clipOrigins, earliestDelta, trackRows, 0));
                                                };
                                                const up = () => {
                                                    window.removeEventListener("pointermove", move);
                                                    window.removeEventListener("pointerup", up);
                                                };
                                                window.addEventListener("pointermove", move);
                                                window.addEventListener("pointerup", up);
                                            }}
                                            title={caption.text}
                                        >
                                            {caption.text}
                                            <span
                                                className="editor-caption-trim editor-caption-trim-left"
                                                onPointerDown={(event) => {
                                                    event.stopPropagation();
                                                    if (captionTrackLocked) return;
                                                    if (!selectedCaptionIds.has(caption.id)) selectCaption(caption, false);
                                                    const startX = event.clientX;
                                                    const origin = { ...caption };
                                                    const move = (moveEvent: PointerEvent) => {
                                                        const start = Math.min(origin.end - 1, Math.max(0, snapCaptionFrame(origin.start + Math.round((moveEvent.clientX - startX) / pxPerFrame), caption.id)));
                                                        onCaptionChange?.(captions.map((item) => item.id === caption.id ? { ...origin, start } : item));
                                                    };
                                                    const up = () => {
                                                        window.removeEventListener("pointermove", move);
                                                        window.removeEventListener("pointerup", up);
                                                    };
                                                    window.addEventListener("pointermove", move);
                                                    window.addEventListener("pointerup", up);
                                                }}
                                            />
                                            <span
                                                className="editor-caption-trim editor-caption-trim-right"
                                                onPointerDown={(event) => {
                                                    event.stopPropagation();
                                                    if (captionTrackLocked) return;
                                                    if (!selectedCaptionIds.has(caption.id)) selectCaption(caption, false);
                                                    const startX = event.clientX;
                                                    const origin = { ...caption };
                                                    const move = (moveEvent: PointerEvent) => {
                                                        const end = Math.max(origin.start + 1, snapCaptionFrame(origin.end + Math.round((moveEvent.clientX - startX) / pxPerFrame), caption.id));
                                                        onCaptionChange?.(captions.map((item) => item.id === caption.id ? { ...origin, end } : item));
                                                    };
                                                    const up = () => {
                                                        window.removeEventListener("pointermove", move);
                                                        window.removeEventListener("pointerup", up);
                                                    };
                                                    window.addEventListener("pointermove", move);
                                                    window.addEventListener("pointerup", up);
                                                }}
                                            />
                                        </button>
                                    ))}
                                </div>
                            ) : null}
                            {trackRows.map((track) => {
                                const hidden = hiddenTracks.has(track);
                                const audio = isAudioTrack(track);
                                return (
                                    <div
                                        key={track}
                                        className={cn("editor-timeline-lane", hidden && "opacity-40", lockedTracks.has(track) && "editor-timeline-lane-locked", selectedTrack === track && "editor-timeline-lane-selected")}
                                        style={undefined}
                                        onPointerDown={beginMarquee}
                                        onDragOver={(event) => {
                                            const itemId = event.dataTransfer.types.includes("application/x-infinite-canvas-media") ? event.dataTransfer.getData("application/x-infinite-canvas-media") : "";
                                            if (!itemId && !event.dataTransfer.types.includes("text/plain")) return;
                                            event.preventDefault();
                                            event.dataTransfer.dropEffect = "copy";
                                        }}
                                        onDrop={(event) => void dropMedia(event, track)}
                                    >
                                        {clips
                                            .filter((clip) => clip.track === track)
                                            .map((clip) => {
                                                const item = itemById.get(clip.itemId);
                                                return (
                                                    <TimelineClipView
                                                        key={clip.id}
                                                        clip={clip}
                                                        item={item}
                                                        selected={selectedClipIds.has(clip.id)}
                                                        editable={editable && !lockedTracks.has(track)}
                                                        pxPerFrame={pxPerFrame}
                                                        fps={fps}
                                                        onSelect={(additive) => selectClip(clip.id, !!additive)}
                                                        onPick={() => {
                                                            setPlaying(false);
                                                            setPlayhead(clip.start);
                                                        }}
                                                        onLoad={() => {
                                                            selectOnly(clip.id);
                                                            onSelectItem(clip.itemId);
                                                        }}
                                                        onReplace={() => onRequestReplace?.(clip.itemId)}
                                                        onDrag={beginClipDrag}
                                                        onFadeDrag={beginFadeDrag}
                                                        audio={audio}
                                                    />
                                                );
                                            })}
                                        {audio && !clips.some((clip) => clip.track === track) ? <span className="absolute left-2 top-3 text-[10px] text-stone-500 dark:text-stone-600">{t("editor.rough.audioTrack")}</span> : null}
                                    </div>
                                );
                            })}
                            {inFrame !== null ? <div className="pointer-events-none absolute bottom-0 top-6 bg-black/20 dark:bg-black/45" style={{ left: 0, width: Math.max(0, inFrame * pxPerFrame) }} /> : null}
                            {outFrame !== null ? <div className="pointer-events-none absolute bottom-0 top-6 bg-black/20 dark:bg-black/45" style={{ left: outFrame * pxPerFrame, right: 0 }} /> : null}
                            {marquee ? <div className="pointer-events-none absolute z-20 border border-amber-500 bg-amber-500/10" style={{ left: marquee.left, top: marquee.top + 24, width: marquee.width, height: marquee.height }} /> : null}
                            <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-amber-500" style={{ left: playhead * pxPerFrame }}>
                                <span className="absolute -top-0.5 left-1/2 size-2 -translate-x-1/2 rotate-45 rounded-sm bg-amber-500" />
                                <span className="editor-playhead-timecode">{formatFrameTimecode(playhead, fps)}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>}
            <video ref={preloadVideoRef} className="hidden" preload="auto" muted playsInline />
            {audioTrackOrder.map((track) => (
                <audio
                    key={track}
                    ref={(element) => {
                        if (element) programAudioRefs.current.set(track, element);
                        else programAudioRefs.current.delete(track);
                    }}
                    className="hidden"
                    preload="auto"
                />
            ))}
            <Modal open={gapOpen} title={t("editor.rough.insertGap")} okText={t("editor.rough.insertGap")} cancelText={t("editor.submit.cancel")} onOk={insertGap} onCancel={() => setGapOpen(false)} destroyOnHidden>
                <div className="space-y-2 text-xs text-stone-500">
                    <div>{t("editor.rough.insertGapHint")}</div>
                    <InputNumber min={0.04} step={0.5} value={gapSeconds} onChange={(value) => setGapSeconds(Number(value) || 1)} addonAfter="s" />
                </div>
            </Modal>
        </div>
    );
});
