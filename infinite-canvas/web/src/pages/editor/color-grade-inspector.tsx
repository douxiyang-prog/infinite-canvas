import { App, Select } from "antd";
import { Download, Eye, EyeOff, RotateCcw, Upload } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";

import { DEFAULT_COLOR_GRADE, normalizeColorGrade } from "./color-grade";
import { listAgentLuts, saveAgentLut, type SavedLutPreset } from "@/services/api/media-cache";
import type { ClipColorGrade, TimelineClip } from "./types";

export function ColorGradeInspector({ clip, onChange, horizontal = false }: { clip: TimelineClip | null; onChange: (grade: ClipColorGrade) => void; horizontal?: boolean }) {
    const { t } = useTranslation();
    const { message, modal } = App.useApp();
    const [layout, setLayout] = useState(() => readHorizontalLayout());
    const [savedLuts, setSavedLuts] = useState<SavedLutPreset[]>([]);
    const [loadedLut, setLoadedLut] = useState<{ name: string; content: string } | null>(null);
    const [savingLut, setSavingLut] = useState(false);
    const lutInput = useRef<HTMLInputElement>(null);
    useEffect(() => {
        void listAgentLuts()
            .then(({ items }) => setSavedLuts(items))
            .catch(() => setSavedLuts(readSavedLuts()));
    }, []);
    if (!clip) return <div className="editor-inspector-tip">{t("editor.color.selectClip")}</div>;
    const visibleModuleCount = horizontal ? Number(!layout.wheelsHidden) + Number(!layout.controlsHidden) + Number(!layout.lookHidden) : 3;
    const grade = normalizeColorGrade(clip.colorGrade);
    const set = (patch: Partial<ClipColorGrade>) => onChange({ ...grade, ...patch });
    const controls = [
        ["exposure", -2, 2, 0.01],
        ["contrast", -50, 50, 1],
        ["saturation", -100, 100, 1],
        ["temperature", -50, 50, 1],
        ["tint", -50, 50, 1],
    ] as const;

    return (
        <div className={horizontal ? "editor-grade-horizontal" : "editor-inspector-content"}>
            {horizontal ? (
                <div className="editor-grade-module-actions">
                    <button type="button" className={layout.wheelsHidden ? "is-hidden" : ""} onClick={() => updateHorizontalLayout(setLayout, { wheelsHidden: !layout.wheelsHidden })}>{t("editor.color.wheels")}</button>
                    <button type="button" className={layout.controlsHidden ? "is-hidden" : ""} onClick={() => updateHorizontalLayout(setLayout, { controlsHidden: !layout.controlsHidden })}>{t("editor.color.basic")}</button>
                    <button type="button" className={layout.lookHidden ? "is-hidden" : ""} onClick={() => updateHorizontalLayout(setLayout, { lookHidden: !layout.lookHidden })}>{t("editor.color.look")}</button>
                </div>
            ) : null}
            <div className="editor-grade-header">
                <div>
                    <div className="editor-grade-title">{t("editor.color.grade")}</div>
                    <div className="truncate text-[10px] text-[var(--editor-text-faint)]">{clip.label || clip.id}</div>
                </div>
                <div className="flex items-center gap-1.5">
                    <button type="button" className="editor-inspector-reset" title={t("editor.color.reset")} onClick={() => set(DEFAULT_COLOR_GRADE)}><RotateCcw className="size-3" /></button>
                    <button type="button" className="editor-track-visibility" title={grade.enabled ? t("editor.color.disable") : t("editor.color.enable")} onClick={() => set({ enabled: !grade.enabled })}>
                        {grade.enabled ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                    </button>
                </div>
            </div>

            {!horizontal || !layout.wheelsHidden ? <section className="editor-grade-module editor-grade-wheels-module" style={horizontal ? { width: visibleModuleCount === 1 ? "100%" : layout.wheelsWidth, flex: visibleModuleCount === 1 ? "1 1 100%" : undefined } : undefined}>
                <div className="editor-grade-wheels">
                    <ColorWheel title={t("editor.color.shadows")} point={grade.shadows} level={grade.shadowsLevel} onPoint={(shadows) => set({ shadows })} onLevel={(shadowsLevel) => set({ shadowsLevel })} />
                    <ColorWheel title={t("editor.color.midtones")} point={grade.midtones} level={grade.midtonesLevel} onPoint={(midtones) => set({ midtones })} onLevel={(midtonesLevel) => set({ midtonesLevel })} />
                    <ColorWheel title={t("editor.color.highlights")} point={grade.highlights} level={grade.highlightsLevel} onPoint={(highlights) => set({ highlights })} onLevel={(highlightsLevel) => set({ highlightsLevel })} />
                </div>
            </section> : null}

            {horizontal && !layout.wheelsHidden && !layout.controlsHidden ? <ModuleSplitter onResize={(delta) => updateHorizontalLayout(setLayout, { wheelsWidth: clamp(layout.wheelsWidth + delta, 280, 620) })} /> : null}

            {!horizontal || !layout.controlsHidden ? <section className="editor-grade-module editor-grade-controls" style={horizontal && visibleModuleCount === 1 ? { flex: "1 1 100%", width: "100%" } : undefined}>
                {controls.map(([key, min, max, step]) => (
                    <GradeSlider key={key} label={t(`editor.color.${key}`)} value={grade[key]} min={min} max={max} step={step} onChange={(value) => set({ [key]: value })} />
                ))}
            </section> : null}

            {horizontal && !layout.controlsHidden && !layout.lookHidden ? <ModuleSplitter onResize={(delta) => updateHorizontalLayout(setLayout, { lookWidth: clamp(layout.lookWidth - delta, 180, 420) })} /> : null}

            {!horizontal || !layout.lookHidden ? <section className="editor-grade-module editor-grade-look-module" style={horizontal ? { width: visibleModuleCount === 1 ? "100%" : layout.lookWidth, flex: visibleModuleCount === 1 ? "1 1 100%" : undefined } : undefined}>
                <div className="editor-grade-look">
                    <span>{t("editor.color.look")}</span>
                    <Select
                        size="small"
                        value={grade.look}
                        options={[
                            { label: t("editor.color.builtInLooks"), options: [
                                { value: "none", label: t("editor.color.none") },
                                { value: "warm-film", label: t("editor.color.warmFilm") },
                                { value: "teal-orange", label: t("editor.color.tealOrange") },
                                { value: "cool-night", label: t("editor.color.coolNight") },
                                { value: "mono", label: t("editor.color.mono") },
                            ] },
                            ...(savedLuts.length ? [{ label: t("editor.color.savedLuts"), options: savedLuts.map((lut) => ({ value: `custom:${lut.id}`, label: lut.name })) }] : []),
                        ]}
                            onChange={(look) => {
                                const saved = savedLuts.find((lut) => `custom:${lut.id}` === look);
                                setLoadedLut(saved ? { name: saved.name, content: saved.content } : null);
                                set(saved ? { look, lutName: saved.name, lutText: saved.content } : { look, lutName: "", lutText: "" });
                            }}
                    />
                </div>
                <div className="editor-grade-lut-actions">
                    <input
                            ref={lutInput}
                            className="hidden"
                            type="file"
                            accept=".cube"
                            onChange={async (event) => {
                                const file = event.target.files?.[0];
                                if (!file) return;
                                const lutText = await file.text();
                                if (!/LUT_3D_SIZE\s+\d+/i.test(lutText)) {
                                    message.error(t("editor.color.invalidLut"));
                                    event.target.value = "";
                                    return;
                                }
                                setLoadedLut({ name: file.name, content: lutText });
                                set({ look: `file:${Date.now()}`, lutName: file.name, lutText });
                                event.target.value = "";
                            }}
                    />
                    <button type="button" onClick={() => lutInput.current?.click()}><Upload className="size-3" />{t("editor.color.loadLut")}</button>
                    <button
                            type="button"
                            disabled={!(loadedLut || (grade.lutText && grade.lutName))}
                            onClick={() => {
                                try {
                                    const lut = loadedLut || { name: grade.lutName || "custom.cube", content: grade.lutText || "" };
                                    let nameDraft = lut.name.replace(/\.cube$/i, "");
                                    modal.confirm({
                                        title: t("editor.color.saveLutTitle"),
                                        content: (
                                            <input
                                                autoFocus
                                                className="mt-3 w-full rounded border border-stone-600 bg-transparent px-3 py-2 text-sm"
                                                defaultValue={nameDraft}
                                                onChange={(event) => {
                                                    nameDraft = event.target.value;
                                                }}
                                            />
                                        ),
                                        okText: t("editor.color.saveLut"),
                                        cancelText: t("common.cancel"),
                                        okButtonProps: { loading: savingLut },
                                        onOk: async () => {
                                            const name = nameDraft.trim();
                                            if (!name) {
                                                message.error(t("editor.color.lutNameRequired"));
                                                throw new Error(t("editor.color.lutNameRequired"));
                                            }
                                            setSavingLut(true);
                                            try {
                                                const result = await saveAgentLut(name, lut.content);
                                                const saved = result.item;
                                                setSavedLuts((current) => [...current.filter((item) => item.name !== saved.name), saved]);
                                                upsertSavedLut(saved);
                                                set({ look: `custom:${saved.id}`, lutName: saved.name, lutText: saved.content });
                                                setLoadedLut({ name: saved.name, content: saved.content });
                                                message.success(t("editor.color.lutSaved", { name: saved.name, directory: result.directory }));
                                            } catch (error) {
                                                message.error(error instanceof Error ? error.message : t("editor.color.lutSaveFailed"));
                                            } finally {
                                                setSavingLut(false);
                                            }
                                        },
                                    });
                                } catch (error) {
                                    message.error(error instanceof Error ? error.message : t("editor.color.lutSaveFailed"));
                                }
                            }}
                    >
                            <Download className="size-3" />{t("editor.color.saveLut")}
                    </button>
                </div>
                {grade.lutName ? <div className="truncate text-[10px] text-[var(--editor-text-faint)]" title={grade.lutName}>{grade.lutName}</div> : null}
                {grade.look !== "none" ? <GradeSlider label={t("editor.color.intensity")} value={grade.lookIntensity} min={0} max={100} step={1} onChange={(lookIntensity) => set({ lookIntensity })} /> : null}
            </section> : null}
        </div>
    );
}

type HorizontalGradeLayout = { wheelsWidth: number; lookWidth: number; wheelsHidden: boolean; controlsHidden: boolean; lookHidden: boolean };
const HORIZONTAL_LAYOUT_KEY = "infinite-canvas:editor:grade-layout";
const SAVED_LUTS_KEY = "infinite-canvas:editor:luts";
const DEFAULT_HORIZONTAL_LAYOUT: HorizontalGradeLayout = { wheelsWidth: 560, lookWidth: 300, wheelsHidden: false, controlsHidden: false, lookHidden: false };

function readHorizontalLayout() {
    try {
        return { ...DEFAULT_HORIZONTAL_LAYOUT, ...JSON.parse(localStorage.getItem(HORIZONTAL_LAYOUT_KEY) || "{}") } as HorizontalGradeLayout;
    } catch {
        return DEFAULT_HORIZONTAL_LAYOUT;
    }
}

function readSavedLuts(): SavedLutPreset[] {
    try {
        const value = JSON.parse(localStorage.getItem(SAVED_LUTS_KEY) || "[]");
        return Array.isArray(value) ? value.filter((item): item is SavedLutPreset => typeof item?.id === "string" && typeof item?.name === "string" && typeof item?.content === "string") : [];
    } catch {
        return [];
    }
}

function upsertSavedLut(lut: SavedLutPreset) {
    const previous = readSavedLuts();
    const next = [...previous.filter((item) => item.name !== lut.name), lut].slice(-20);
    localStorage.setItem(SAVED_LUTS_KEY, JSON.stringify(next));
    return next;
}

function updateHorizontalLayout(setter: React.Dispatch<React.SetStateAction<HorizontalGradeLayout>>, patch: Partial<HorizontalGradeLayout>) {
    setter((current) => {
        const next = { ...current, ...patch };
        localStorage.setItem(HORIZONTAL_LAYOUT_KEY, JSON.stringify(next));
        return next;
    });
}

function clamp(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value));
}

