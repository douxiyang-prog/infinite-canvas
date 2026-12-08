import type { TimelineClip } from "./types";

export type MarqueeRange = {
    startFrame: number;
    endFrame: number;
    minRow: number;
    maxRow: number;
};

export function clipsInRange(clips: TimelineClip[], range: MarqueeRange, trackRows: string[]) {
    return clips.filter((clip) => {
        const row = trackRows.indexOf(clip.track);
        return row >= range.minRow && row <= range.maxRow && clip.start < range.endFrame && clip.start + clip.duration > range.startFrame;
    });
}

export function moveClipGroup(clips: TimelineClip[], origins: Map<string, TimelineClip>, delta: number, trackRows: string[] = [], rowDelta = 0) {
    return clips.map((clip) => {
        const origin = origins.get(clip.id);
        if (!origin) return clip;
        let track = origin.track;
        if (rowDelta && origin.track !== "A1") {
            const nextRow = Math.max(0, Math.min(trackRows.length - 1, trackRows.indexOf(origin.track) + rowDelta));
            const nextTrack = trackRows[nextRow];
            if (nextTrack && nextTrack !== "A1") track = nextTrack as TimelineClip["track"];
        }
        return { ...clip, start: origin.start + delta, track };
    });
}

export function shiftClipsAfter(clips: TimelineClip[], atFrame: number, delta: number) {
    return clips.map((clip) => (clip.start >= atFrame ? { ...clip, start: clip.start + delta } : clip));
}

export function clipsBefore(clips: TimelineClip[], frame: number) {
    return clips.filter((clip) => clip.start < frame);
}

export function clipsAfter(clips: TimelineClip[], frame: number) {
    return clips.filter((clip) => clip.start >= frame);
}
