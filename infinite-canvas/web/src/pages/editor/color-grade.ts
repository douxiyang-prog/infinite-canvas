import type { ClipColorGrade } from "./types";

type Rgb = [number, number, number];
export type CubeLut = { size: number; data: Float32Array; min: Rgb; max: Rgb };

/** 预览与导出共用的合成查找表边长。 */
export const GRADE_LUT_SIZE = 33;

const cubeCache = new Map<string, CubeLut | null>();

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

export function parseCube(text = ""): CubeLut | null {
    const cached = cubeCache.get(text);
    if (cached !== undefined) return cached;
    const size = Number(text.match(/^\s*LUT_3D_SIZE\s+(\d+)/im)?.[1] || 0);
    let lut: CubeLut | null = null;
    if (size >= 2 && size <= 256) {
        const data = new Float32Array(size ** 3 * 3);
        const domain = (key: string, fallback: number): Rgb => {
            const match = text.match(new RegExp(`^\\s*${key}\\s+(\\S+)\\s+(\\S+)\\s+(\\S+)`, "im"));
            return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [fallback, fallback, fallback];
        };
        let count = 0;
        for (const line of text.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (count === size ** 3 || !/^[-+.\d]/.test(trimmed)) continue;
            const row = trimmed.split(/\s+/, 3).map(Number);
            if (row.length === 3 && row.every(Number.isFinite)) data.set(row, count++ * 3);
        }
        if (count === size ** 3) lut = { size, data, min: domain("DOMAIN_MIN", 0), max: domain("DOMAIN_MAX", 1) };
    }
    cubeCache.set(text, lut);
    return lut;
}

export function hasColorGrade(value?: Partial<ClipColorGrade>) {
    const grade = normalizeColorGrade(value);
    if (!grade.enabled) return false;
    if (grade.exposure || grade.contrast || grade.saturation || grade.temperature || grade.tint || grade.fade) return true;
    if (grade.shadowsLevel || grade.midtonesLevel || grade.highlightsLevel) return true;
    if ([grade.shadows, grade.midtones, grade.highlights].some((point) => point.x || point.y)) return true;
    if (grade.lookIntensity <= 0) return false;
    if (isLutLook(grade.look)) return Boolean(parseCube(grade.lutText));
    return grade.look !== "none";
}

/** 单个像素的完整调色，输入输出都是 0..1 的 RGB。 */
export function gradePixel(input: Rgb, value?: Partial<ClipColorGrade>): Rgb {
    return createGrader(value)(input);
}

/** 预先算好与像素无关的参数，返回逐像素调色函数。 */
function createGrader(value?: Partial<ClipColorGrade>): (input: Rgb) => Rgb {
    const grade = normalizeColorGrade(value);
    if (!grade.enabled) return (input) => input;
    const brightness = clamp((Math.pow(2, grade.exposure) - 1) * 0.6, -1, 1);
    const contrast = Math.max(0.1, 1 + grade.contrast / 100);
    const saturation = Math.max(0, 1 + grade.saturation / 100);
    const temperature = clamp(grade.temperature / 500, -0.2, 0.2);
    const tint = clamp(grade.tint / 500, -0.2, 0.2);
    const none: Rgb = [0, 0, 0];
    const balanceShadows: Rgb = [temperature, -tint, -temperature];
    const balanceMidtones: Rgb = [0, -tint, 0];
    const wheel = (point: { x: number; y: number }, level: number): Rgb => {
        const lift = clamp(level / 500, -0.2, 0.2);
        const scale = Math.min(1, Math.hypot(point.x, point.y)) * 0.22;
        const angle = Math.atan2(point.y, point.x);
        const third = (2 * Math.PI) / 3;
        return [Math.cos(angle) * scale + lift, Math.cos(angle - third) * scale + lift, Math.cos(angle + third) * scale + lift];
    };
    const shadows = wheel(grade.shadows, grade.shadowsLevel);
    const midtones = wheel(grade.midtones, grade.midtonesLevel);
    const highlights = wheel(grade.highlights, grade.highlightsLevel);
    const strength = clamp(grade.lookIntensity / 100, 0, 1);
    const look = strength ? grade.look : "none";
    const lut = strength && isLutLook(grade.look) ? parseCube(grade.lutText) : null;
    const fadeLift = clamp(grade.fade / 500, 0, 0.2);
    const fade: Rgb = [fadeLift, fadeLift, fadeLift];
    const warm: Rgb = [0.08 * strength, 0, -0.04 * strength];
    const teal: Rgb = [0.06 * strength, 0, 0.04 * strength];
    const night: Rgb = [-0.04 * strength, 0, 0.1 * strength];

    return (input) => {
        let color = adjustEq(input, brightness, contrast, saturation);
        if (temperature || tint) color = colorBalance(color, balanceShadows, balanceMidtones, none);
        color = colorBalance(color, shadows, midtones, highlights);
        if (look === "warm-film") color = colorBalance(adjustEq(color, 0.015 * strength, 1, 1 - 0.08 * strength), warm, none, none);
        if (look === "teal-orange") color = colorBalance(adjustEq(color, 0, 1 + 0.04 * strength, 1 + 0.1 * strength), teal, none, none);
        if (look === "cool-night") color = colorBalance(adjustEq(color, -0.08 * strength, 1, 1 - 0.12 * strength), night, none, none);
        if (look === "mono") color = adjustEq(color, 0, 1 + 0.1 * strength, 1 - strength);
        if (lut) {
            const mapped = sampleCube(lut, color);
            color = [color[0] + (mapped[0] - color[0]) * strength, color[1] + (mapped[1] - color[1]) * strength, color[2] + (mapped[2] - color[2]) * strength];
        }
        return fadeLift ? colorBalance(color, fade, fade, fade) : color;
    };
}

