import type { WaveformData } from "./waveform-render";

const waveformCache = new Map<string, WaveformData>();

export function getCachedWaveform(key: string) {
    return waveformCache.get(key);
}

export function setCachedWaveform(key: string, waveform: WaveformData) {
    waveformCache.set(key, waveform);
}

export function deleteCachedWaveform(key: string) {
    waveformCache.delete(key);
}
