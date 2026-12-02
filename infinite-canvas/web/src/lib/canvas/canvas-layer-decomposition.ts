const LAYER_MODEL_LIMITS = [
    { pattern: /^doubao-seedream-5-5-\d+$/, maxImages: 100 },
    { pattern: /^doubao-seedream-5-0-(?:pro|flash)-\d+$/, maxImages: 17 },
] as const;

function layerModelName(model: string) {
    return model.split("::").at(-1)?.trim() || "";
}

/** Total outputs allowed by the model, including the base image. */
export function getLayerDecompositionLimit(model: string) {
    const modelName = layerModelName(model);
    return LAYER_MODEL_LIMITS.find((item) => item.pattern.test(modelName))?.maxImages || null;
}

/** Seedream 5.0 rejects this option; only 5.5 supports an explicit output ceiling. */
export function supportsLayerOutputLimit(model: string) {
    return layerModelName(model).startsWith("doubao-seedream-5-5-");
}

export function getDefaultLayerOutputCount(maxImages: number) {
    return Math.min(8, Math.max(2, maxImages));
}
