import assert from "node:assert/strict";
import { test } from "node:test";

import { exportArgs } from "./media-cache.js";

test("export graph mixes linked audio with speed gain and fades", () => {
    const args = exportArgs(
        ["video.mp4", "video.mp4", "music.wav"],
        [
            { type: "video", sourceIn: 1, timelineStart: 0, duration: 4, speed: 2 },
            { type: "audio", sourceIn: 1, timelineStart: 0, duration: 4, speed: 2, gainDb: -6, fadeIn: 0.5, fadeOut: 0.5 },
            { type: "audio", sourceIn: 0, timelineStart: 2, duration: 3, gainDb: 0 },
        ],
        1920,
        1080,
        25,
        5,
        "out.mp4",
    );
    const text = args.join(" ");
    assert.match(text, /-t 8 -i video\.mp4/);
    assert.match(text, /atempo=2/);
    assert.match(text, /volume=-6dB/);
    assert.match(text, /afade=t=in:st=0:d=0\.5/);
    assert.match(text, /afade=t=out:st=3\.5:d=0\.5/);
    assert.match(text, /adelay=2000\|2000/);
    assert.match(text, /amix=inputs=2:duration=longest:normalize=0/);
    assert.match(text, /-map \[mix\]/);
    assert.match(text, /-c:a aac/);
    assert.doesNotMatch(text, /-an/);
});

test("export graph keeps silent video export valid", () => {
    const args = exportArgs(["video.mp4"], [{ type: "video", sourceIn: 0, timelineStart: 0, duration: 2 }], 1280, 720, 25, 2, "silent.mp4");
    assert.match(args.join(" "), /-an/);
    assert.doesNotMatch(args.join(" "), /amix=/);
});

test("export graph applies a custom 3D LUT file", () => {
    const args = exportArgs(
        ["input.mp4"],
        [{
            type: "video",
            timelineStart: 0,
            duration: 1,
            sourceIn: 0,
            colorGrade: { enabled: true, look: "custom:cinema", lutPath: "C:\\cache\\cinema.cube" },
        }],
        1920,
        1080,
        25,
        1,
        "output.mp4",
    );
    const graph = String(args[args.indexOf("-filter_complex") + 1]);
    assert.match(graph, /lut3d=file=/);
});
