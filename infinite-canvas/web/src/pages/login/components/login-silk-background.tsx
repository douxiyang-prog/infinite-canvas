import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useThemeStore } from "@/stores/use-theme-store";
import fragment from "./login-silk.frag?raw";

const vertex = `#version 300 es
void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(p * 2. - 1., 0., 1.);
}`;

function createSilkProgram(gl: WebGL2RenderingContext) {
    const program = gl.createProgram();
    if (!program) return null;
    for (const [type, source] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
        const shader = gl.createShader(type);
        if (!shader) {
            gl.deleteProgram(program);
            return null;
        }
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
    gl.deleteProgram(program);
    return null;
}

export function LoginSilkBackground() {
    const { t } = useTranslation();
    const theme = useThemeStore((state) => state.theme);
    const canvas = useRef<HTMLCanvasElement>(null);
    const elapsed = useRef(0);
    const [ready, setReady] = useState(false);
    const [paused, setPaused] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    useEffect(() => {
        const media = window.matchMedia("(prefers-reduced-motion: reduce)");
        const onChange = () => setPaused(media.matches);
        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, []);

    useEffect(() => {
        const element = canvas.current;
        const gl = element?.getContext("webgl2", { antialias: false, depth: false, powerPreference: "low-power" });
        if (!element || !gl) return;
        const program = createSilkProgram(gl);
        if (!program) return;
        const size = gl.getUniformLocation(program, "size");
        const time = gl.getUniformLocation(program, "time");
        gl.useProgram(program);
        gl.uniform1f(gl.getUniformLocation(program, "dark"), theme === "dark" ? 1 : 0);
        let frame = 0;
        let last = 0;
        const draw = (now: number) => {
            if (last) elapsed.current += (now - last) / 1000;
            last = now;
            gl.uniform1f(time, elapsed.current);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            if (!paused) frame = requestAnimationFrame(draw);
        };
        const refresh = () => {
            cancelAnimationFrame(frame);
            last = 0;
            if (document.hidden || gl.isContextLost()) return;
            element.width = element.clientWidth;
            element.height = element.clientHeight;
            gl.viewport(0, 0, element.width, element.height);
            gl.uniform2f(size, element.width, element.height);
            draw(performance.now());
        };
        const onLost = () => {
            cancelAnimationFrame(frame);
            setReady(false);
        };
        const observer = new ResizeObserver(refresh);
        observer.observe(element);
        document.addEventListener("visibilitychange", refresh);
        element.addEventListener("webglcontextlost", onLost);
        refresh();
        setReady(true);
        return () => {
            cancelAnimationFrame(frame);
            observer.disconnect();
            document.removeEventListener("visibilitychange", refresh);
            element.removeEventListener("webglcontextlost", onLost);
            gl.useProgram(null);
            gl.deleteProgram(program);
        };
    }, [theme, paused]);

    const toggleLabel = paused ? t("login.playBackground") : t("login.pauseBackground");
    return (
        <>
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(145deg,#f6faff_12%,#bfeaff_39%,#d7cbff_57%,#fff5fa_86%)] dark:bg-[linear-gradient(145deg,#04071a_12%,#114078_39%,#391d75_57%,#090617_86%)]">
                <canvas ref={canvas} className="block size-full" />
            </div>
            {ready && (
                <button
                    type="button"
                    title={toggleLabel}
                    aria-label={toggleLabel}
                    onClick={() => setPaused((value) => !value)}
                    className="absolute right-5 bottom-5 grid size-9 place-items-center rounded-full border border-white/40 bg-white/45 text-slate-800 backdrop-blur-lg hover:bg-white/75 dark:border-white/20 dark:bg-black/30 dark:text-white dark:hover:bg-black/60"
                >
                    {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
                </button>
            )}
        </>
    );
}
