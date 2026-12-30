import { expect, test } from "bun:test";
import { buildFcpXml } from "../src/pages/editor/fcp-xml";
import { ratioFor, resolutionOptions, sequenceResolution } from "../src/pages/editor/sequence-format";

test("preserves short edge when switching sequence format and repairing legacy projects", () => {
    expect(sequenceResolution("9:16", "1920x1080")).toBe("1080x1920");
    expect(sequenceResolution("1:1", "2160x3840")).toBe("2160x2160");
    expect(sequenceResolution("16:9", "720x1280")).toBe("1280x720");
    expect(sequenceResolution("9:16")).toBe("1080x1920");
    expect(sequenceResolution(undefined, "2160x3840")).toBe("2160x3840");
    expect(sequenceResolution()).toBe("1920x1080");
});

test("every export preset matches the sequence and XML dimensions", () => {
    for (const ratio of ["16:9", "9:16", "1:1"] as const) {
        for (const { value } of resolutionOptions(ratio)) {
            expect(ratioFor(value)).toBe(ratio);
            expect(sequenceResolution(ratio, value)).toBe(value);
            const [width, height] = value.split("x");
            const xml = buildFcpXml({ name: "test", items: [], clips: [], fps: 25, resolution: value });
            expect(xml).toContain(`<format><samplecharacteristics><width>${width}</width><height>${height}</height>`);
        }
    }
});
