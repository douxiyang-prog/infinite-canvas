import { expect, test } from "bun:test";
import { centered, frameLayout, panFrame } from "../src/pages/editor/reframe";

test("dragging left reveals the right edge without crossing the frame", () => {
    const start = frameLayout(centered, 16 / 9, 9 / 16);
    expect(start.height).toBe(1);
    const right = panFrame(centered, start, -4, 1);
    expect(right.x).toBe(1);
    expect(right.y).toBe(0);
    const end = frameLayout(right, 16 / 9, 9 / 16);
    expect(end.width + end.left).toBeCloseTo(1);
    expect(frameLayout({ ...right, x: -1 }, 16 / 9, 9 / 16).left).toBe(0);
});

test("zoom allows vertical travel and full view keeps both source edges", () => {
    const zoom = { ...centered, scale: 2 };
    const end = panFrame(zoom, frameLayout(zoom, 16 / 9, 9 / 16), 0, -0.5);
    expect(end.y).toBe(1);
    const fit = frameLayout({ ...centered, fit: "contain" }, 16 / 9, 9 / 16);
    expect(fit.width).toBe(1);
    expect(fit.height).toBeCloseTo(81 / 256);
    expect(fit.top).toBeCloseTo((1 - fit.height) / 2);
});
