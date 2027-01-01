import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { findFfmpeg } from "../cgtw/convert.js";
import { captionAss, assCaptionPosition, detectColorMatrix, escapeFfmpegFilterPath, exportArgs, parseFfmpegAudioProbe, parseProbeStreams, reserveVideoOutput } from "./media-cache.js";

test("video output stays in the selected folder and preserves existing files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-output-"));
    try {
        const original = path.join(dir, "时间线.mp4");
        fs.writeFileSync(original, "keep");
        assert.equal(reserveVideoOutput(dir, "时间线.mp4", "mp4"), path.join(dir, "时间线 (1).mp4"));
        assert.equal(reserveVideoOutput(dir, "时间线", "mp4"), path.join(dir, "时间线 (2).mp4"));
        assert.equal(fs.readFileSync(original, "utf8"), "keep");
        assert.equal(path.dirname(reserveVideoOutput(dir, "../test:01", "mov")), dir);
        assert.equal(reserveVideoOutput(dir, "CON", "mov"), path.join(dir, "_CON.mov"));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("parses ffmpeg audio probe metadata without ffprobe", () => {
    assert.deepEqual(parseFfmpegAudioProbe("Stream #0:0: Video: h264, 25 fps\nStream #0:1: Audio: aac, 48000 Hz, stereo, fltp"), { hasAudio: true, channels: 2, sampleRate: 48000, sourceFps: 25 });
    assert.deepEqual(parseFfmpegAudioProbe("Stream #0:0: Video: h264, 29.97 fps\nStream #0:1: Audio: pcm_s16le, 44100 Hz, mono"), { hasAudio: true, channels: 1, sampleRate: 44100, sourceFps: 29.97 });
});

test("reads silent video fps without an audio stream", () => {
    const expected = { hasAudio: false, channels: 0, sampleRate: 0, sourceFps: 25 };
    assert.deepEqual(parseFfmpegAudioProbe("Stream #0:0: Video: prores, 1920x1080, 25 fps, 25 tbr"), expected);
    assert.deepEqual(parseProbeStreams(JSON.stringify({ streams: [{ codec_type: "video", avg_frame_rate: "0/0", r_frame_rate: "25/1" }] })), expected);
    assert.equal(parseFfmpegAudioProbe("No such file or directory"), null);
});

test("keeps fractional source rates and ignores invalid rates", () => {
    const probe = (rate: string) => parseProbeStreams(JSON.stringify({ streams: [{ codec_type: "video", avg_frame_rate: rate, r_frame_rate: "0/0" }] }));
    assert.equal(probe("24000/1001")?.sourceFps, 24000 / 1001);
    assert.equal(parseFfmpegAudioProbe("Video: h264, 23.98 fps\n[Parsed_showinfo_0] config in time_base: 1/24000, frame_rate: 24000/1001")?.sourceFps, 24000 / 1001);
    assert.equal(probe("25/0"), null);
    assert.equal(probe("N/A"), null);
    assert.equal(parseProbeStreams(JSON.stringify({ streams: [{ codec_type: "audio", channels: 2, sample_rate: "48000" }] }))?.sourceFps, 0);
});

test("maps caption center coordinates into the export resolution", () => {
    assert.deepEqual(assCaptionPosition({ x: 0.6, y: 0.5, fontSize: 64 }, 1920, 1080), { x: 1152, y: 540, fontSize: 96 });
});

test("escapes Windows LUT paths for ffmpeg filter graphs", () => {
    assert.equal(escapeFfmpegFilterPath("C:\\Users\\小明\\cache dir\\cinema.cube"), "C\\:/Users/小明/cache dir/cinema.cube");
});

test("applies clip transform to export filters", () => {
    const args = exportArgs(
        ["video.mp4"],
        [{ type: "video", sourceIn: 0, timelineStart: 0, duration: 2, transform: { scale: 1.25, x: 0.1, y: -0.05, opacity: 0.6 } }],
        1920,
        1080,
        25,
        2,
        "transform.mp4",
    );
    const graph = String(args[args.indexOf("-filter_complex") + 1]);
    assert.match(graph, /scale=trunc\(iw\*1\.25\/2\)\*2/);
    assert.match(graph, /force_original_aspect_ratio=increase,crop=1920:1080/);
    assert.match(graph, /colorchannelmixer=aa=0\.6/);
    assert.match(graph, /overlay=x='.*1920\*0\.1.*1080\*-0\.05/);
});

test("applies video fades separately from audio fades", () => {
    const args = exportArgs(
        ["video.mp4"],
        [{ type: "video", sourceIn: 0, timelineStart: 0, duration: 2, videoFadeIn: 0.5, videoFadeOut: 0.5, videoFadeMode: "cross-dissolve" }],
        1920,
        1080,
        25,
        2,
        "fade.mp4",
    );
    const graph = String(args[args.indexOf("-filter_complex") + 1]);
    assert.match(graph, /fade=t=in:st=0:d=0\.5:alpha=1/);
    assert.match(graph, /fade=t=out:st=1\.5:d=0\.5:alpha=1/);
    assert.doesNotMatch(graph, /afade=/);
});

test("uses dip to black by default and dissolve only when requested", () => {
    const blackArgs = exportArgs(["video.mp4"], [{ type: "video", sourceIn: 0, timelineStart: 0, duration: 2, videoFadeIn: 0.5 }], 1280, 720, 25, 2, "black.mp4");
    const blackGraph = String(blackArgs[blackArgs.indexOf("-filter_complex") + 1]);
    assert.match(blackGraph, /fade=t=in:st=0:d=0\.5:color=black/);
    assert.doesNotMatch(blackGraph, /:alpha=1/);
    const dissolveArgs = exportArgs(["video.mp4"], [{ type: "video", sourceIn: 0, timelineStart: 0, duration: 2, videoFadeIn: 0.5, videoFadeMode: "cross-dissolve" }], 1280, 720, 25, 2, "dissolve.mp4");
    assert.match(String(dissolveArgs[dissolveArgs.indexOf("-filter_complex") + 1]), /fade=t=in:st=0:d=0\.5:alpha=1/);
});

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
    assert.equal(text.match(/apad=whole_dur=5/g)?.length, 2);
    assert.match(text, /amix=inputs=2:duration=longest,volume=2,atrim=0:5/);
    assert.doesNotMatch(text, /normalize=/);
    assert.match(text, /-map \[mix\]/);
    assert.match(text, /-c:a aac/);
    assert.doesNotMatch(text, /-an/);
});

