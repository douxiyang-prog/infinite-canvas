// Columns share the same short edge, so changing orientation preserves quality.
const formats = {
    "16:9": ["3840x2160", "1920x1080", "1280x720"],
    "9:16": ["2160x3840", "1080x1920", "720x1280"],
    "1:1": ["2160x2160", "1080x1080", "720x720"],
} as const;

export type SequenceRatio = keyof typeof formats;
export type SequenceResolution = (typeof formats)[SequenceRatio][number];

export function ratioFor(resolution: SequenceResolution): SequenceRatio {
    const [width, height] = resolution.split("x").map(Number);
    return width === height ? "1:1" : width > height ? "16:9" : "9:16";
}

// Older projects may have mismatched preview and export settings.
export function sequenceResolution(ratio?: SequenceRatio, resolution?: SequenceResolution): SequenceResolution {
    const valid = Object.values(formats).flat();
    const current = resolution && valid.includes(resolution) ? resolution : "1920x1080";
    const target = ratio && Object.hasOwn(formats, ratio) ? ratio : ratioFor(current);
    const column = formats[ratioFor(current)].findIndex((value) => value === current);
    return formats[target][column];
}

export function resolutionOptions(ratio: SequenceRatio) {
    return formats[ratio].map((value) => ({ value, label: value.replace("x", " × ") }));
}
