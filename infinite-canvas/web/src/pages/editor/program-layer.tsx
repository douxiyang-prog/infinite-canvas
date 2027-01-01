import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { mediaCrossOrigin } from "@/services/api/media-cache";
import { clipPreviewVolume, clipSourceFrameAt, clipVideoOpacity } from "./clip-playback";
import { bakeGradeLut, hasColorGrade } from "./color-grade";
import { LutPreview } from "./lut-preview";
import { centered, frameLayout } from "./reframe";
import type { ClipTransform, ReviewItem, TimelineClip } from "./types";

type LayerProps = {
    item: ReviewItem;
    clip: TimelineClip;
    playhead: number;
    outputRatio: number;
    draft: ClipTransform | null;
    videoRef?: RefObject<HTMLVideoElement | null>;
    fps: number;
    playing: boolean;
    imageRef?: RefObject<HTMLImageElement | null>;
    standby: boolean;
    muted: boolean;
};

export function ProgramLayer({ item, clip, playhead, outputRatio, draft, videoRef: activeVideo, imageRef, standby, muted, fps, playing }: LayerProps) {
    const { t } = useTranslation();
    const ownVideo = useRef<HTMLVideoElement>(null);
    const videoRef = activeVideo ?? ownVideo;
    const ownImage = useRef<HTMLImageElement>(null);
    const image = imageRef ?? ownImage;
    const [ratio, setRatio] = useState(0);
    const [status, setStatus] = useState<"idle" | "ready" | "failed">("idle");
    const lut = useMemo(() => hasColorGrade(clip.colorGrade) ? bakeGradeLut(clip.colorGrade) : null, [clip.colorGrade]);
    const frame = useRef(playhead);
    frame.current = playhead;
    const isVideo = item.importKind === "video";
    // Position a clip only when its source or time mapping changes. A covered clip keeps
    // its decoder and playback position when it becomes the visible layer again.
    useLayoutEffect(() => {
        const video = videoRef.current;
        if (!video || !isVideo) return;
        video.defaultPlaybackRate = video.playbackRate = clip.speed ?? 1;
        const position = () => {
            const target = clipSourceFrameAt(clip, frame.current) / fps;
            if (video.currentTime !== target) video.currentTime = Math.min(target, video.duration || target);
        };
        if (video.readyState >= 1) position();
        else video.addEventListener("loadedmetadata", position, { once: true });
        return () => video.removeEventListener("loadedmetadata", position);
    }, [isVideo, item.url, clip.start, clip.inPoint, clip.speed, fps]);

    // Preload a future clip paused at its in point, then run it muted while covered.
    const running = playing && playhead >= clip.start;
    useLayoutEffect(() => {
        const video = videoRef.current;
        if (!video || !isVideo || !running) return;
        video.volume = clipPreviewVolume(clip, frame.current);
        void video.play().catch(() => {});
        return () => video.pause();
    }, [running, isVideo, item.url]);

    if (!item.url) return null;
    const framing = draft ?? clip.transform ?? centered;
    const layout = frameLayout(framing, ratio || outputRatio, outputRatio);
    const style: CSSProperties = {
        background: "transparent",
        visibility: standby ? "hidden" : undefined,
        opacity: clipVideoOpacity(clip, playhead),
        ...(framing.fit && ratio ? {
            width: layout.width * 100 + "%", height: layout.height * 100 + "%",
            left: layout.left * 100 + "%", top: layout.top * 100 + "%",
            maxWidth: "none", maxHeight: "none", objectFit: "fill" as const,
        } : { transform: `translate(${framing.x * 100}%, ${framing.y * 100}%) scale(${framing.scale})` }),
    };
    const original = lut && status === "ready" ? { ...style, opacity: 0 } : style;
    const props = { className: "editor-program-media", crossOrigin: mediaCrossOrigin(item.url), style: original } as const;
    return <>
        {isVideo ? (
            <video ref={videoRef} src={item.url} preload="auto" muted={muted} playsInline onLoadedMetadata={({ currentTarget: v }) => setRatio(v.videoWidth / v.videoHeight)} {...props} />
        ) : <img ref={image} onLoad={({ currentTarget: img }) => setRatio(img.naturalWidth / img.naturalHeight)} src={item.url} alt={item.title} {...props} />}
        {lut && <LutPreview lut={lut} getSource={() => item.importKind === "video" ? videoRef.current : image.current} onStatus={setStatus} className="editor-program-media pointer-events-none" style={style} />}
        {!standby && lut && status === "failed" && <div className="pointer-events-none absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-[11px] text-amber-300">{t("editor.color.previewUnavailable")}</div>}
    </>;
}