test("export graph keeps silent video export valid", () => {
    const args = exportArgs(["video.mp4"], [{ type: "video", sourceIn: 0, timelineStart: 0, duration: 2 }], 1280, 720, 25, 2, "silent.mp4");
    assert.match(args.join(" "), /-an/);
    assert.doesNotMatch(args.join(" "), /amix=/);
});

test("export graph maps a single audio stream without amix", () => {
    const args = exportArgs(
        ["video.mp4", "video.mp4"],
        [
            { type: "video", sourceIn: 0, timelineStart: 0, duration: 2 },
            { type: "audio", sourceIn: 0, timelineStart: 0, duration: 2 },
        ],
        1280,
        720,
        25,
        2,
        "single-audio.mp4",
    );
    const graph = String(args[args.indexOf("-filter_complex") + 1]);
    assert.doesNotMatch(graph, /amix=/);
    assert.match(graph, /apad=whole_dur=2\[a1\]/);
    assert.match(graph, /\[a1\]atrim=0:2\[mix\]/);
    assert.match(args.join(" "), /-map \[mix\]/);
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
    assert.match(graph, /lut3d=file='C\\:\/cache\/cinema\.cube':interp=tetrahedral/);
    assert.match(graph, /format=gbrp,lut3d=/);
    assert.match(graph, /format=yuv444p/);
});

test("detects the source color matrix the way the browser does", () => {
    assert.equal(detectColorMatrix("Stream #0:0: Video: h264 (High), yuv420p(tv, bt709, progressive), 640x360"), "bt709");
    assert.equal(detectColorMatrix("Stream #0:0: Video: h264, yuv420p(tv, smpte170m), 1920x1080"), "bt601");
    assert.equal(detectColorMatrix("Stream #0:0: Video: h264 (avc1 / 0x31637661), yuv420p, 720x1280 [SAR 1:1]"), "bt709");
    assert.equal(detectColorMatrix("Stream #0:0: Video: h264, yuv420p, 640x360"), "bt601");
});

const ffmpeg = findFfmpeg();

