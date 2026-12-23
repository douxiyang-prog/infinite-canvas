import type { TimelineClip } from "./types";

export function availableAudioTrack(clips: TimelineClip[], start: number, duration: number, lockedTracks: Set<string> = new Set()) {
    return (["A1", "A2"] as const).find((track) => !lockedTracks.has(track) && !clips.some((clip) => clip.track === track && start < clip.start + clip.duration && start + duration > clip.start)) ?? null;
}

export function linkedClipIds(clips: TimelineClip[], ids: string[]) {
    const selected = new Set(ids);
    const links = new Set(clips.filter((clip) => selected.has(clip.id) && clip.linkId).map((clip) => clip.linkId));
    return new Set(clips.filter((clip) => selected.has(clip.id) || (clip.linkId && links.has(clip.linkId))).map((clip) => clip.id));
}

export function detachClipLink(clips: TimelineClip[], id: string) {
    const selected = clips.find((clip) => clip.id === id);
    if (!selected?.linkId) return clips;
    return clips.map((clip) => (clip.linkId === selected.linkId ? { ...clip, linkId: undefined } : clip));
}

export function linkedAudioClip(clips: TimelineClip[], clipId: string) {
    const selected = clips.find((clip) => clip.id === clipId);
    if (!selected?.linkId) return null;
    return clips.find((clip) => clip.id !== selected.id && clip.linkId === selected.linkId && (clip.track === "A1" || clip.track === "A2")) ?? null;
}

export function clearOrphanedLinks(clips: TimelineClip[]) {
    const counts = new Map<string, number>();
    clips.forEach((clip) => {
        if (clip.linkId) counts.set(clip.linkId, (counts.get(clip.linkId) ?? 0) + 1);
    });
    return clips.map((clip) => (clip.linkId && (counts.get(clip.linkId) ?? 0) < 2 ? { ...clip, linkId: undefined } : clip));
}
