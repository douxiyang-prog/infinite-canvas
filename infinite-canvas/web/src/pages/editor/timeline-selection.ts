import { clearOrphanedLinks } from "./linked-clips";
import { isAudioTrackId, type CaptionBlock, type TimelineClip } from "./types";

export type MarqueeRange = {
    startFrame: number;
    endFrame: number;
    minRow: number;
    maxRow: number;
};

export function isDragIntent(startX: number, startY: number, x: number, y: number, threshold = 3) {
    return Math.abs(x - startX) >= threshold || Math.abs(y - startY) >= threshold;
}

export function clipsInRange(clips: TimelineClip[], range: MarqueeRange, trackRows: string[]) {
    return clips.filter((clip) => {
        const row = trackRows.indexOf(clip.track);
        return row >= range.minRow && row <= range.maxRow && clip.start < range.endFrame && clip.start + clip.duration > range.startFrame;
    });
}

export function captionsInRange(captions: CaptionBlock[], startFrame: number, endFrame: number) {
    return captions.filter((caption) => caption.end >= startFrame && caption.start <= endFrame);
}

export function timelineEndFrames(clips: TimelineClip[], captions: CaptionBlock[], fps: number) {
    return Math.max(fps * 10, ...clips.map((clip) => clip.start + clip.duration), ...captions.map((caption) => caption.end));
}

export function mixedMarqueeRows(startY: number, endY: number, hasCaptions: boolean, trackCount: number, rowHeight = 52) {
    const minY = Math.min(startY, endY);
    const maxY = Math.max(startY, endY);
    const captionHeight = hasCaptions ? rowHeight : 0;
    const clipMinY = minY - captionHeight;
    const clipMaxY = maxY - captionHeight;
    return {
        hitsCaptions: captionHeight > 0 && minY <= captionHeight && maxY >= 0,
        minRow: Math.max(0, Math.floor(clipMinY / rowHeight)),
        maxRow: Math.min(trackCount - 1, Math.floor(clipMaxY / rowHeight)),
    };
}

export function moveClipGroup(clips: TimelineClip[], origins: Map<string, TimelineClip>, delta: number, trackRows: string[] = [], rowDelta = 0) {
    return clips.map((clip) => {
        const origin = origins.get(clip.id);
        if (!origin) return clip;
        let track = origin.track;
        if (rowDelta) {
            const audio = isAudioTrackId(origin.track);
            const nextRow = Math.max(0, Math.min(trackRows.length - 1, trackRows.indexOf(origin.track) + rowDelta));
            const nextTrack = trackRows[nextRow];
            if (nextTrack && isAudioTrackId(nextTrack) === audio) track = nextTrack as TimelineClip["track"];
        }
        return { ...clip, start: origin.start + delta, track };
    });
}

export function shiftClipsAfter(clips: TimelineClip[], atFrame: number, delta: number, lockedTracks: Set<string> = new Set()) {
    return clips.map((clip) => (clip.start >= atFrame && !lockedTracks.has(clip.track) ? { ...clip, start: clip.start + delta } : clip));
}

export function removeUnlockedClips(clips: TimelineClip[], clipIds: Set<string>, lockedTracks: Set<string>) {
    return clearOrphanedLinks(clips.filter((clip) => !clipIds.has(clip.id) || lockedTracks.has(clip.track)));
}

export function rippleDeleteClips(clips: TimelineClip[], clipIds: Set<string>, lockedTracks: Set<string>) {
    const removed = clips.filter((clip) => clipIds.has(clip.id) && !lockedTracks.has(clip.track));
    const remaining = clips.filter((clip) => !clipIds.has(clip.id) || lockedTracks.has(clip.track));
    return clearOrphanedLinks(
        remaining.map((clip) => {
            if (lockedTracks.has(clip.track)) return clip;
            const shift = removed.filter((item) => item.track === clip.track && item.start <= clip.start).reduce((total, item) => total + item.duration, 0);
            return shift ? { ...clip, start: Math.max(0, clip.start - shift) } : clip;
        }),
    );
}

export function clipsBefore(clips: TimelineClip[], frame: number) {
    return clips.filter((clip) => clip.start < frame);
}

export function clipsAfter(clips: TimelineClip[], frame: number) {
    return clips.filter((clip) => clip.start >= frame);
}
