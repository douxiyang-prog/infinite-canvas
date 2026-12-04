import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { App, Button, Input, InputNumber, Modal, Switch, Tooltip } from "antd";
import { Eraser, Layers, Redo2, Trash2, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ModelPicker } from "@/components/model-picker";
import { readImageMeta } from "@/lib/image-utils";
import { getDefaultLayerOutputCount, getLayerDecompositionLimit, supportsLayerOutputLimit } from "@/lib/canvas/canvas-layer-decomposition";
import { createPromptPreset, promptPresetDisplayName, type LayerSplitPromptPreset } from "@/services/api/prompt-presets";
import { selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";
import { usePromptPresetStore } from "@/stores/use-prompt-preset-store";
import { NewApiGenerationCost } from "./new-api-generation-cost";

export type CanvasLayerAnnotationRegion = { color: string; label: string };

export type CanvasLayerDecompositionPayload = {
    prompt: string;
    maxImages: number;
    force1K: boolean;
    annotationDataUrl?: string;
    regions: CanvasLayerAnnotationRegion[];
    subtractFromBase: boolean;
};

type Point = { x: number; y: number };
type AnnotationStroke = { color: string; size: number; erase: boolean; points: Point[] };

const annotationColors = [
    { color: "#ff453a", labelKey: "canvas.editors.layerSplitColorRed" },
    { color: "#30d158", labelKey: "canvas.editors.layerSplitColorGreen" },
    { color: "#0a84ff", labelKey: "canvas.editors.layerSplitColorBlue" },
    { color: "#ffd60a", labelKey: "canvas.editors.layerSplitColorYellow" },
    { color: "#bf5af2", labelKey: "canvas.editors.layerSplitColorPurple" },
] as const;

export function CanvasNodeLayerDecompositionDialog({
    dataUrl,
    open,
    config,
    maxImages,
    onClose,
    onModelChange,
    onMissingConfig,
    onConfirm,
}: {
    dataUrl: string;
    open: boolean;
    config: AiConfig;
    maxImages: number;
    onClose: () => void;
    onModelChange: (model: string) => void;
    onMissingConfig: () => void;
    onConfirm: (payload: CanvasLayerDecompositionPayload) => void | Promise<void>;
}) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const presets = usePromptPresetStore((state) => state.presets).filter((preset) => preset.category === "layerSplit" && preset.enabled) as LayerSplitPromptPreset[];
    const savePreset = usePromptPresetStore((state) => state.savePreset);
    const [prompt, setPrompt] = useState("");
    const [outputCount, setOutputCount] = useState(() => getDefaultLayerOutputCount(maxImages));
    const [activePresetId, setActivePresetId] = useState("");
    const [presetName, setPresetName] = useState("");
    const [savingPreset, setSavingPreset] = useState(false);
    const [image, setImage] = useState<{ width: number; height: number } | null>(null);
    const [strokes, setStrokes] = useState<AnnotationStroke[]>([]);
    const [redoStrokes, setRedoStrokes] = useState<AnnotationStroke[]>([]);
    const [selectedColor, setSelectedColor] = useState<string>(annotationColors[0].color);
    const [brushSize, setBrushSize] = useState(10);
    const [erasing, setErasing] = useState(false);
    const [regionLabels, setRegionLabels] = useState<Record<string, string>>({});
    const [subtractFromBase, setSubtractFromBase] = useState(true);
    const [force1K, setForce1K] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const drawingRef = useRef(false);
    const hasOutputLimit = supportsLayerOutputLimit(config.model);
    const allowedModels = selectableModelsByCapability(config, "image").filter((model) => Boolean(getLayerDecompositionLimit(model)));
    const desiredLayerCount = Math.max(1, outputCount - 1);
    const canSubmit = Boolean(prompt.trim()) && !submitting;

    useEffect(() => {
        if (!open) return;
        setPrompt(t("canvas.editors.layerSplitPrompt"));
        setOutputCount(getDefaultLayerOutputCount(maxImages));
        setActivePresetId("");
        setPresetName("");
        setSavingPreset(false);
        setStrokes([]);
        setRedoStrokes([]);
        setSelectedColor(annotationColors[0].color);
        setBrushSize(10);
        setErasing(false);
        setSubtractFromBase(true);
        setForce1K(false);
        setSubmitting(false);
        setRegionLabels(Object.fromEntries(annotationColors.map((item) => [item.color, t(item.labelKey)])));
    }, [dataUrl, open, t]);

    useEffect(() => {
        if (!open) return;
        setImage(null);
        void readImageMeta(dataUrl).then(setImage);
    }, [dataUrl, open]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !image) return;
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d");
        if (context) drawAnnotationStrokes(context, strokes, image.width, image.height, 0.72);
    }, [image, strokes]);

    const updatePrompt = (value: string) => {
        setPrompt(value);
        setActivePresetId("");
    };
    const updateModel = (model: string) => {
        onModelChange(model);
        setActivePresetId("");
        setOutputCount(getDefaultLayerOutputCount(getLayerDecompositionLimit(model) || maxImages));
    };
    const applyPreset = (preset: LayerSplitPromptPreset) => {
        setPrompt(preset.params.prompt);
        setOutputCount(Math.max(2, Math.min(getLayerDecompositionLimit(preset.params.model) || maxImages, preset.params.maxImages)));
        if (preset.params.regions?.length) {
            setRegionLabels((current) => ({ ...current, ...Object.fromEntries(preset.params.regions!.map((region) => [region.color, region.label])) }));
        }
        setSubtractFromBase(preset.params.subtractFromBase !== false);
        setForce1K(preset.params.force1K === true);
        setActivePresetId(preset.id);
        if (allowedModels.includes(preset.params.model)) onModelChange(preset.params.model);
        else message.warning(t("canvas.editors.layerSplitPresetModelUnavailable"));
    };
    const saveCurrentPreset = () => {
        if (!presetName.trim() || !prompt.trim()) return;
        const preset = createPromptPreset({
            category: "layerSplit",
            name: presetName,
            params: {
                model: config.model,
                prompt: prompt.trim(),
                maxImages: outputCount,
                force1K,
                regions: annotationColors.map((item) => ({ color: item.color, label: regionLabels[item.color]?.trim() || t(item.labelKey) })),
                subtractFromBase,
            },
            prompt: prompt.trim(),
            builtIn: false,
        });
        savePreset(preset);
        setActivePresetId(preset.id);
        setPresetName("");
        setSavingPreset(false);
        message.success(t("canvas.editors.layerSplitPresetSaved"));
    };
    const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return null;
        return {
            x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
        };
    };
    const startDrawing = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const point = pointFromEvent(event);
        if (!point) return;
        drawingRef.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        setRedoStrokes([]);
        setStrokes((current) => [...current, { color: selectedColor, size: brushSize / 500, erase: erasing, points: [point] }]);
    };
    const continueDrawing = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (!drawingRef.current) return;
        const point = pointFromEvent(event);
        if (!point) return;
        setStrokes((current) => {
            if (!current.length) return current;
            const next = current.slice();
            const last = next[next.length - 1];
            next[next.length - 1] = { ...last, points: [...last.points, point] };
            return next;
        });
    };
    const stopDrawing = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        drawingRef.current = false;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };
    const undo = () => {
        setStrokes((current) => {
            const stroke = current.at(-1);
            if (!stroke) return current;
            setRedoStrokes((redo) => [...redo, stroke]);
            return current.slice(0, -1);
        });
    };
    const redo = () => {
        setRedoStrokes((current) => {
            const stroke = current.at(-1);
            if (!stroke) return current;
            setStrokes((drawn) => [...drawn, stroke]);
            return current.slice(0, -1);
        });
    };
    const usedRegions = annotationColors.filter((item) => strokes.some((stroke) => !stroke.erase && stroke.color === item.color)).map((item) => ({ color: item.color, label: regionLabels[item.color]?.trim() || t(item.labelKey) }));
    const annotationColorLabel = (color: string) => {
        const item = annotationColors.find((candidate) => candidate.color === color);
        return item ? t(item.labelKey) : color;
    };

    const submit = async () => {
        if (!canSubmit || !image) return;
        setSubmitting(true);
        try {
            const annotationDataUrl = strokes.length ? await buildAnnotationDataUrl(dataUrl, strokes, image.width, image.height) : undefined;
            const instructions =
                usedRegions.length > 0 ? [t("canvas.editors.layerSplitAnnotationIntro"), ...usedRegions.map((region) => t("canvas.editors.layerSplitAnnotationRegion", { color: annotationColorLabel(region.color), label: region.label }))].join("\n") : "";
            await onConfirm({
                prompt: [prompt.trim(), t("canvas.editors.layerSplitDesiredCount", { count: desiredLayerCount }), instructions].filter(Boolean).join("\n\n"),
                maxImages: outputCount,
                force1K,
                annotationDataUrl,
                regions: usedRegions,
                subtractFromBase,
            });
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("canvas.projectPage.generationFailed"));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal title={null} open={open && Boolean(dataUrl)} onCancel={onClose} footer={null} width={1040} centered destroyOnHidden>
            <div className="max-h-[84vh] space-y-5 overflow-y-auto pr-1">
                <div>
                    <h2 className="text-xl font-semibold">{t("canvas.editors.layerSplitTitle")}</h2>
                    <p className="mt-1 text-sm leading-5 opacity-60">{t("canvas.editors.layerSplitDescription")}</p>
                </div>
                <div className="grid gap-6 md:grid-cols-[minmax(360px,1fr)_390px]">
                    <div className="space-y-3 rounded-xl border p-4">
                        <div
                            className="relative mx-auto w-full max-w-[560px] select-none overflow-hidden rounded-lg bg-[linear-gradient(45deg,rgba(127,127,127,.08)_25%,transparent_25%,transparent_75%,rgba(127,127,127,.08)_75%),linear-gradient(45deg,rgba(127,127,127,.08)_25%,transparent_25%,transparent_75%,rgba(127,127,127,.08)_75%)] bg-[length:20px_20px] bg-[position:0_0,10px_10px]"
                            style={image ? { aspectRatio: `${image.width} / ${image.height}` } : { minHeight: 300 }}
                        >
                            <img src={dataUrl} alt="" className="absolute inset-0 size-full object-fill" draggable={false} />
                            <canvas
                                ref={canvasRef}
                                className="absolute inset-0 size-full cursor-crosshair touch-none"
                                onPointerDown={startDrawing}
                                onPointerMove={continueDrawing}
                                onPointerUp={stopDrawing}
                                onPointerCancel={stopDrawing}
                                aria-label={t("canvas.editors.layerSplitAnnotationHint")}
                            />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            {annotationColors.map((item) => (
                                <Tooltip key={item.color} title={regionLabels[item.color] || t(item.labelKey)}>
                                    <button
                                        type="button"
                                        className={`size-7 rounded-full border-2 transition ${!erasing && selectedColor === item.color ? "scale-110 border-foreground" : "border-transparent"}`}
                                        style={{ background: item.color }}
                                        aria-label={t(item.labelKey)}
                                        onClick={() => {
                                            setSelectedColor(item.color);
                                            setErasing(false);
                                        }}
                                    />
                                </Tooltip>
                            ))}
                            <Button size="small" type={erasing ? "primary" : "default"} icon={<Eraser className="size-3.5" />} onClick={() => setErasing((current) => !current)}>
                                {t("canvas.editors.layerSplitErase")}
                            </Button>
                            <label className="ml-auto flex items-center gap-2 text-xs opacity-65">
                                {t("canvas.editors.layerSplitBrushSize")}
                                <input className="w-24 cursor-pointer accent-current" type="range" min={2} max={24} value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} />
                            </label>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            <span className="text-xs leading-5 opacity-50">{t("canvas.editors.layerSplitAnnotationHint")}</span>
                            <div className="flex shrink-0 items-center gap-1">
                                <Button type="text" size="small" icon={<Undo2 className="size-3.5" />} disabled={!strokes.length} onClick={undo} aria-label={t("canvas.editors.undoMask")} />
                                <Button type="text" size="small" icon={<Redo2 className="size-3.5" />} disabled={!redoStrokes.length} onClick={redo} aria-label={t("canvas.editors.redoMask")} />
                                <Button
                                    type="text"
                                    size="small"
                                    icon={<Trash2 className="size-3.5" />}
                                    disabled={!strokes.length}
                                    onClick={() => {
                                        setStrokes([]);
                                        setRedoStrokes([]);
                                    }}
                                    aria-label={t("canvas.editors.layerSplitClearMarks")}
                                />
                            </div>
                        </div>
                        <div className="space-y-2 border-t pt-3">
                            <div className="font-medium opacity-70">{t("canvas.editors.layerSplitRegionLabels")}</div>
                            <div className="grid grid-cols-2 gap-2">
                                {annotationColors.map((item) => (
                                    <label key={item.color} className="flex items-center gap-2">
                                        <span className="size-3 shrink-0 rounded-full" style={{ background: item.color }} />
                                        <Input size="small" value={regionLabels[item.color] || ""} onChange={(event) => setRegionLabels((current) => ({ ...current, [item.color]: event.target.value }))} />
                                    </label>
                                ))}
                            </div>
                        </div>
                    </div>

                    <div className="max-h-[72vh] space-y-5 overflow-y-auto py-1 pr-1">
                        <section className="space-y-2">
                            <div className="font-medium opacity-75">{t("canvas.editors.layerSplitModel")}</div>
                            <ModelPicker config={config} value={config.model} onChange={updateModel} capability="image" allowedModels={allowedModels} onMissingConfig={onMissingConfig} fullWidth />
                        </section>
                        <section className="space-y-2">
                            <div className="font-medium opacity-75">{t("canvas.editors.layerSplitPresets")}</div>
                            {presets.length ? (
                                <div className="grid grid-cols-2 gap-2">
                                    {presets.map((preset) => (
                                        <Button key={preset.id} size="small" type={activePresetId === preset.id ? "primary" : "default"} onClick={() => applyPreset(preset)}>
                                            {promptPresetDisplayName(preset)}
                                        </Button>
                                    ))}
                                </div>
                            ) : (
                                <div className="text-xs leading-5 opacity-50">{t("canvas.editors.layerSplitNoPresets")}</div>
                            )}
                        </section>
                        <label className="block space-y-2">
                            <span className="font-medium opacity-75">{t("canvas.editors.layerSplitPromptLabel")}</span>
                            <Input.TextArea value={prompt} onChange={(event) => updatePrompt(event.target.value)} autoSize={{ minRows: 5, maxRows: 9 }} placeholder={t("canvas.editors.layerSplitPromptPlaceholder")} />
                        </label>
                        <div className="space-y-2">
                            <div className="flex items-center justify-between gap-3">
                                <span className="font-medium opacity-75">{t("canvas.editors.layerSplitCount")}</span>
                                <span className="text-xs opacity-55">{t("canvas.editors.layerSplitCountHint", { count: outputCount })}</span>
                            </div>
                            <InputNumber className="w-full" min={1} max={Math.max(1, maxImages - 1)} precision={0} value={desiredLayerCount} onChange={(value) => setOutputCount(Math.max(2, Math.min(maxImages, (Number(value) || 1) + 1)))} />
                            {!hasOutputLimit ? <div className="text-xs leading-5 opacity-50">{t("canvas.editors.layerSplitCountPromptOnly")}</div> : null}
                        </div>
                        <div className="rounded-xl border px-4 py-3 text-xs leading-5 opacity-60">{t("canvas.editors.layerSplitModelHint")}</div>
                        <div className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
                            <div>
                                <div className="text-sm font-medium">{t("canvas.editors.layerSplitForce1K")}</div>
                                <div className="mt-1 text-xs leading-5 opacity-55">{t("canvas.editors.layerSplitForce1KHint")}</div>
                            </div>
                            <Switch checked={force1K} onChange={setForce1K} />
                        </div>
                        <div className="flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
                            <div>
                                <div className="text-sm font-medium">{t("canvas.editors.layerSplitSubtractBase")}</div>
                                <div className="mt-1 text-xs leading-5 opacity-55">{t("canvas.editors.layerSplitSubtractBaseHint")}</div>
                            </div>
                            <Switch checked={subtractFromBase} onChange={setSubtractFromBase} />
                        </div>
                        <div className="space-y-2">
                            {savingPreset ? (
                                <div className="flex gap-2">
                                    <Input size="small" value={presetName} onChange={(event) => setPresetName(event.target.value)} placeholder={t("canvas.editors.layerSplitPresetName")} />
                                    <Button size="small" onClick={saveCurrentPreset}>
                                        {t("common.save")}
                                    </Button>
                                </div>
                            ) : null}
                            <Button className="w-full" size="small" onClick={() => setSavingPreset((current) => !current)}>
                                {t("canvas.editors.layerSplitSaveConfig")}
                            </Button>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <NewApiGenerationCost config={force1K ? { ...config, size: "1024x1024" } : config} mode="image" count={outputCount} referenceImageCount={1} layerDecomposition />
                            <Button type="primary" size="large" loading={submitting} icon={<Layers className="size-4" />} disabled={!canSubmit} onClick={() => void submit()}>
                                {t("canvas.editors.layerSplitGenerate")}
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </Modal>
    );
}

