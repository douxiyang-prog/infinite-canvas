export type WaveformData = { version: 1; peaksPerSecond: number; peaks: number[]; left: number[]; right: number[]; rms: number[] };

export function waveformClipPath(waveform: WaveformData, options: { sourceInSeconds: number; durationSeconds: number; speed: number; width: number; height: number; gainDb: number; samples?: number }) {
    const samples = Math.max(2, options.samples ?? Math.round(options.width));
    const values = waveform.rms.length ? waveform.rms : waveform.peaks;
    const gain = Math.pow(10, options.gainDb / 20);
    const sourceStartIndex = Math.max(0, Math.floor(options.sourceInSeconds * waveform.peaksPerSecond));
    const sourceEndIndex = Math.min(values.length, Math.max(sourceStartIndex + 1, Math.ceil((options.sourceInSeconds + options.durationSeconds * options.speed) * waveform.peaksPerSecond)));
    let rangePeak = 0;
    for (let index = sourceStartIndex; index < sourceEndIndex; index += Math.max(1, Math.floor((sourceEndIndex - sourceStartIndex) / 1000))) {
        rangePeak = Math.max(rangePeak, values[index] ?? 0);
    }
    const lift = rangePeak > 0.00001 ? Math.min(100, Math.max(2, 0.72 / rangePeak)) : 2;
    const raw: number[] = [];
    for (let index = 0; index < samples; index += 1) {
        const fraction = index / (samples - 1);
        const sourceSecond = options.sourceInSeconds + fraction * options.durationSeconds * options.speed;
        const sourceIndex = Math.max(0, Math.min(values.length - 1, Math.round(sourceSecond * waveform.peaksPerSecond)));
        raw.push(values[sourceIndex] ?? 0);
    }
    const top = 0;
    const base = options.height;
    const room = Math.max(1, base - top);
    const points = raw.map((value, index) => {
        const start = Math.max(0, index - 2);
        const end = Math.min(raw.length - 1, index + 2);
        let sum = 0;
        for (let cursor = start; cursor <= end; cursor += 1) sum += raw[cursor] ?? 0;
        const smoothed = sum / (end - start + 1);
        return {
            x: (index / (samples - 1)) * options.width,
            y: base - Math.max(0.75, Math.min(1, smoothed * lift * gain) * room * 0.92),
        };
    });
    if (!points.length) return "";
    return `M${points[0].x.toFixed(2)} ${base.toFixed(2)} ${points.map((point) => `L${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(" ")} L${points[points.length - 1].x.toFixed(2)} ${base.toFixed(2)} Z`;
}
