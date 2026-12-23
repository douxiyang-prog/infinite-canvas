import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { clipPreviewVolume, clipSourceFrameAt } from "./clip-playback";
import { availableAudioTrack, detachClipLink, linkedClipIds } from "./linked-clips";
import { waveformClipPath } from "./waveform-render";
import { meterLevelFromWaveform } from "./meter-level";
import { isDragIntent, moveClipGroup, removeUnlockedClips, shiftClipsAfter } from "./timeline-selection";
import type { TimelineClip } from "./types";

const base: TimelineClip = {
    id: "clip-1",
    itemId: "item-1",
    track: "V1",
    start: 24,
    duration: 120,
    inPoint: 48,
};

describe("clip playback effects", () => {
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

    test("links a video and its audio and detaches them together", () => {
        const video = { ...base, id: "video", linkId: "linked-1" };
        const audio = { ...base, id: "audio", track: "A1" as const, linkId: "linked-1" };
        assert.deepEqual([...linkedClipIds([video, audio], ["video"])], ["video", "audio"]);
        const detached = detachClipLink([video, audio], "video");
        assert.equal(detached[0].linkId, undefined);
        assert.equal(detached[1].linkId, undefined);
    });

    test("chooses an available audio track for linked sound", () => {
        const occupied = { ...base, id: "audio", track: "A1" as const };
        assert.equal(availableAudioTrack([occupied], 24, 24), "A2");
        assert.equal(availableAudioTrack([{ ...occupied, start: 100 }], 24, 24), "A1");
        assert.equal(availableAudioTrack([], 24, 24, new Set(["A1", "A2"])), null);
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
