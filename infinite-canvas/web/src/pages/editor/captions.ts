import type { CaptionBlock, CaptionStyle, CaptionTrack, ClipTransform } from "./types";

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
    fontFamily: "Arial",
    fontSize: 64,
    bold: true,
    color: "#ffffff",
    highlightColor: "#facc15",
    outline: true,
    outlineColor: "#111111",
    shadow: true,
    align: "center",
    x: 0.5,
    y: 0.8,
    revealWords: false,
};

export function normalizeCaptionStyle(style?: Partial<CaptionStyle>) {
    return { ...DEFAULT_CAPTION_STYLE, ...style };
}

export const DEFAULT_CAPTION_TRACKS: CaptionTrack[] = [{ id: "C1" }];
export const captionTrackId = (block: CaptionBlock) => block.track ?? "C1";
export const captionImageTransform: ClipTransform = { fit: "free", x: 0, y: 0, scale: 1, opacity: 1 };

export function nextCaptionTrack(tracks: CaptionTrack[]): CaptionTrack {
    const id = Math.max(0, ...tracks.map((track) => Number(track.id.slice(1)))) + 1;
    return { id: `C${id}`, style: { ...DEFAULT_CAPTION_STYLE, y: Math.max(0.1, DEFAULT_CAPTION_STYLE.y - tracks.length * 0.12) } };
}

export function visibleCaptions(blocks: CaptionBlock[], tracks: CaptionTrack[]) {
    return tracks.flatMap((track) => track.hidden ? [] : blocks.filter((block) => captionTrackId(block) === track.id).map((block) => ({
        ...block, style: normalizeCaptionStyle({ ...track.style, ...block.style }),
    })));
}

export function captionRange(blocks: CaptionBlock[], tracks: CaptionTrack[], start: number, end: number) {
    return visibleCaptions(blocks, tracks)
        .filter((block) => block.start < end && block.end > start)
        .map((block) => ({ ...block, start: Math.max(0, block.start - start), end: Math.min(block.end, end) - start }));
}

function srtTime(frames: number, fps: number) {
    const ms = Math.max(0, Math.round((frames / fps) * 1000));
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const s = Math.floor((ms % 60_000) / 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}

export function captionsToSrt(captions: CaptionBlock[], fps: number) {
    return captions
        .filter((block) => !block.imageId)
        .sort((a, b) => a.start - b.start)
        .map((caption, index) => `${index + 1}\n${srtTime(caption.start, fps)} --> ${srtTime(caption.end, fps)}\n${caption.text.trim()}`)
        .join("\n\n");
}

export function captionsToVtt(captions: CaptionBlock[], fps: number) {
    return `WEBVTT\n\n${captionsToSrt(captions, fps).replace(/^(\d{2,}:\d\d:\d\d),(\d{3} --> \d{2,}:\d\d:\d\d),(\d{3})$/gm, "$1.$2.$3")}\n`;
}

function parseTime(value: string, fps: number) {
    const parts = value.trim().replace(",", ".").split(":");
    const [h, m, rest] = parts.length === 2 ? ["0", ...parts] : parts;
    const seconds = Number(h) * 3600 + Number(m) * 60 + Number(rest);
    return Math.round(seconds * fps);
}

export function parseCaptionFile(content: string, fps: number): CaptionBlock[] {
    const blocks = content.replace(/^WEBVTT[^\n]*\n/i, "").trim().split(/\r?\n\r?\n/);
    const out: CaptionBlock[] = [];
    for (const block of blocks) {
        const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const timingIndex = lines.findIndex((line) => line.includes("-->"));
        if (timingIndex < 0) continue;
        const [startText, endText] = lines[timingIndex].split("-->").map((value) => value.trim().split(/\s+/)[0]);
        const text = lines.slice(timingIndex + 1).join("\n").trim();
        if (!text) continue;
        const start = parseTime(startText, fps);
        const end = parseTime(endText, fps);
        if (Number.isFinite(start) && start >= 0 && Number.isFinite(end) && end > start) out.push({ id: crypto.randomUUID(), start, end, text });
    }
    return out;
}

