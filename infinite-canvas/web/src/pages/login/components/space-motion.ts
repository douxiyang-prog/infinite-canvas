import type { SpaceScene } from "@/constant/login-background";

const tau = Math.PI * 2;
const { sin, cos } = Math;
type Surface = CanvasRenderingContext2D;

// Coordinates follow the 1672 × 941 plates. The canvas and image share the same crop.
function glow(ctx: Surface, x: number, y: number, width: number, height: number, color: string, alpha: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(width, height);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color + "00");
    ctx.fillStyle = gradient;
    ctx.globalAlpha = alpha;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
}

function sunrise(ctx: Surface, t: number) {
    const pulse = 0.5 + 0.34 * sin(t * 1.23) + 0.15 * sin(t * 2.34);
    glow(ctx, 777, 293, 225, 179, "#ff7f21", 0.12 + pulse * 0.56);
    glow(ctx, 777, 293, 640, 4 + pulse * 5, "#ffca80", 0.19 + pulse * 0.56);
    ctx.save();
    ctx.translate(777, 293);
    for (let i = 0; i < 28; i++) {
        ctx.rotate(tau / 28);
        const length = 130 + 67 * sin(i * 17 + t * 0.94);
        glow(ctx, 0, length * 0.4, 2 + 2 * sin(i + t), length, "#ffd58b", 0.055 + 0.048 * sin(i * 5 + t));
    }
    ctx.restore();
    // Plasma rises outwards along the illuminated limb of the planet.
    ctx.fillStyle = "#ffbb68";
    for (let i = 0; i < 440; i++) {
        const phase = (i * 0.618 + t * (0.107 + 0.043 * sin(i))) % 1;
        const angle = -1.72 + 1.51 * ((i * 0.419) % 1) + phase * 0.035;
        const radius = 726 + phase * (51 + 105 * ((i * 0.317) % 1));
        ctx.globalAlpha = sin(phase * Math.PI) * (0.46 + 0.32 * sin(i));
        const size = 1.5 + 1.1 * sin(i * 6.12);
        const x = 261 + radius * cos(angle);
        const y = 801 + radius * sin(angle);
        ctx.fillRect(x, y, size, size);
        if (i % 6 === 0) glow(ctx, x, y, size * 3, size * 3, "#ff9139", ctx.globalAlpha);
    }
}

function aurora(ctx: Surface, t: number) {
    // Curtain rays follow the arched horizon, with independent travelling ripples.
    ctx.save();
    ctx.transform(1, 0, -0.23, 1, 0, 0);
    const veil = ctx.createLinearGradient(0, 0, 0, -240);
    veil.addColorStop(0, "transparent");
    veil.addColorStop(0.09, "#80ffae");
    veil.addColorStop(0.25, "#13cbb1");
    veil.addColorStop(0.69, "#995aff99");
    veil.addColorStop(1, "transparent");
    ctx.fillStyle = veil;
    for (let x = 0; x < 1070; x += 2) {
        const ripple = sin(0.016 * x - t * 0.68) + 0.32 * sin(x * 0.034 + t);
        const y = 158 + 0.00024 * x * x + 20 * ripple + 13 * sin(0.009 * x + t * 0.91);
        const h = 0.93 + 0.25 * cos(x * 0.013 + t * 0.8) + 0.09 * sin(x * 0.27 + t);
        ctx.save();
        ctx.translate(x + y * 0.23, y);
        ctx.scale(1, h);
        ctx.globalAlpha = (0.25 + 0.15 * cos(x * 0.029 - t) + 0.08 * sin(x * 0.19 + t)) * Math.min(1, (1070 - x) / 200);
        ctx.fillRect(0, -240, 2.3, 240);
        ctx.restore();
    }
    ctx.restore();
    glow(ctx, 840, 375, 165, 65, "#ffdcab", 0.24 + 0.14 * sin(t * 0.83));
}

