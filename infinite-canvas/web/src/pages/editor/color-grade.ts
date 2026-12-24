import type { ClipColorGrade } from "./types";

type CubePreviewTransform = { brightness: number; contrast: number; saturation: number; sepia: number; hue: number };
const cubePreviewCache = new Map<string, CubePreviewTransform>();

export const DEFAULT_COLOR_GRADE: ClipColorGrade = {
    enabled: true,
    look: "none",
    lookIntensity: 100,
    lutName: "",
    lutText: "",
    exposure: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    tint: 0,
    shadows: { x: 0, y: 0 },
    midtones: { x: 0, y: 0 },
    highlights: { x: 0, y: 0 },
    shadowsLevel: 0,
    midtonesLevel: 0,
    highlightsLevel: 0,
    fade: 0,
};

export function normalizeColorGrade(value?: Partial<ClipColorGrade>) {
    return { ...DEFAULT_COLOR_GRADE, ...value };
}

export function clipPreviewFilter(value?: Partial<ClipColorGrade>) {
    const grade = normalizeColorGrade(value);
    if (!grade.enabled) return "none";
    const lookStrength = grade.lookIntensity / 100;
    const exposure = Math.pow(2, grade.exposure);
    const contrast = Math.max(0.1, 1 + grade.contrast / 100);
    const saturation = Math.max(0, 1 + grade.saturation / 100);
    const temperature = Math.abs(grade.temperature) / 100;
    const tint = Math.abs(grade.tint) / 100;
    const filters = [
        `brightness(${exposure})`,
        `contrast(${contrast})`,
        `saturate(${saturation})`,
    ];
    if (temperature) filters.push(`sepia(${temperature * 0.18})`, `hue-rotate(${grade.temperature < 0 ? 185 : -12}deg)`);
    if (tint) filters.push(`hue-rotate(${grade.tint < 0 ? 35 : -35}deg)`);
    if (grade.fade) filters.push(`contrast(${1 - Math.max(0, Math.min(0.8, grade.fade / 125))})`);
    if (grade.look === "warm-film") filters.push(`sepia(${0.16 * lookStrength})`, `saturate(${1 - 0.08 * lookStrength})`);
    if (grade.look === "teal-orange") filters.push(`hue-rotate(${-8 * lookStrength}deg)`, `saturate(${1 + 0.1 * lookStrength})`);
    if (grade.look === "cool-night") filters.push(`hue-rotate(${18 * lookStrength}deg)`, `brightness(${1 - 0.15 * lookStrength})`);
    if (grade.look === "mono") filters.push(`saturate(${1 - lookStrength})`);
    if ((grade.look.startsWith("custom:") || grade.look.startsWith("file:")) && grade.lutText) {
        const preview = cubePreviewTransform(grade.lutText, lookStrength);
        filters.push(
            `brightness(${preview.brightness})`,
            `contrast(${preview.contrast})`,
            `saturate(${preview.saturation})`,
            `sepia(${preview.sepia})`,
            `hue-rotate(${preview.hue}deg)`,
        );
    }
    const wheels = [grade.shadows, grade.midtones, grade.highlights];
    const wheelStrength = wheels.reduce((sum, point) => sum + Math.hypot(point.x, point.y), 0) / 3;
    const weightedX = wheels.reduce((sum, point) => sum + point.x, 0) / 3;
    const weightedY = wheels.reduce((sum, point) => sum + point.y, 0) / 3;
    if (wheelStrength > 0.01) {
        const degrees = (Math.atan2(weightedY, weightedX) * 180) / Math.PI;
        filters.push(`sepia(${Math.min(0.65, wheelStrength * 0.58)})`, `hue-rotate(${degrees}deg)`, `saturate(${1 + wheelStrength * 0.28})`);
    }

    const level = (grade.shadowsLevel + grade.midtonesLevel + grade.highlightsLevel) / 300;
    if (Math.abs(level) > 0.01) filters.push(`brightness(${Math.max(0.15, 1 + level * 0.55)})`);
    return filters.join(" ");
}

function cubePreviewTransform(text: string, intensity: number): CubePreviewTransform {
    const cached = cubePreviewCache.get(text);
    let transform = cached;
    if (!transform) {
        const rows = text
            .split(/\r?\n/)
            .map((line) => line.replace(/#.*$/, "").trim())
            .filter((line) => line && !/^(TITLE|LUT_|DOMAIN_)/i.test(line))
            .map((line) => line.split(/\s+/).map(Number))
            .filter((row) => row.length >= 3 && row.every(Number.isFinite));
        const size = Number(text.match(/LUT_3D_SIZE\s+(\d+)/i)?.[1] || 0);
        if (!size || rows.length < size * size * size) {
            transform = { brightness: 1, contrast: 1, saturation: 1, sepia: 0, hue: 0 };
        } else {
            const samples = [0, Math.floor(rows.length * 0.25), Math.floor(rows.length * 0.5), Math.floor(rows.length * 0.75), rows.length - 1].map((index) => rows[index]).filter(Boolean);
            const average = samples.reduce((acc, row) => [acc[0] + row[0] / samples.length, acc[1] + row[1] / samples.length, acc[2] + row[2] / samples.length], [0, 0, 0]);
            const redBlue = average[0] - average[2];
            const greenRed = average[1] - average[0];
            transform = {
                brightness: Math.max(0.35, Math.min(1.8, (average[0] + average[1] + average[2]) / 1.5)),
                contrast: Math.max(0.2, Math.min(2.5, 0.8 + Math.abs(rows[rows.length - 1][0] - rows[0][0]) * 0.8)),
                saturation: Math.max(0, Math.min(2.5, 1 + (Math.max(...average) - Math.min(...average)) * 2.5)),
                sepia: Math.max(0, Math.min(0.7, Math.abs(redBlue) * 0.65)),
                hue: Math.max(-70, Math.min(70, redBlue * 90 + greenRed * 55)),
            };
        }
        cubePreviewCache.set(text, transform);
    }
    return {
        brightness: 1 + ((transform?.brightness || 1) - 1) * intensity,
        contrast: 1 + ((transform?.contrast || 1) - 1) * intensity,
        saturation: 1 + ((transform?.saturation || 1) - 1) * intensity,
        sepia: (transform?.sepia || 0) * intensity,
        hue: (transform?.hue || 0) * intensity,
    };
}

export function hasColorGrade(value?: Partial<ClipColorGrade>) {
    const grade = normalizeColorGrade(value);
    return grade.enabled && JSON.stringify(grade) !== JSON.stringify(DEFAULT_COLOR_GRADE);
}

