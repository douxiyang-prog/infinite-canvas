import { applyPaletteSync, buildPaletteSync, utils } from "image-q";

import { mediaCrossOrigin } from "@/services/api/media-cache";

export type PaletteColor = {
    hex: string;
    r: number;
    g: number;
    b: number;
    ratio: number;
};

const SAMPLE_MAX_EDGE = 256;
const SWATCH_SIZE = 144;
const CELL_WIDTH = 160;
const CELL_HEIGHT = 184;

export async function extractImagePalette(dataUrl: string, count: number): Promise<PaletteColor[]> {
    const image = await loadImage(dataUrl);
    const scale = Math.min(1, SAMPLE_MAX_EDGE / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return [];
    context.drawImage(image, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);

    const container = new utils.PointContainer();
    const points = container.getPointArray();
    let total = 0;
    for (let index = 0; index < data.length; index += 4) {
        if (data[index + 3] < 128) continue;
        points.push(utils.Point.createByRGBA(data[index], data[index + 1], data[index + 2], 255));
        total += 1;
    }
    if (!total) return [];
    container.setWidth(total);
    container.setHeight(1);

    const colors = Math.max(2, Math.min(256, Math.round(count)));
    const palette = buildPaletteSync([container], { paletteQuantization: "wuquant", colorDistanceFormula: "euclidean", colors });
    const applied = applyPaletteSync(container, palette, { imageQuantization: "nearest", colorDistanceFormula: "euclidean" });
    const counts = new Map<number, number>();
    for (const point of applied.getPointArray()) counts.set(point.uint32, (counts.get(point.uint32) || 0) + 1);

    return palette
        .getPointContainer()
        .getPointArray()
        .map((point) => ({ point, freq: counts.get(point.uint32) || 0 }))
        .sort((a, b) => b.freq - a.freq)
        .map(({ point, freq }) => ({ r: point.r, g: point.g, b: point.b, hex: rgbToHex(point.r, point.g, point.b), ratio: freq / total }));
}

export function renderPaletteDataUrl(colors: PaletteColor[]) {
    const columns = paletteColumns(colors.length);
    const rows = Math.max(1, Math.ceil(colors.length / columns));
    const canvas = document.createElement("canvas");
    canvas.width = columns * CELL_WIDTH;
    canvas.height = rows * CELL_HEIGHT;
    const context = canvas.getContext("2d");
    if (!context) return canvas.toDataURL("image/png");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = "600 19px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    colors.forEach((color, index) => {
        const x = (index % columns) * CELL_WIDTH;
        const y = Math.floor(index / columns) * CELL_HEIGHT;
        const left = x + (CELL_WIDTH - SWATCH_SIZE) / 2;
        context.fillStyle = color.hex;
        context.fillRect(left, y, SWATCH_SIZE, SWATCH_SIZE);
        context.strokeStyle = "rgba(0,0,0,0.08)";
        context.strokeRect(left + 0.5, y + 0.5, SWATCH_SIZE - 1, SWATCH_SIZE - 1);
        context.fillStyle = "#1f2937";
        context.fillText(color.hex, x + CELL_WIDTH / 2, y + SWATCH_SIZE + (CELL_HEIGHT - SWATCH_SIZE) / 2);
    });
    return canvas.toDataURL("image/png");
}

function paletteColumns(count: number) {
    if (count <= 4) return 2;
    if (count <= 16) return 4;
    return Math.ceil(count / 4);
}

function rgbToHex(r: number, g: number, b: number) {
    const toHex = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0").toUpperCase();
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function loadImage(dataUrl: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        const crossOrigin = mediaCrossOrigin(dataUrl);
        if (crossOrigin) image.crossOrigin = crossOrigin;
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Failed to load image"));
        image.src = dataUrl;
    });
}