// Larger fragments on the near side of the ring catch light from the upper right.
function debris(ctx: Surface, t: number) {
    ctx.globalCompositeOperation = "source-over";
    for (let i = 0; i < 84; i++) {
        const radius = 687 + 177 * sin(i * 23);
        const angle = i * 2.4 + 0.064 * Math.pow(700 / radius, 1.5) * t;
        const depth = sin(angle);
        if (depth < 0) continue;
        const size = (1.2 + 6 * ((i * 0.717) % 1) ** 3) * (0.5 + depth);
        ctx.save();
        ctx.translate(radius * cos(angle), depth * radius * 0.247 + 24 * sin(i * 34));
        ctx.scale(size, size);
        ctx.globalAlpha = Math.min(1, depth * 4);
        const light = ctx.createLinearGradient(-0.4, 0.8, 0.46, -0.88);
        light.addColorStop(0, "#030508");
        light.addColorStop(0.64, "#241c18");
        light.addColorStop(0.86, "#997660");
        light.addColorStop(1, "#fff1d9");
        ctx.fillStyle = light;
        ctx.save();
        ctx.rotate(i + t * 0.22 * cos(i));
        ctx.beginPath();
        for (let j = 0; j < 9; j++) {
            const a = (tau * j) / 9;
            const r = 0.95 + 0.17 * sin(i * 48 + j * 17);
            ctx.lineTo(r * cos(a), 0.8 * r * sin(a));
        }
        ctx.restore();
        ctx.fill();
        ctx.restore();
    }
}

function orbit(ctx: Surface, t: number, rings: boolean) {
    ctx.save();
    ctx.translate(rings ? 501 : 521, rings ? 393 : 447);
    ctx.rotate(rings ? 0.31 : 0.43);
    if (!rings) glow(ctx, 0, 0, 320, 115, "#ffcb8e", 0.22 + 0.16 * sin(t * 0.85));
    // Project inclined orbits, hiding the far half behind the gas giant.
    for (let i = 0; i < (rings ? 1000 : 2200); i++) {
        const u = (i * 0.75487766) % 1;
        const spread = sin(i * 14.5);
        const radius = rings ? 612 + 213 * u : 53 + 750 * u;
        const speed = rings ? 0.064 * Math.pow(700 / radius, 1.5) : 36 / radius;
        const angle = (rings ? i * 2.4 : ((i % 3) * tau) / 3 + 3.4 * Math.log(radius / 100) + 0.41 * spread) + speed * t;
        const x = radius * cos(angle);
        const z = radius * sin(angle);
        const y = z * (rings ? 0.243 : 0.43) + spread * (rings ? 9 : 32);
        if (rings && z < 0 && x * x + y * y < 389 * 389) continue;
        const glint = 0.5 + 0.5 * sin(i * 9.28 + t * 1.65);
        const size = (0.7 + ((i * 0.417) % 1) * 2) * (1 + z / 2450);
        ctx.globalAlpha = 0.16 + glint * 0.72;
        ctx.fillStyle = rings ? "#ffe2c1" : i % 5 === 0 ? "#ffe5bb" : "#c3dbff";
        ctx.fillRect(x, y, size, size);
        if (i % 19 === 0) glow(ctx, x, y, 9, 9, rings ? "#ffdabc" : "#9cc7ff", 0.7 * glint);
        if (!rings && i % 53 === 0) {
            const color = i % 2 ? "#78afff" : "#ffd6ac";
            glow(ctx, x, y, 34, 25, color, 0.32 * glint);
            glow(ctx, x, y, 16, 1.6, "#ffffff", glint);
            glow(ctx, x, y, 1.6, 13, "#ffffff", glint);
        }
    }
    if (rings) debris(ctx, t);
    ctx.restore();
}

export function drawSpace(ctx: Surface, scene: SpaceScene, time: number) {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    if (scene === "sunrise") sunrise(ctx, time);
    else if (scene === "aurora") aurora(ctx, time);
    else orbit(ctx, time, scene === "rings" || scene === "rings-classic");
    ctx.restore();
}
