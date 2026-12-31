import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button, Modal, Segmented, Slider, Tooltip } from "antd";
import { ArrowLeftRight, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

type CompareMode = "dissolve" | "wipe";
const FRAME_STEP = 0.04;

/** 从节点工具条进入对比时，选择要作为旧版（上层）的另一个视频节点。 */
export function CanvasVideoComparePicker({ source, videos, onClose, onPick }: { source: CanvasNodeData | null; videos: CanvasNodeData[]; onClose: () => void; onPick: (oldNode: CanvasNodeData) => void }) {
    const { t } = useTranslation();
    const options = useMemo(
        () => videos.filter((node) => node.id !== source?.id && node.type === CanvasNodeType.Video && Boolean(node.metadata?.content)),
        [videos, source?.id],
    );
    return (
        <Modal title={t("canvas.compare.pickTitle")} open={Boolean(source)} centered footer={null} width="min(420px, calc(100vw - 32px))" destroyOnHidden transitionName="" maskTransitionName="" onCancel={onClose}>
            <div className="thin-scrollbar max-h-80 space-y-1 overflow-auto" data-canvas-no-zoom data-canvas-shortcuts-ignore>
                {options.length ? (
                    options.map((node) => (
                        <button key={node.id} type="button" className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 dark:hover:bg-white/10" onClick={() => onPick(node)}>
                            <video src={node.metadata?.content} muted playsInline preload="metadata" className="h-12 w-20 shrink-0 rounded bg-black object-cover" />
                            <span className="min-w-0 flex-1 truncate">{node.title || t("canvas.node.untitled")}</span>
                        </button>
                    ))
                ) : (
                    <div className="px-3 py-4 text-center text-sm opacity-60">{t("canvas.compare.noOtherVideo")}</div>
                )}
            </div>
        </Modal>
    );
}

export function CanvasVideoCompareDialog({ nodes, open, onClose }: { nodes: [CanvasNodeData, CanvasNodeData] | null; open: boolean; onClose: () => void }) {
    const { t } = useTranslation();
    // order[0] = 旧（上层），order[1] = 新（下层）
    const [order, setOrder] = useState(nodes);
    const [mode, setMode] = useState<CompareMode>("dissolve");
    const [mix, setMix] = useState(0.5);
    const [playing, setPlaying] = useState(false);
    const [playhead, setPlayhead] = useState(0);
    const [duration, setDuration] = useState(0);
    const topRef = useRef<HTMLVideoElement>(null);
    const bottomRef = useRef<HTMLVideoElement>(null);
    const timelineRef = useRef<HTMLDivElement>(null);
    const playheadRef = useRef(0);
    const endedRef = useRef<{ top: boolean; bottom: boolean }>({ top: false, bottom: false });

    const top = order?.[0] ?? null;
    const bottom = order?.[1] ?? null;

    useEffect(() => {
        if (!open) return;
        setOrder(nodes);
        setMode("dissolve");
        setMix(0.5);
        setPlaying(false);
        setPlayhead(0);
        setDuration(0);
        playheadRef.current = 0;
        endedRef.current = { top: false, bottom: false };
    }, [open, nodes]);

    useEffect(() => {
        const topVideo = topRef.current;
        const bottomVideo = bottomRef.current;
        if (!topVideo || !bottomVideo) return;
        if (playing) {
            void topVideo.play().catch(() => {});
            void bottomVideo.play().catch(() => {});
        } else {
            topVideo.pause();
            bottomVideo.pause();
        }
    }, [playing]);

    const seek = (time: number) => {
        const clamped = Math.max(0, Math.min(time, duration || time));
        const topVideo = topRef.current;
        const bottomVideo = bottomRef.current;
        if (topVideo && topVideo.readyState >= 1) topVideo.currentTime = Math.min(clamped, topVideo.duration || clamped);
        if (bottomVideo && bottomVideo.readyState >= 1) bottomVideo.currentTime = Math.min(clamped, bottomVideo.duration || clamped);
        playheadRef.current = clamped;
        setPlayhead(clamped);
    };

    const syncFromVideo = () => {
        const topVideo = topRef.current;
        const bottomVideo = bottomRef.current;
        playheadRef.current = Math.max(topVideo?.currentTime ?? 0, bottomVideo?.currentTime ?? 0);
        setPlayhead(playheadRef.current);
    };

    const syncAfterLoad = () => {
        const topVideo = topRef.current;
        const bottomVideo = bottomRef.current;
        const longest = Math.max(topVideo?.duration || 0, bottomVideo?.duration || 0);
        if (longest > 0) setDuration(longest);
        if (topVideo && bottomVideo && topVideo.readyState >= 1 && bottomVideo.readyState >= 1) {
            const target = playheadRef.current;
            if (target > 0) seek(target);
        }
    };

    const handleEnded = (which: "top" | "bottom") => {
        endedRef.current[which] = true;
        if (endedRef.current.top && endedRef.current.bottom) setPlaying(false);
    };

    const toggle = () => {
        const atEnd = duration > 0 && playheadRef.current >= duration - 0.01;
        if (atEnd) {
            endedRef.current = { top: false, bottom: false };
            seek(0);
        }
        setPlaying((value) => !value);
    };

    const swap = () => {
        setOrder((current) => (current ? [current[1], current[0]] : current));
        setPlaying(false);
    };

    const step = (delta: number) => {
        setPlaying(false);
        seek(playheadRef.current + delta);
    };

    const dragTimeline = (event: ReactPointerEvent) => {
        const bar = timelineRef.current;
        if (!bar || !duration) return;
        const rect = bar.getBoundingClientRect();
        seek(((event.clientX - rect.left) / rect.width) * duration);
    };

    const onTimelinePointerDown = (event: ReactPointerEvent) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        setPlaying(false);
        dragTimeline(event);
    };

    const topStyle = mode === "dissolve" ? { opacity: mix } : { clipPath: `inset(0 ${(1 - mix) * 100}% 0 0)` };

    return (
        <Modal title={t("canvas.compare.title")} open={open && Boolean(order)} centered footer={null} width="min(880px, calc(100vw - 32px))" destroyOnHidden transitionName="" maskTransitionName="" onCancel={onClose}>
            <div className="space-y-3 select-none" data-canvas-no-zoom data-canvas-shortcuts-ignore>
                <div className="relative mx-auto aspect-video w-full overflow-hidden rounded-xl bg-black" style={{ maxHeight: "56vh", maxWidth: "calc(56vh * 16 / 9)" }}>
                    {bottom?.metadata?.content ? (
                        <video
                            key="compare-bottom"
                            ref={bottomRef}
                            src={bottom.metadata.content}
                            muted
                            playsInline
                            preload="auto"
                            className="absolute inset-0 h-full w-full object-contain"
                            onLoadedMetadata={syncAfterLoad}
                            onTimeUpdate={syncFromVideo}
                            onEnded={() => handleEnded("bottom")}
                        />
                    ) : null}
                    {top?.metadata?.content ? (
                        <video
                            key="compare-top"
                            ref={topRef}
                            src={top.metadata.content}
                            muted
                            playsInline
                            preload="auto"
                            className="absolute inset-0 h-full w-full object-contain"
                            style={topStyle}
                            onLoadedMetadata={syncAfterLoad}
                            onTimeUpdate={syncFromVideo}
                            onEnded={() => handleEnded("top")}
                        />
                    ) : null}
                    {mode === "wipe" ? <div className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-[0_0_0_1px_rgba(0,0,0,.35)]" style={{ left: `${mix * 100}%` }} /> : null}
                    <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{t("canvas.compare.old")} · {top?.title}</span>
                    <span className="absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{t("canvas.compare.new")} · {bottom?.title}</span>
                </div>
                <div className="flex items-center gap-3">
                    <span className="shrink-0 text-[11px] opacity-60">{t("canvas.compare.old")}</span>
                    <Slider className="min-w-0 flex-1" min={0} max={1} step={0.01} value={mix} onChange={setMix} tooltip={{ formatter: (value) => `${Math.round((value ?? 0) * 100)}%` }} />
                    <span className="shrink-0 text-[11px] opacity-60">{t("canvas.compare.new")}</span>
                </div>
                <div ref={timelineRef} className="relative h-8 cursor-pointer select-none" onPointerDown={onTimelinePointerDown} onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && dragTimeline(event)}>
                    <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-black/10 dark:bg-white/10" />
                    <div className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-amber-500" style={{ width: `${duration ? (playhead / duration) * 100 : 0}%` }} />
                    <div className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-500" style={{ left: `${duration ? (playhead / duration) * 100 : 0}%` }} />
                </div>
                <div className="flex items-center justify-center gap-2">
                    <Segmented
                        size="small"
                        value={mode}
                        onChange={(value) => setMode(value as CompareMode)}
                        options={[
                            { label: t("canvas.compare.dissolve"), value: "dissolve" },
                            { label: t("canvas.compare.wipe"), value: "wipe" },
                        ]}
                    />
                    <Tooltip title={t("canvas.compare.swap")}>
                        <Button type="text" icon={<ArrowLeftRight className="size-4" />} aria-label={t("canvas.compare.swap")} onClick={swap} />
                    </Tooltip>
                    <Tooltip title={t("canvas.compare.stepBack")}>
                        <Button type="text" icon={<SkipBack className="size-4" />} aria-label={t("canvas.compare.stepBack")} onClick={() => step(-FRAME_STEP)} />
                    </Tooltip>
                    <Tooltip title={playing ? t("canvas.compare.pause") : t("canvas.compare.play")}>
                        <Button type="primary" shape="circle" icon={playing ? <Pause className="size-4" /> : <Play className="size-4" />} aria-label={playing ? t("canvas.compare.pause") : t("canvas.compare.play")} onClick={toggle} />
                    </Tooltip>
                    <Tooltip title={t("canvas.compare.stepForward")}>
                        <Button type="text" icon={<SkipForward className="size-4" />} aria-label={t("canvas.compare.stepForward")} onClick={() => step(FRAME_STEP)} />
                    </Tooltip>
                    <span className="tabular-nums text-sm opacity-70">{formatTime(playhead)} / {formatTime(duration)}</span>
                </div>
            </div>
        </Modal>
    );
}

function formatTime(seconds: number) {
    const total = Math.max(0, Math.floor(seconds));
    const mm = String(Math.floor(total / 60)).padStart(2, "0");
    const ss = String(total % 60).padStart(2, "0");
    return `${mm}:${ss}`;
}
