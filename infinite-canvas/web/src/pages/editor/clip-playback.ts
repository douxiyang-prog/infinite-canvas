import type { TimelineClip } from "./types";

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
