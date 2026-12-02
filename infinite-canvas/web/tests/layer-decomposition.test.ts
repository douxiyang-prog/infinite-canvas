import { expect, test } from "bun:test";

import { getDefaultLayerOutputCount, getLayerDecompositionLimit, supportsLayerOutputLimit } from "../src/lib/canvas/canvas-layer-decomposition";

test("resolves layer decomposition limits from channel-qualified model ids", () => {
    expect(getLayerDecompositionLimit("channel::doubao-seedream-5-0-pro-260628")).toBe(17);
    expect(getLayerDecompositionLimit("doubao-seedream-5-0-flash-260915")).toBe(17);
    expect(getLayerDecompositionLimit("doubao-seedream-5-5-261028")).toBe(100);
});

test("does not enable layer decomposition for unsupported or unknown models", () => {
    expect(getLayerDecompositionLimit("doubao-seedream-5-0-lite-260128")).toBeNull();
    expect(getLayerDecompositionLimit("doubao-seedream-4-0-250828")).toBeNull();
    expect(getLayerDecompositionLimit("gpt-image-2")).toBeNull();
});

test("defaults to one base image plus seven layers without exceeding the model limit", () => {
    expect(getDefaultLayerOutputCount(17)).toBe(8);
    expect(getDefaultLayerOutputCount(100)).toBe(8);
    expect(getDefaultLayerOutputCount(6)).toBe(6);
});

test("only Seedream 5.5 accepts an explicit layer output limit", () => {
    expect(supportsLayerOutputLimit("doubao-seedream-5-5-261028")).toBe(true);
    expect(supportsLayerOutputLimit("doubao-seedream-5-0-pro-260628")).toBe(false);
    expect(supportsLayerOutputLimit("doubao-seedream-5-0-flash-260915")).toBe(false);
});
