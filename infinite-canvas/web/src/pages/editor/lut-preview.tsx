import { useEffect, useRef, useState, type CSSProperties } from "react";

import { GRADE_LUT_SIZE } from "./color-grade";

type PreviewSource = HTMLVideoElement | HTMLImageElement;

const VERTEX = `#version 300 es
in vec2 position;
out vec2 uv;
void main() {
    uv = vec2(position.x + 1.0, 1.0 - position.y) / 2.0;
    gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D frame;
uniform sampler3D lut;
in vec2 uv;
out vec4 color;
void main() {
    int last = textureSize(lut, 0).x - 1;
    vec3 position = clamp(texture(frame, uv).rgb, 0.0, 1.0) * float(last);
    ivec3 base = min(ivec3(floor(position)), ivec3(last - 1));
    vec3 f = position - vec3(base);
    ivec3 first = f.r >= f.g && f.r >= f.b ? ivec3(1, 0, 0) : f.g >= f.b ? ivec3(0, 1, 0) : ivec3(0, 0, 1);
    ivec3 smallest = f.b <= f.r && f.b <= f.g ? ivec3(0, 0, 1) : f.g <= f.r ? ivec3(0, 1, 0) : ivec3(1, 0, 0);
    ivec3 second = ivec3(1) - smallest;
    float high = max(f.r, max(f.g, f.b));
    float low = min(f.r, min(f.g, f.b));
    float middle = f.r + f.g + f.b - high - low;
    vec3 c0 = texelFetch(lut, base, 0).rgb;
    vec3 c1 = texelFetch(lut, base + first, 0).rgb;
    vec3 c2 = texelFetch(lut, base + second, 0).rgb;
    vec3 c3 = texelFetch(lut, base + ivec3(1), 0).rgb;
    color = vec4(c0 + high * (c1 - c0) + middle * (c2 - c1) + low * (c3 - c2), texture(frame, uv).a);
}`;

/** 把当前视频帧或图片按合成查找表逐像素重绘，覆盖在原素材之上。 */
export function LutPreview({ lut, getSource, onStatus, className, style }: { lut: Float32Array; getSource: () => PreviewSource | null; onStatus: (status: "ready" | "failed" | "idle") => void; className?: string; style?: CSSProperties }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const lutRef = useRef(lut);
    const getSourceRef = useRef(getSource);
    const onStatusRef = useRef(onStatus);
    const [ready, setReady] = useState(false);
    lutRef.current = lut;
    getSourceRef.current = getSource;
    onStatusRef.current = onStatus;

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const renderer = createRenderer(canvas);
        if (!renderer) {
            onStatusRef.current("failed");
            return;
        }
        let raf = 0;
        let drawn = "";
        let drawnLut: Float32Array | null = null;
        let status: "ready" | "failed" | "idle" = "idle";
        const report = (next: typeof status) => {
            if (status === next) return;
            status = next;
            setReady(next === "ready");
            onStatusRef.current(next);
        };
        const tick = () => {
            raf = requestAnimationFrame(tick);
            const source = getSourceRef.current();
            if (!source) return;
            let key: string;
            let width: number;
            let height: number;
            if (source instanceof HTMLVideoElement) {
                if (source.readyState < 2 || source.seeking) return;
                key = `${source.currentSrc}|${source.currentTime}`;
                width = source.videoWidth;
                height = source.videoHeight;
            } else {
                if (!source.complete) return;
                key = source.currentSrc;
                width = source.naturalWidth;
                height = source.naturalHeight;
            }
            if (!width || !height || (key === drawn && drawnLut === lutRef.current)) return;
            drawn = key;
            drawnLut = lutRef.current;
            try {
                renderer.draw(source, width, height, drawnLut);
                report("ready");
            } catch {
                report("failed");
            }
        };
        raf = requestAnimationFrame(tick);
        return () => {
            cancelAnimationFrame(raf);
            renderer.dispose();
            onStatusRef.current("idle");
        };
    }, []);

    return <canvas ref={canvasRef} className={className} style={{ ...style, ...(ready ? null : { opacity: 0 }) }} />;
}

function createRenderer(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: false, antialias: false });
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    const createTexture = (unit: number, target: number, filter: number) => {
        const texture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(target, texture);
        gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter);
        gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return texture;
    };
    const frame = createTexture(0, gl.TEXTURE_2D, gl.LINEAR);
    const table = createTexture(1, gl.TEXTURE_3D, gl.NEAREST);
    gl.uniform1i(gl.getUniformLocation(program, "frame"), 0);
    gl.uniform1i(gl.getUniformLocation(program, "lut"), 1);

    let uploaded: Float32Array | null = null;
    return {
        draw(source: PreviewSource, width: number, height: number, lut: Float32Array) {
            if (uploaded !== lut) {
                gl.activeTexture(gl.TEXTURE1);
                gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB32F, GRADE_LUT_SIZE, GRADE_LUT_SIZE, GRADE_LUT_SIZE, 0, gl.RGB, gl.FLOAT, lut);
                uploaded = lut;
            }
            const scale = Math.min(1, 1920 / Math.max(width, height));
            const targetWidth = Math.round(width * scale);
            const targetHeight = Math.round(height * scale);
            gl.activeTexture(gl.TEXTURE0);
            // 跨域且未授权的素材会在这里抛出 SecurityError。
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
            if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
                canvas.width = targetWidth;
                canvas.height = targetHeight;
            }
            gl.viewport(0, 0, targetWidth, targetHeight);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        },
        dispose() {
            gl.deleteTexture(frame);
            gl.deleteTexture(table);
            gl.deleteBuffer(buffer);
            gl.deleteProgram(program);
        },
    };
}
