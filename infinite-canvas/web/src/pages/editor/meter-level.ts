import { clipPreviewVolume } from "./clip-playback";
import type { TimelineClip } from "./types";
import type { WaveformData } from "./waveform-render";

const floor = -60;
const editorFps = 25;

export function meterLevelFromWaveform(clip: TimelineClip, waveform: WaveformData, playhead: number) {
    const sourceSecond = (clip.inPoint + Math.max(0, playhead - clip.start) * (clip.speed ?? 1)) / editorFps;
    const hi = Math.min(waveform.peaks.length - 1, Math.floor(sourceSecond * waveform.peaksPerSecond));
    const lo = Math.max(0, Math.floor((sourceSecond - 0.03 * (clip.speed ?? 1)) * waveform.peaksPerSecond));
    if (hi < lo || hi < 0) return { linear: 0, db: floor, clipped: false };
    let peak = 0;
    for (let index = lo; index <= hi; index += 1) peak = Math.max(peak, waveform.peaks[index] ?? 0);
    const linear = peak * clipPreviewVolume(clip, playhead);
    const db = linear > 0 ? Math.max(floor, 20 * Math.log10(linear)) : floor;
    return { linear, db, clipped: db >= -0.1 };
}
