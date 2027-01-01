import type { ReviewItem, TimelineClip, VideoTrackId } from "./types";

export function clipSourceFrameAt(clip: TimelineClip, timelineFrame: number) {
    return clip.inPoint + Math.max(0, timelineFrame - clip.start) * (clip.speed ?? 1);
}

export function clipPreviewVolume(clip: TimelineClip, playhead: number) {
    const elapsed = Math.max(0, playhead - clip.start);
    const remaining = Math.max(0, clip.start + clip.duration - playhead);
    const fadeIn = Math.max(0, clip.fadeIn ?? 0);
    const fadeOut = Math.max(0, clip.fadeOut ?? 0);
    const fade = Math.min(fadeIn > 0 ? elapsed / fadeIn : 1, fadeOut > 0 ? remaining / fadeOut : 1, 1);
    const gain = Math.pow(10, (clip.gainDb ?? 0) / 20);
    return Math.max(0, Math.min(1, gain * fade));
}

export function clipVideoOpacity(clip: TimelineClip, playhead: number) {
    const elapsed = Math.max(0, playhead - clip.start);
    const remaining = Math.max(0, clip.start + clip.duration - playhead);
    const fadeIn = Math.max(0, clip.videoFadeIn ?? 0);
    const fadeOut = Math.max(0, clip.videoFadeOut ?? 0);
    const fade = Math.min(fadeIn > 0 ? elapsed / fadeIn : 1, fadeOut > 0 ? remaining / fadeOut : 1, 1);
    return Math.max(0, Math.min(1, (clip.transform?.opacity ?? 1) * fade));
}

// Tracks arrive top first. Keep images over the underlying moving picture.
export function pictureAt(clips: TimelineClip[], tracks: readonly VideoTrackId[], items: Map<string, ReviewItem>, frame: number) {
    const layers: TimelineClip[] = [];
    for (const track of tracks) {
        const clip = clips.find((entry) => entry.track === track && entry.start <= frame && frame < entry.start + entry.duration);
        if (!clip) continue;
        layers.push(clip);
        if (items.get(clip.itemId)?.importKind !== "image") break;
    }
    return layers;
}

// A cut can be the start of a higher clip, or a return to a lower clip already in progress.
export function nextVideoCut(clips: TimelineClip[], tracks: readonly VideoTrackId[], items: Map<string, ReviewItem>, frame: number, current?: TimelineClip) {
    const above = current ? tracks.slice(0, tracks.findIndex((track) => track === current.track)) : tracks;
    let cut = current ? current.start + current.duration : Infinity;
    for (const clip of clips) {
        if (clip.start <= frame || clip.start >= cut || !above.some((track) => track === clip.track)) continue;
        if (items.get(clip.itemId)?.importKind === "video") cut = clip.start;
    }
    if (!Number.isFinite(cut)) return;
    const clip = pictureAt(clips, tracks, items, cut).find((entry) => items.get(entry.itemId)?.importKind === "video");
    if (clip && clip !== current) return { clip, frame: cut };
}

export function mediaFrameAt(clip: TimelineClip, seconds: number, fps: number) {
    const frame = clip.start + (seconds * fps - clip.inPoint) / (clip.speed ?? 1);
    // Re-evaluate every track at the cut, including clips that started earlier.
    return Math.min(clip.start + clip.duration, Math.max(clip.start, frame));
}
