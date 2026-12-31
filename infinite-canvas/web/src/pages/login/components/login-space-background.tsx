import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { spaceImages, spaceScenes, type SpaceScene } from "@/constant/login-background";
import { drawSpace } from "./space-motion";
import "./login-space.css";

export function LoginSpaceBackground({ scene }: { scene: SpaceScene }) {
    const { t } = useTranslation();
    const canvas = useRef<HTMLCanvasElement>(null);
    const orbit = useRef<HTMLCanvasElement>(null);
    const animation = useRef<{ draw: (time: number) => void; dispose: () => void } | null>(null);
    const elapsed = useRef(0);
    const [paused, setPaused] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const [ready, setReady] = useState(false);
    const label = paused ? t("login.playBackground") : t("login.pauseBackground");

    useEffect(() => {
        const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
        const update = () => setPaused(preference.matches);
        preference.addEventListener("change", update);
        return () => preference.removeEventListener("change", update);
    }, []);

    useEffect(() => {
        const surface = orbit.current;
        if (!surface) return;
        let cancelled = false;
        const load = async () => {
            const { createRingScene } = await import("./ring-scene");
            if (cancelled) return;
            const scene = await createRingScene(surface);
            if (cancelled) return scene.dispose();
            animation.current = scene;
            scene.draw(elapsed.current);
            surface.hidden = false;
            setReady(true);
        };
        const lost = () => {
            surface.hidden = true;
            animation.current?.dispose();
            animation.current = null;
            if (!cancelled) setReady(true);
        };
        surface.addEventListener("webglcontextlost", lost);
        void load().catch(() => {
            if (!cancelled) lost();
        });
        return () => {
            cancelled = true;
            surface.removeEventListener("webglcontextlost", lost);
            lost();
        };
    }, [scene]);

    useEffect(() => {
        const ctx = canvas.current?.getContext("2d");
        if (!ctx || !ready) return;
        let frame = 0;
        let last = 0;
        const draw = (now: number) => {
            // Limit the full-screen effect to about 30fps on high-refresh displays.
            if (!last || now - last >= 32) {
                if (last) elapsed.current += (now - last) / 1000;
                last = now;
                if (animation.current) animation.current.draw(elapsed.current);
                else drawSpace(ctx, scene, elapsed.current);
            }
            if (!paused) frame = requestAnimationFrame(draw);
        };
        const refresh = () => {
            cancelAnimationFrame(frame);
            last = 0;
            if (!document.hidden) draw(performance.now());
        };
        document.addEventListener("visibilitychange", refresh);
        refresh();
        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [scene, paused, ready]);

    return (
        <>
            <div className="space-backdrop" aria-hidden>
                <img src={spaceImages[scene]} alt="" fetchPriority="high" onLoad={scene === "rings" ? undefined : () => setReady(true)} />
                <canvas ref={canvas} className={scene === "rings" || scene === "rings-classic" ? "space-rings" : undefined} width="1672" height="941" />
                {scene === "rings" && <canvas ref={orbit} hidden className="space-rings" width="1672" height="941" />}
            </div>
            <div className="absolute bottom-6 left-[5%] flex items-center gap-4 text-white/85">
                <span className="font-mono text-sm tracking-wider">0{spaceScenes.indexOf(scene) + 1}</span>
                {ready && (
                    <button type="button" aria-label={label} title={label} onClick={() => setPaused((value) => !value)} className="grid size-8 place-items-center rounded-full border border-white/25 bg-black/25 transition hover:bg-white/20">
                        {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
                    </button>
                )}
            </div>
        </>
    );
}
