import type { CaptionBlock, CaptionStyle } from "./types";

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

function srtTime(frames: number, fps: number) {
    const ms = Math.max(0, Math.round((frames / fps) * 1000));
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const s = Math.floor((ms % 60_000) / 1000);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}

export function captionsToSrt(captions: CaptionBlock[], fps: number) {
    return captions
        .slice()
        .sort((a, b) => a.start - b.start)
        .map((caption, index) => `${index + 1}\n${srtTime(caption.start, fps)} --> ${srtTime(caption.end, fps)}\n${caption.text.trim()}`)
        .join("\n\n");
}

export function captionsToVtt(captions: CaptionBlock[], fps: number) {
    return `WEBVTT\n\n${captionsToSrt(captions, fps).replace(/\d+\n/g, "").replaceAll(",", ".")}\n`;
}

function parseTime(value: string, fps: number) {
    const [h, m, rest] = value.trim().replace(",", ".").split(":");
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
        out.push({ id: crypto.randomUUID(), start: parseTime(startText, fps), end: parseTime(endText, fps), text });
    }
    return out;
}