/** 把整套调色合成为一张查找表（R 变化最快，与 .cube 顺序一致）。 */
export function bakeGradeLut(value?: Partial<ClipColorGrade>, size = GRADE_LUT_SIZE) {
    const data = new Float32Array(size ** 3 * 3);
    const grader = createGrader(value);
    const step = 1 / (size - 1);
    let offset = 0;
    for (let b = 0; b < size; b++) {
        for (let g = 0; g < size; g++) {
            for (let r = 0; r < size; r++, offset += 3) {
                const color = grader([r * step, g * step, b * step]);
                data[offset] = color[0];
                data[offset + 1] = color[1];
                data[offset + 2] = color[2];
            }
        }
    }
    return data;
}

/** 导出时只发送合成后的查找表，保证成片与预览使用同一份数据。 */
export function exportColorGrade(value?: Partial<ClipColorGrade>): ClipColorGrade | undefined {
    if (!hasColorGrade(value)) return undefined;
    const data = bakeGradeLut(value);
    const rows = [`LUT_3D_SIZE ${GRADE_LUT_SIZE}`];
    for (let offset = 0; offset < data.length; offset += 3) rows.push(`${data[offset].toFixed(5)} ${data[offset + 1].toFixed(5)} ${data[offset + 2].toFixed(5)}`);
    return { ...DEFAULT_COLOR_GRADE, look: "custom:baked", lutName: value?.lutName || "grade", lutText: rows.join("\n") };
}

function isLutLook(look: string) {
    return look.startsWith("custom:") || look.startsWith("file:");
}

function clamp(value: number, min: number, max: number) {
    return value < min ? min : value > max ? max : value;
}

/** 对应 FFmpeg eq：在 BT.709 有限范围 YUV 上调整亮度、对比度和饱和度。 */
function adjustEq(color: Rgb, brightness: number, contrast: number, saturation: number): Rgb {
    if (!brightness && contrast === 1 && saturation === 1) return color;
    const [r, g, b] = color;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const y = (clamp(contrast * ((16 + 219 * luma) / 255 - 0.5) + 0.5 + brightness, 0, 1) * 255 - 16) / 219;
    const cb = (clamp(saturation * ((128 + (224 * (b - luma)) / 1.8556) / 255 - 0.5) + 0.5, 0, 1) * 255 - 128) / 224;
    const cr = (clamp(saturation * ((128 + (224 * (r - luma)) / 1.5748) / 255 - 0.5) + 0.5, 0, 1) * 255 - 128) / 224;
    return [clamp(y + 1.5748 * cr, 0, 1), clamp(y - 0.1873 * cb - 0.4681 * cr, 0, 1), clamp(y + 1.8556 * cb, 0, 1)];
}

/** 对应 FFmpeg colorbalance：按像素亮度给暗部、中间调、高光分配权重。 */
function colorBalance(color: Rgb, shadows: Rgb, midtones: Rgb, highlights: Rgb): Rgb {
    const [r, g, b] = color;
    const lightness = Math.max(r, g, b) + Math.min(r, g, b);
    const low = clamp((0.333 - lightness) * 4 + 0.5, 0, 1) * 0.7;
    const mid = clamp((lightness - 0.333) * 4 + 0.5, 0, 1) * clamp((0.667 - lightness) * 4 + 0.5, 0, 1) * 0.7;
    const high = clamp((lightness - 0.667) * 4 + 0.5, 0, 1) * 0.7;
    return [
        clamp(r + shadows[0] * low + midtones[0] * mid + highlights[0] * high, 0, 1),
        clamp(g + shadows[1] * low + midtones[1] * mid + highlights[1] * high, 0, 1),
        clamp(b + shadows[2] * low + midtones[2] * mid + highlights[2] * high, 0, 1),
    ];
}

/** 四面体插值，与 FFmpeg lut3d 的 tetrahedral 一致。 */
function sampleCube({ size, data, min, max }: CubeLut, color: Rgb): Rgb {
    const x = clamp((color[0] - min[0]) / (max[0] - min[0]), 0, 1) * (size - 1);
    const y = clamp((color[1] - min[1]) / (max[1] - min[1]), 0, 1) * (size - 1);
    const z = clamp((color[2] - min[2]) / (max[2] - min[2]), 0, 1) * (size - 1);
    const r = Math.min(size - 2, Math.floor(x));
    const g = Math.min(size - 2, Math.floor(y));
    const b = Math.min(size - 2, Math.floor(z));
    const fr = x - r;
    const fg = y - g;
    const fb = z - b;
    const dr = 3;
    const dg = size * 3;
    const db = size * size * 3;
    // 按小数部分从大到小依次走过三个轴。
    const [first, second, high, middle, low] =
        fr >= fg
            ? fg >= fb ? [dr, dr + dg, fr, fg, fb] : fr >= fb ? [dr, dr + db, fr, fb, fg] : [db, db + dr, fb, fr, fg]
            : fr >= fb ? [dg, dg + dr, fg, fr, fb] : fg >= fb ? [dg, dg + db, fg, fb, fr] : [db, db + dg, fb, fg, fr];
    const origin = r * dr + g * dg + b * db;
    const channel = (offset: number) => {
        const i = origin + offset;
        const c0 = data[i];
        const c1 = data[i + first];
        const c2 = data[i + second];
        return clamp(c0 + high * (c1 - c0) + middle * (c2 - c1) + low * (data[i + dr + dg + db] - c2), 0, 1);
    };
    return [channel(0), channel(1), channel(2)];
}