function ModuleSplitter({ onResize }: { onResize: (delta: number) => void }) {
    const start = useRef(0);
    return (
        <div
            className="editor-grade-splitter"
            onPointerDown={(event) => {
                start.current = event.clientX;
                event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                const delta = event.clientX - start.current;
                start.current = event.clientX;
                onResize(delta);
            }}
        />
    );
}

function ColorWheel({ title, point, level, onPoint, onLevel }: { title: string; point: { x: number; y: number }; level: number; onPoint: (point: { x: number; y: number }) => void; onLevel: (value: number) => void }) {
    const wheelRef = useRef<HTMLDivElement>(null);
    const drag = (event: ReactPointerEvent) => {
        const rect = wheelRef.current?.getBoundingClientRect();
        if (!rect) return;
        let x = (event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2 - 7);
        let y = (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2 - 7);
        const magnitude = Math.hypot(x, y);
        if (magnitude > 1) {
            x /= magnitude;
            y /= magnitude;
        }
        if (magnitude < 0.06) {
            x = 0;
            y = 0;
        }
        onPoint({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
    };
    return (
        <div className="editor-color-wheel-wrap">
            <div
                ref={wheelRef}
                className="editor-color-wheel"
                onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag(event);
                }}
                onPointerMove={(event) => event.currentTarget.hasPointerCapture(event.pointerId) && drag(event)}
                onDoubleClick={() => onPoint({ x: 0, y: 0 })}
            >
                <span className="editor-color-wheel-puck" style={{ left: `${50 + point.x * 43}%`, top: `${50 + point.y * 43}%` }} />
            </div>
            <input className="editor-color-wheel-level" type="range" min={-100} max={100} step={1} value={level} onChange={(event) => onLevel(Number(event.target.value))} onDoubleClick={() => onLevel(0)} />
            <span className="editor-color-wheel-label">{title} {level ? level : ""}</span>
        </div>
    );
}

function GradeSlider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
    return (
        <div className="editor-grade-slider-row">
            <span>{label}</span>
            <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} onDoubleClick={() => onChange(0)} />
            <output>{step < 1 ? `${value > 0 ? "+" : ""}${value.toFixed(2)}` : value}</output>
        </div>
    );
}

