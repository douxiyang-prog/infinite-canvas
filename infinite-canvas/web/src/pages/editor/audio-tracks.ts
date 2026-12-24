import { isAudioTrackId, type AudioTrackId, type TimelineClip } from "./types";

export function audioTrackIds(clips: TimelineClip[], minimum = 2): AudioTrackId[] {
    const highest = Math.max(
        minimum,
        ...clips.filter((clip) => isAudioTrackId(clip.track)).map((clip) => Number(clip.track.slice(1))),
    );
    return Array.from({ length: highest }, (_, index) => `A${index + 1}` as AudioTrackId);
}

