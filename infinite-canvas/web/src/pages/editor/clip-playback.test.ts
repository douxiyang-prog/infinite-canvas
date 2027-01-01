import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { clipPreviewVolume, clipSourceFrameAt, clipVideoOpacity, nextVideoCut, pictureAt, mediaFrameAt } from "./clip-playback";
import { captionRange, captionsToSrt, captionsToVtt, parseCaptionFile } from "./captions";
import { DEFAULT_COLOR_GRADE, exportColorGrade, gradePixel, hasColorGrade, parseCube } from "./color-grade";
import { availableAudioTrack, detachClipLink, linkedClipIds } from "./linked-clips";
import { waveformClipPath } from "./waveform-render";
import { meterLevelFromWaveform } from "./meter-level";
import { captionsInRange, isDragIntent, mixedMarqueeRows, moveClipGroup, pasteTimelineSelection, removeUnlockedClips, rippleDeleteClips, shiftClipsAfter, splitCaptions, timelineEndFrames } from "./timeline-selection";
import type { ReviewItem, TimelineClip } from "./types";

const base: TimelineClip = {
    id: "clip-1",
    itemId: "item-1",
    track: "V1",
    start: 24,
    duration: 120,
    inPoint: 48,
};

describe("caption shortcuts", () => {
    const lanes = [{ id: "C1" }, { id: "C2" }, { id: "C3", locked: true }];
    const text = { id: "text", start: 24, end: 72, track: "C1", text: "two\nlines", style: { bold: true } };
    const image = { id: "logo", start: 10, end: 50, track: "C2", text: "logo.png", imageId: "png", transform: { x: 0, y: 0, scale: 0.3, opacity: 0.7 } };

    test("splits selected text and image captions without empty halves", () => {
        const source = [text, image];
        const ids = new Set(["text", "logo"]);
        const result = splitCaptions(source, ids, 30);
        assert.deepEqual(result.captions.map((entry) => [entry.start, entry.end]), [[24, 30], [30, 72], [10, 30], [30, 50]]);
        assert.equal(new Set(result.captions.map((entry) => entry.id)).size, 4);
        assert.equal(result.right[0].text, text.text);
        assert.deepEqual(result.right[1].transform, image.transform);
        assert.equal(result.right[1].imageId, "png");
        assert.equal(splitCaptions(source, new Set(["text"]), 24).right.length, 0);
        assert.equal(splitCaptions(source, ids, 72).right.length, 0);
    });
    test("pastes one lane onto the active lane with independent styles and skips a locked destination", () => {
        const source = { clips: [], captions: [text] };
        const [pasted] = pasteTimelineSelection(source, 120, lanes[1], lanes, new Set()).captions;
        assert.notEqual(pasted.id, text.id);
        assert.notEqual(pasted.style, text.style);
        assert.deepEqual([pasted.track, pasted.start, pasted.end], ["C2", 120, 168]);
        assert.equal(pasteTimelineSelection(source, 0, lanes[2], lanes, new Set()).captions.length, 0);
    });
    test("mixed clips and captions preserve lanes and offsets with new link IDs", () => {
        const clips = [{ ...base, linkId: "pair" }, { ...base, id: "sound", track: "A1" as const, linkId: "pair" }];
        const captions = [{ ...text, clipId: base.id }, image, { ...text, track: "C3" }];
        const pasted = pasteTimelineSelection({ clips, captions }, 100, lanes[0], lanes, new Set());
        assert.deepEqual(pasted.captions.map((block) => [block.track, block.start, block.end]), [["C1", 114, 162], ["C2", 100, 140]]);
        assert.equal(pasted.clips[0].start, 114);
        assert.equal(pasted.captions[0].clipId, pasted.clips[0].id);
        assert.notEqual(pasted.clips[0].linkId, "pair");
        assert.equal(pasted.clips[0].linkId, pasted.clips[1].linkId);
        const partial = pasteTimelineSelection({ clips, captions }, 0, lanes[1], lanes, new Set(["A1"]));
        assert.equal(partial.clips.length, 1);
        assert.equal(partial.clips[0].linkId, undefined);
    });
});

