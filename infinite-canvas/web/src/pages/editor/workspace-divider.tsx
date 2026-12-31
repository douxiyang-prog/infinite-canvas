import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

export function WorkspaceDivider({ panel }: { panel: "timeline" | "monitor" }) {
    const { t } = useTranslation();
    const horizontal = panel === "timeline";
    const label = horizontal ? t("editor.rough.resizeTimeline") : t("editor.rough.resizeMonitor");
    const key = `infinite-canvas:editor:${panel}-percent`;
    const property = `--editor-${panel}-size`;
    const ref = useRef<HTMLDivElement>(null);
    const drag = useRef<{ start: number; size: number } | null>(null);

    function target() {
        const divider = ref.current!;
        return (horizontal ? divider.nextElementSibling : divider.previousElementSibling) as HTMLElement;
    }

    function size(element: HTMLElement) {
        return horizontal ? element.offsetHeight : element.offsetWidth;
    }

    useLayoutEffect(() => {
        const divider = ref.current!;
        const parent = divider.parentElement!;
        const saved = Number(localStorage.getItem(key));
        if (saved > 0 && saved < 100) parent.style.setProperty(property, saved + "%");
        const observer = new ResizeObserver(() => {
            const value = size(target()) / size(parent);
            if (Number.isFinite(value)) divider.setAttribute("aria-valuenow", String(Math.round(value * 100)));
        });
        observer.observe(target());
        observer.observe(parent);
        return () => observer.disconnect();
    }, [horizontal, key, property]);

    function resize(pixels: number) {
        const parent = ref.current!.parentElement!;
        if (size(parent)) parent.style.setProperty(property, (100 * pixels) / size(parent) + "%");
    }

    function save() {
        const parent = ref.current!.parentElement!;
        const percent = (100 * size(target())) / size(parent);
        if (percent > 0 && percent < 100) {
            parent.style.setProperty(property, percent + "%");
            localStorage.setItem(key, String(percent));
        }
    }

    function reset() {
        ref.current!.parentElement!.style.removeProperty(property);
        localStorage.removeItem(key);
    }

    return (
        <div
            ref={ref}
            role="separator"
            tabIndex={0}
            title={label}
            aria-label={label}
            aria-orientation={horizontal ? "horizontal" : "vertical"}
            className="editor-workspace-divider"
            onDoubleClick={reset}
            onPointerDown={(event) => {
                if (!event.isPrimary || event.button !== 0) return;
                const line = event.currentTarget;
                line.setPointerCapture(event.pointerId);
                drag.current = { start: horizontal ? event.clientY : event.clientX, size: size(target()) };
            }}
            onPointerMove={(event) => {
                const d = drag.current;
                if (!d || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                resize(d.size + (horizontal ? d.start - event.clientY : event.clientX - d.start));
            }}
            onLostPointerCapture={() => {
                drag.current = null;
                if (ref.current?.parentElement?.style.getPropertyValue(property)) save();
            }}
            onKeyDown={(event) => {
                const [less, more] = horizontal ? ["ArrowDown", "ArrowUp"] : ["ArrowLeft", "ArrowRight"];
                if (event.key === "Enter") reset();
                else if (event.key === less || event.key === more) {
                    resize(size(target()) + (event.key === less ? -16 : 16));
                    save();
                } else return;
                event.preventDefault();
                event.stopPropagation();
            }}
        />
    );
}