function drawAnnotationStrokes(context: CanvasRenderingContext2D, strokes: AnnotationStroke[], width: number, height: number, alpha: number) {
    context.clearRect(0, 0, width, height);
    const minDimension = Math.min(width, height);
    for (const stroke of strokes) {
        context.save();
        context.globalCompositeOperation = stroke.erase ? "destination-out" : "source-over";
        context.globalAlpha = stroke.erase ? 1 : alpha;
        context.strokeStyle = stroke.color;
        context.fillStyle = stroke.color;
        context.lineWidth = Math.max(2, minDimension * stroke.size);
        context.lineCap = "round";
        context.lineJoin = "round";
        const first = stroke.points[0];
        const last = stroke.points.at(-1);
        if (!first || !last) {
            context.restore();
            continue;
        }
        if (stroke.points.length === 1) {
            context.beginPath();
            context.arc(first.x * width, first.y * height, context.lineWidth / 2, 0, Math.PI * 2);
            context.fill();
            context.restore();
            continue;
        }
        context.beginPath();
        context.moveTo(first.x * width, first.y * height);
        for (const point of stroke.points.slice(1)) context.lineTo(point.x * width, point.y * height);
        context.stroke();
        context.restore();
    }
}

async function buildAnnotationDataUrl(dataUrl: string, strokes: AnnotationStroke[], width: number, height: number) {
    const source = await loadImage(dataUrl);
    const overlay = document.createElement("canvas");
    overlay.width = width;
    overlay.height = height;
    const overlayContext = overlay.getContext("2d");
    if (!overlayContext) throw new Error("Unable to create annotation canvas");
    drawAnnotationStrokes(overlayContext, strokes, width, height, 1);

    const output = document.createElement("canvas");
    output.width = width;
    output.height = height;
    const context = output.getContext("2d");
    if (!context) throw new Error("Unable to create annotated image");
    context.drawImage(source, 0, 0, width, height);
    context.globalAlpha = 0.42;
    context.drawImage(overlay, 0, 0);
    return output.toDataURL("image/png");
}

function loadImage(src: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Unable to read source image"));
        image.src = src;
    });
}