describe("clip playback effects", () => {
    test("prepares the correct V1 segment beneath V2 even when all clips share a source", () => {
        const first = { ...base, start: 0, inPoint: 0, duration: 101 };
        const second = { ...first, id: "second", start: 101 };
        const upper = { ...first, track: "V2" as const, id: "upper", start: 46 };
        const clips = [first, second, upper];
        const tracks = ["V2", "V1"] as const;
        const items = new Map([[base.itemId, { importKind: "video" } as ReviewItem]]);
        assert.deepEqual(nextVideoCut(clips, tracks, items, 0, first), { clip: upper, frame: 46 });
        const next = nextVideoCut(clips, tracks, items, 46, upper);
        assert.deepEqual(next, { clip: second, frame: 147 });
        assert.equal(clipSourceFrameAt(next!.clip, next!.frame), 46);
        assert.equal(nextVideoCut(clips, tracks, items, 147, second), undefined);
    });
    test("prepares a moving picture across a gap and ignores images and hidden tracks", () => {
        const upper = { ...base, id: "upper", track: "V2" as const, start: 47, duration: 52 };
        const overlay = { ...base, id: "overlay", itemId: "png", track: "V3" as const, start: 30 };
        const clips = [overlay, base, upper];
        const items = new Map([[base.itemId, { importKind: "video" } as ReviewItem], ["png", { importKind: "image" } as ReviewItem]]);
        const tracks = ["V3", "V2", "V1"] as const;
        assert.deepEqual(nextVideoCut(clips, tracks, items, 0), { clip: base, frame: 24 });
        assert.deepEqual(nextVideoCut(clips, tracks, items, 24, base), { clip: upper, frame: 47 });
        assert.deepEqual(nextVideoCut(clips, tracks, items, 47, upper), { clip: base, frame: 99 });
        assert.equal(nextVideoCut(clips, ["V3", "V1"], items, 24, base), undefined);
    });
    test("the continuous A1 clock crosses a V2 cut without resetting to its in point", () => {
        const audio = { ...base, track: "A1" as const, start: 101, inPoint: 0, duration: 101 };
        assert.equal(mediaFrameAt(audio, 1.8, 25), 146);
        assert.equal(mediaFrameAt(audio, 1.84, 25), 147);
        assert.equal(mediaFrameAt(audio, 1.88, 25), 148);
    });
    test("a trimmed V2 returns to the ongoing V1 at its current source frame, even with a later cut", () => {
        const lower = { ...base, start: 92, duration: 93, speed: 0.5 };
        const upper = { ...base, track: "V2" as const, id: "upper", start: 40, duration: 100, inPoint: 15, speed: 2 };
        const clips = [lower, upper, { ...base, id: "later", start: 185 }];
        const tracks = ["V2", "V1"] as const;
        const items = new Map<string, ReviewItem>();
        assert.equal(pictureAt(clips, tracks, items, 139)[0], upper);
        const cut = mediaFrameAt(upper, 8.65, 25);
        assert.equal(cut, 140);
        const next = pictureAt(clips, tracks, items, cut)[0];
        assert.equal(next, lower);
        assert.equal(clipSourceFrameAt(next, cut), 72);
        assert.equal(timelineEndFrames([lower, upper], [], 25), 185);
        assert.equal(pictureAt(clips, ["V1"], items, 139)[0], lower);
    });
    test("a V3 image preserves V2 playback, then the underlying V1", () => {
        const image = { ...base, id: "overlay", track: "V3" as const, itemId: "png" };
        const video = { ...base, id: "video", track: "V2" as const, duration: 25 };
        const items = new Map([["png", { importKind: "image" } as ReviewItem]]);
        const at = (frame: number) => pictureAt([base, image, video], ["V3", "V2", "V1"], items, frame);
        assert.deepEqual(at(35), [image, video]);
        assert.deepEqual(at(49), [image, base]);
        assert.deepEqual(at(144), []);
    });
    test("orders visible captions, trims to the export range and excludes image files from subtitles", () => {
        const blocks = [
            { id: "title", track: "C3", start: 50, end: 125, text: "3,2,1", style: { y: 0.3 } },
            { id: "hidden", track: "C2", start: 0, end: 75, text: "hidden" },
            { id: "image", track: "C1", imageId: "logo", start: 0, end: 50, text: "logo.png" },
        ];
        const selected = captionRange(blocks, [{ id: "C1" }, { id: "C2", hidden: true }, { id: "C3", locked: true }], 25, 100);
        assert.deepEqual(selected.map(({ id, start, end }) => [id, start, end]), [["image", 0, 25], ["title", 25, 75]]);
        assert.equal(selected[1].style.y, 0.3);
        assert.equal(captionsToVtt(selected, 25), "WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\n3,2,1\n");
        assert.deepEqual(mixedMarqueeRows(53, 95, 3, 2), { minCaptionRow: 1, maxCaptionRow: 1, minRow: 0, maxRow: -1 });
    });
    test("imports and exports subtitle tracks with frame timing", () => {
        const parsed = parseCaptionFile("1\n00:00:01,000 --> 00:00:03,500\nHello\nworld", 25);
        assert.equal(parsed.length, 1);
        assert.equal(parsed[0].start, 25);
        assert.equal(parsed[0].end, 88);
        assert.match(captionsToSrt(parsed, 25), /00:00:01,000 --> 00:00:03,520/);
        assert.match(captionsToVtt(parsed, 25), /^WEBVTT/);
    });
    test("applies the grade to pixels only when something is edited", () => {
        assert.equal(hasColorGrade(DEFAULT_COLOR_GRADE), false);
        assert.equal(hasColorGrade({ ...DEFAULT_COLOR_GRADE, exposure: 0.5 }), true);
        assert.equal(exportColorGrade(DEFAULT_COLOR_GRADE), undefined);
        assert.ok(gradePixel([0.5, 0.5, 0.5], { exposure: 0.5 })[0] > 0.6);
        assert.ok(gradePixel([0.2, 0.2, 0.2], { shadows: { x: 0.8, y: 0 } })[0] > 0.2);
        assert.deepEqual(gradePixel([0.2, 0.4, 0.6], { enabled: false, exposure: 1 }), [0.2, 0.4, 0.6]);
    });
    test("looks up every LUT entry with intensity instead of approximating", () => {
        // 交换红蓝的 2³ 查找表
        const lutText = "TITLE \"swap\"\nLUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1";
        const near = (actual: number[], expected: number[]) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-5, `${actual} != ${expected}`));
        near(gradePixel([0.8, 0.4, 0.2], { look: "file:swap", lutText }), [0.2, 0.4, 0.8]);
        near(gradePixel([0.8, 0.4, 0.2], { look: "file:swap", lutText, lookIntensity: 50 }), [0.5, 0.4, 0.5]);
        const exported = exportColorGrade({ look: "file:swap", lutText, lookIntensity: 50 });
        assert.equal(exported?.lookIntensity, 100);
        const baked = parseCube(exported?.lutText);
        assert.equal(baked?.size, 33);
        near(Array.from(baked!.data.slice(32 * 3, 33 * 3)), [0.5, 0, 0.5]);
    });
    test("selects clips and captions crossed by one marquee", () => {
        const range = mixedMarqueeRows(10, 130, 1, 3);
        assert.equal(range.minCaptionRow, 0);
        assert.equal(range.maxCaptionRow, 0);
        assert.equal(range.minRow, 0);
        assert.equal(range.maxRow, 1);
        const captions = [
            { id: "caption-1", start: 20, end: 60, text: "one" },
            { id: "caption-2", start: 100, end: 140, text: "two" },
        ];
        assert.deepEqual(captionsInRange(captions, 30, 90).map((caption) => caption.id), ["caption-1"]);
    });
    test("extends timeline duration to the end of caption content", () => {
        assert.equal(timelineEndFrames([base], [{ id: "caption-1", start: 100, end: 300, text: "long" }], 25), 300);
    });
    test("maps timeline frames through clip speed", () => {
        assert.equal(clipSourceFrameAt(base, 24), 48);
        assert.equal(clipSourceFrameAt(base, 48), 72);
        assert.equal(clipSourceFrameAt({ ...base, speed: 2 }, 48), 96);
        assert.equal(clipSourceFrameAt({ ...base, speed: 0.5 }, 48), 60);
    });

    test("combines gain with overlapping fades", () => {
        const clip = { ...base, gainDb: -6, fadeIn: 48, fadeOut: 48 };
        assert.equal(clipPreviewVolume(clip, 24), 0);
        assert.ok(Math.abs(clipPreviewVolume(clip, 72) - Math.pow(10, -6 / 20)) < 0.00001);
        assert.equal(clipPreviewVolume({ ...clip, gainDb: 0 }, 120), 0.5);
        assert.equal(clipPreviewVolume({ ...clip, gainDb: 12 }, 72), 1);
    });

    test("applies video fades without changing audio gain", () => {
        const clip = { ...base, transform: { scale: 1, x: 0, y: 0, opacity: 0.8 }, videoFadeIn: 24, videoFadeOut: 24 };
        assert.equal(clipVideoOpacity(clip, 24), 0);
        assert.equal(clipVideoOpacity(clip, 36), 0.4);
        assert.equal(clipVideoOpacity(clip, 132), 0.4);
    });

    test("moves audio clips within A1 and A2 without crossing into video", () => {
        const audio = { ...base, track: "A1" as const };
        const moved = moveClipGroup([audio], new Map([[audio.id, audio]]), 0, ["V1", "A1", "A2"], 1);
        assert.equal(moved[0].track, "A2");
        const clamped = moveClipGroup([audio], new Map([[audio.id, audio]]), 0, ["V1", "A1", "A2"], -3);
        assert.equal(clamped[0].track, "A1");
    });

    test("waits for a clear drag gesture before moving a selected clip", () => {
        assert.equal(isDragIntent(10, 10, 11, 12), false);
        assert.equal(isDragIntent(10, 10, 13, 10), true);
        assert.equal(isDragIntent(10, 10, 10, 14), true);
    });

    test("deletes selected unlocked clips while preserving locked tracks", () => {
        const clips = [
            { ...base, id: "v1" },
            { ...base, id: "a1", track: "A1" as const },
            { ...base, id: "a2", track: "A2" as const },
        ];
        const remaining = removeUnlockedClips(clips, new Set(["v1", "a1", "a2"]), new Set(["A1"]));
        assert.deepEqual(
            remaining.map((clip) => clip.id),
            ["a1"],
        );
    });

    test("ripple operations keep clips on locked tracks fixed", () => {
        const clips = [
            { ...base, id: "v1" },
            { ...base, id: "a1", track: "A1" as const },
        ];
        const shifted = shiftClipsAfter(clips, 0, 24, new Set(["A1"]));
        assert.equal(shifted[0].start, 48);
        assert.equal(shifted[1].start, 24);
    });

    test("ripple delete closes gaps after removed clips on the same track", () => {
        const clips = [
            { ...base, id: "removed", track: "V1" as const, start: 24, duration: 24 },
            { ...base, id: "later", track: "V1" as const, start: 72, duration: 24 },
            { ...base, id: "audio", track: "A1" as const, start: 72, duration: 24 },
        ];
        const next = rippleDeleteClips(clips, new Set(["removed"]), new Set());
        assert.equal(next.find((clip) => clip.id === "later")?.start, 48);
        assert.equal(next.find((clip) => clip.id === "audio")?.start, 72);
    });

    test("links a video and its audio and detaches them together", () => {
        const video = { ...base, id: "video", linkId: "linked-1" };
        const audio = { ...base, id: "audio", track: "A1" as const, linkId: "linked-1" };
        assert.deepEqual([...linkedClipIds([video, audio], ["video"])], ["video", "audio"]);
        const detached = detachClipLink([video, audio], "video");
        assert.equal(detached[0].linkId, undefined);
        assert.equal(detached[1].linkId, undefined);
    });

    test("edits linked video and audio independently", () => {
        const video = { ...base, id: "video", linkId: "linked-1" };
        const audio = { ...base, id: "audio", track: "A1" as const, linkId: "linked-1" };
        const moved = moveClipGroup([video, audio], new Map([["video", video]]), 25, ["V1", "V2", "V3", "A1", "A2"], 1);
        assert.equal(moved.find((clip) => clip.id === "video")?.track, "V2");
        assert.equal(moved.find((clip) => clip.id === "video")?.start, 49);
        assert.equal(moved.find((clip) => clip.id === "audio")?.start, 24);
        const removed = removeUnlockedClips([video, audio], new Set(["audio"]), new Set());
        assert.equal(removed.length, 1);
        assert.equal(removed[0].linkId, undefined);
    });

    test("chooses an available audio track for linked sound", () => {
        const occupied = { ...base, id: "audio", track: "A1" as const };
        assert.equal(availableAudioTrack([occupied], 24, 24), "A2");
        assert.equal(availableAudioTrack([{ ...occupied, start: 100 }], 24, 24), "A1");
        assert.equal(availableAudioTrack([], 24, 24, new Set(["A1", "A2"])), "A3");
        assert.equal(availableAudioTrack([{ ...occupied, track: "A1" }, { ...occupied, id: "audio-2", track: "A2" }], 24, 24), "A3");
    });

    test("maps a waveform to the clip source range", () => {
        const path = waveformClipPath(
            { version: 1, peaksPerSecond: 2, peaks: [0.1, 0.2, 0.4, 0.8, 0.3, 0.1], left: [0.1, 0.2, 0.4, 0.8, 0.3, 0.1], right: [0.1, 0.2, 0.4, 0.8, 0.3, 0.1], rms: [0.1, 0.2, 0.4, 0.8, 0.3, 0.1] },
            { sourceInSeconds: 1, durationSeconds: 1, speed: 2, width: 100, height: 40, gainDb: 0, samples: 3 },
        );
        assert.ok(path.startsWith("M0.00 40.00"));
        assert.match(path, /L100\.00/);
        assert.ok(path.endsWith(" Z"));
    });

    test("normalizes a quiet waveform across the available clip height", () => {
        const waveform = { version: 1 as const, peaksPerSecond: 4, peaks: [0.02, 0.03, 0.025, 0.04], left: [0.02, 0.03, 0.025, 0.04], right: [0.02, 0.03, 0.025, 0.04], rms: [0.02, 0.03, 0.025, 0.04] };
        const path = waveformClipPath(waveform, { sourceInSeconds: 0, durationSeconds: 1, speed: 1, width: 100, height: 40, gainDb: 0, samples: 4 });
        assert.ok(!path.includes("NaN"));
        assert.ok(path.split("L").some((point) => Number(point.split(" ")[1]) < 30));
    });

    test("reads the active audio meter level from waveform peaks", () => {
        const waveform = { version: 1 as const, peaksPerSecond: 4, peaks: [0.1, 0.5, 0.25, 0], left: [0.1, 0.5, 0.25, 0], right: [0.1, 0.5, 0.25, 0], rms: [0.1, 0.5, 0.25, 0] };
        const reading = meterLevelFromWaveform({ ...base, start: 0, duration: 25, inPoint: 0 }, waveform, 6);
        assert.ok(reading.db > -60);
        assert.equal(reading.clipped, false);
    });
});
