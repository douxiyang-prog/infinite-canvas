import type { ClipTransform } from "./types";

export const centered: ClipTransform = { fit: "cover", x: 0, y: 0, scale: 1, opacity: 1 };

export function frameLayout(t: ClipTransform, sourceRatio: number, outputRatio: number) {
    const ratio = sourceRatio / outputRatio;
    const fill = t.fit === "cover";
    const zoom = fill ? Math.max(1, t.scale) : t.fit === "contain" ? 1 : t.scale;
    const width = (fill ? Math.max(1, ratio) : Math.min(1, ratio)) * zoom;
    const height = (fill ? Math.max(1, 1 / ratio) : Math.min(1, 1 / ratio)) * zoom;
    const travel = (size: number) => fill ? (1 - size) / 2 : t.fit === "free" ? 1 : 0;
    const dx = travel(width);
    const dy = travel(height);
    return { width, height, dx, dy, left: (1 - width) / 2 + t.x * dx, top: (1 - height) / 2 + t.y * dy };
}

export function panFrame(t: ClipTransform, layout: ReturnType<typeof frameLayout>, x: number, y: number) {
    const limit = t.fit === "cover" ? 1 : 2;
    const move = (start: number, delta: number, travel: number) => Math.abs(travel) < 1e-6 ? start : Math.min(limit, Math.max(-limit, start + delta / travel));
    return { ...t, x: move(t.x, x, layout.dx), y: move(t.y, y, layout.dy) };
}
