import { nanoid } from "nanoid";
import { captionTrackId } from "./captions";
import { clearOrphanedLinks } from "./linked-clips";
import { isAudioTrackId, type CaptionBlock, type CaptionTrack, type TimelineClip } from "./types";

export type TimelineSelection = { clips: TimelineClip[]; captions: CaptionBlock[] };

export function pasteTimelineSelection(source: TimelineSelection, at: number, lane: CaptionTrack, tracks: CaptionTrack[], locked: Set<string>): TimelineSelection {
    const origin = Math.min(...source.clips.map((clip) => clip.start), ...source.captions.map((block) => block.start));
    const delta = at - origin;
    const links = new Map<string, string>();
    const clipIds = new Map<string, string>();
    const clips = source.clips.filter((clip) => !locked.has(clip.track)).map((clip) => {
        const id = nanoid();
        clipIds.set(clip.id, id);
        if (clip.linkId && !links.has(clip.linkId)) links.set(clip.linkId, nanoid());
        return { ...clip, id, start: clip.start + delta, linkId: clip.linkId && links.get(clip.linkId) };
    });
    // A single caption lane can be pasted onto another lane. Keep multi-lane selections together.
    const retarget = !source.clips.length && new Set(source.captions.map(captionTrackId)).size === 1;
    const captions = source.captions.flatMap((block) => {
        const target = retarget ? lane : tracks.find((track) => track.id === captionTrackId(block));
        if (!target || target.locked) return [];
        return [{ ...block, id: nanoid(), track: target.id, clipId: block.clipId && clipIds.get(block.clipId), start: block.start + delta, end: block.end + delta }];
    });
    return structuredClone({ clips: clearOrphanedLinks(clips), captions });
}

export function splitCaptions(blocks: CaptionBlock[], ids: Set<string>, at: number) {
    const right: CaptionBlock[] = [];
    const captions = blocks.flatMap((block) => {
        if (!ids.has(block.id) || at <= block.start || at >= block.end) return [block];
        const part = { ...block, id: nanoid(), start: at };
        right.push(part);
        return [{ ...block, end: at }, part];
    });
    return { captions, right };
}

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
    return Math.max(0, ...clips.map((clip) => clip.start + clip.duration), ...captions.map((caption) => caption.end)) || fps * 10;
}

export function mixedMarqueeRows(startY: number, endY: number, captionCount: number, trackCount: number, rowHeight = 52) {
    const minY = Math.min(startY, endY);
    const maxY = Math.max(startY, endY);
    const captionHeight = captionCount * rowHeight;
    const clipMinY = minY - captionHeight;
    const clipMaxY = maxY - captionHeight;
    return {
        minCaptionRow: Math.max(0, Math.floor(minY / rowHeight)),
        maxCaptionRow: Math.min(captionCount - 1, Math.floor(maxY / rowHeight)),
        minRow: Math.max(0, Math.floor(clipMinY / rowHeight)),
        maxRow: Math.max(-1, Math.min(trackCount - 1, Math.floor(clipMaxY / rowHeight))),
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