test("mixed export preserves gain before, during and after an overlap", { skip: spawnSync(ffmpeg, ["-version"]).status !== 0 }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-mix-"));
    try {
        const run = (args: string[]) => {
            const result = spawnSync(ffmpeg, args, { windowsHide: true });
            assert.equal(result.status, 0, String(result.stderr).slice(-800));
            return result.stdout;
        };
        const source = path.join(dir, "tone.wav");
        run(["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1.5", source]);
        for (const ext of ["mp4", "mov"]) {
            const out = path.join(dir, "mix." + ext);
            run(exportArgs([source, source], [
                { type: "audio", sourceIn: 0, timelineStart: 0, duration: 1.5 },
                { type: "audio", sourceIn: 0, timelineStart: 0.5, duration: 0.5 },
            ], 160, 90, 25, 1.5, out));
            const pcm = run(["-v", "error", "-i", out, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"]);
            for (const [start, gain] of [[0.2, 1], [0.7, 2], [1.2, 1]]) {
                let power = 0;
                for (let i = 0; i < 4800; i++) power += pcm.readFloatLE((start * 48000 + i) * 4) ** 2;
                const rms = Math.sqrt(power / 4800);
                assert.ok(Math.abs(rms - gain * 0.125 / Math.SQRT2) < 0.01, `${ext} at ${start}s: ${rms}`);
            }
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("portrait reframe selects the original left, center and right pixels", { skip: spawnSync(ffmpeg, ["-version"]).status !== 0 }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-reframe-"));
    try {
        const run = (args: string[]) => {
            const result = spawnSync(ffmpeg, args, { windowsHide: true });
            assert.equal(result.status, 0, String(result.stderr).slice(-800));
            return result.stdout;
        };
        const source = path.join(dir, "source.mp4");
        const out = path.join(dir, "out.mp4");
        run(["-f", "lavfi", "-i", "color=green:s=480x270:d=0.2", "-vf", "drawbox=x=0:y=0:w=160:h=270:c=red:t=fill,drawbox=x=320:y=0:w=160:h=270:c=blue:t=fill", source]);
        for (const fit of ["cover", "contain", "free"] as const) {
            for (const x of fit === "cover" ? [-1, 0, 1] : [0]) {
                run(exportArgs([source], [{ type: "video", sourceIn: 0, timelineStart: 0, duration: 0.16, transform: { fit, x, scale: fit === "free" ? 2 : 1 } }], 144, 256, 25, 0.16, out));
                const rgb = run(["-v", "error", "-i", out, "-vf", "format=rgb24", "-frames:v", "1", "-f", "rawvideo", "-"]);
                const index = (128 * 144 + 72) * 3;
                const center = [...rgb.subarray(index, index + 3)];
                assert.equal(center.indexOf(Math.max(...center)), x + 1);
                assert.equal(rgb[0] + rgb[1] + rgb[2] < 20, fit !== "cover");
            }
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("runs the generated graph in real ffmpeg with intensity, fade, opacity and untagged HD input", { skip: spawnSync(ffmpeg, ["-version"]).status !== 0 }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-grade-"));
    try {
        const run = (args: string[]) => {
            const result = spawnSync(ffmpeg, args, { maxBuffer: 1 << 26 });
            assert.equal(result.status, 0, String(result.stderr).slice(-600));
            return result.stdout;
        };
        const pixel = (file: string) => {
            const out = run(["-v", "error", "-i", file, "-vf", "scale=in_color_matrix=bt709,format=rgb24", "-frames:v", "1", "-f", "rawvideo", "-"]);
            const offset = (360 * 1280 + 640) * 3;
            return [out[offset], out[offset + 1], out[offset + 2]];
        };
        const near = (actual: number[], expected: number[]) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= 5, `${actual} != ${expected}`));
        const source = path.join(dir, "source.mp4");
        const output = path.join(dir, "output.mp4");
        const lutPath = path.join(dir, "swap red blue.cube");
        fs.writeFileSync(lutPath, "LUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1\n");
        run(["-v", "error", "-f", "lavfi", "-i", "color=c=0x32A050:s=1280x720:r=25:d=0.2", "-vf", "format=rgb24,scale=out_color_matrix=bt709,format=yuv420p", "-crf", "1", source]);
        const grade = { look: "custom:swap", lutPath };
        const render = (patch: { lookIntensity?: number; fade?: number; opacity?: number }) => {
            const { opacity, ...gradePatch } = patch;
            run(exportArgs([source], [{ type: "video", sourceIn: 0, timelineStart: 0, duration: 0.2, sourceMatrix: "bt709", colorGrade: { ...grade, ...gradePatch }, transform: { opacity } }], 1280, 720, 25, 0.2, output));
            return pixel(output);
        };
        near(render({}), [80, 160, 50]);
        near(render({ lookIntensity: 50 }), [65, 160, 65]);
        near(render({ opacity: 0.5 }), [40, 80, 25]);
        near(render({ lookIntensity: 50, opacity: 0.5 }), [32, 80, 32]);
        assert.ok(render({ lookIntensity: 50, fade: 20 })[0] > 65);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("applies custom LUT intensity by blending against the original image", () => {
    const args = exportArgs(["input.mp4"], [{ type: "video", timelineStart: 0, duration: 1, sourceIn: 0, colorGrade: { look: "custom:look", lookIntensity: 50, lutPath: "C:\\cache\\look.cube" } }], 1280, 720, 25, 1, "out.mp4");
    const graph = String(args[args.indexOf("-filter_complex") + 1]);
    assert.match(graph, /blend=all_expr='A\*\(1-0\.5\)\+B\*0\.5'/);
});

test("renders transparent caption images between text layers without obscuring the video", { skip: spawnSync(ffmpeg, ["-version"]).status !== 0 }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-captions-"));
    const run = (args: string[]) => {
        const result = spawnSync(ffmpeg, ["-loglevel", "error", ...args], { windowsHide: true });
        assert.equal(result.status, 0, String(result.stderr).slice(-1000));
        return result.stdout;
    };
    try {
        const source = path.join(dir, "source.mp4");
        run(["-f", "lavfi", "-i", "color=c=blue:s=320x180:r=25:d=1", "-pix_fmt", "yuv420p", source]);
        const labels = [0.15, 0.7].map((x, i) => {
            const file = path.join(dir, `label${i}.ass`);
            const ass = captionAss([{ start: 0, end: 25, text: "TEST", style: { fontSize: 100, x, y: 0.25 } }], 320, 180, 25);
            fs.writeFileSync(file, ass);
            return { path: file, beforeClip: i + 1 };
        });
        for (const format of ["png", "webp"]) {
            const png = path.join(dir, "caption." + format);
            const image = path.join(dir, "download.input");
            run(["-f", "lavfi", "-i", "color=c=red@0:s=320x180,format=rgba,drawbox=x=0:y=0:w=120:h=90:color=red:t=fill:replace=1", "-frames:v", "1", png]);
            fs.copyFileSync(png, image);
            const out = path.join(dir, "result.mp4");
            run(exportArgs([source, image], [
                { type: "video", timelineStart: 0, duration: 1, sourceIn: 0 },
                { type: "image", captionImage: true, timelineStart: 0.2, duration: 0.4, sourceIn: 0, transform: { fit: "free" } },
            ], 320, 180, 25, 1, out, labels));
            const frame = (time: string) => run(["-ss", time, "-i", out, "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
            const bytes = frame("0.40");
            const pixel = (x: number, y: number, channel: number) => bytes[(y * 320 + x) * 3 + channel];
            assert.ok(pixel(12, 12, 0) > 220 && pixel(12, 12, 2) < 30, format + " opaque red");
            assert.ok(pixel(280, 130, 2) > 220 && pixel(280, 130, 0) < 30, format + " transparent blue");
            const white = (buffer: Buffer, left: number, right: number) => {
                for (let y = 20; y < 70; y++) for (let x = left; x < right; x++) {
                    if (buffer[(y * 320 + x) * 3 + 1] > 180) return true;
                }
                return false;
            };
            assert.ok(!white(bytes, 0, 120) && white(bytes, 165, 295));
            assert.ok(white(frame("0.60"), 0, 120));
            run(exportArgs([source, image], [
                { type: "video", timelineStart: 0, duration: 1, sourceIn: 0 },
                { type: "image", timelineStart: 0, duration: 1, sourceIn: 0, colorGrade: { enabled: true, saturation: 10 },
                    transform: { fit: "free", opacity: 0.5, scale: 0.5, x: 0.1, y: 0 } },
            ], 320, 180, 25, 1, out));
            const graded = frame("0.40");
            const red = (x: number) => graded[(60 * 320 + x) * 3];
            assert.ok(red(100) < 30 && red(125) > 100 && red(125) < 155 && red(220) < 30, format + " graded alpha and position");
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
