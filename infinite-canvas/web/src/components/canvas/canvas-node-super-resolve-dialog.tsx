import { useEffect, useMemo, useState } from "react";
import { Button, Modal, Segmented } from "antd";
import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ModelPicker } from "@/components/model-picker";
import { selectableModelsByCapability, useConfigStore } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export type VideoEnhanceResolution = "720p" | "1080p" | "2k" | "4k";

const VIDEO_MODEL_STORAGE_KEY = "canvas-video-enhance-model";
const IMAGE_MODEL_STORAGE_KEY = "canvas-image-enhance-model";
const RESOLUTIONS: Array<{ value: VideoEnhanceResolution; label: string; rate: number }> = [
    { value: "720p", label: "720p", rate: 2.5 },
    { value: "1080p", label: "1080p", rate: 5 },
    { value: "2k", label: "2K", rate: 10 },
    { value: "4k", label: "4K", rate: 20 },
];

export function CanvasNodeSuperResolveDialog({ node, open, onClose, onConfirm, onMissingConfig }: { node: CanvasNodeData | null; open: boolean; onClose: () => void; onConfirm: (payload: { model: string; resolution?: VideoEnhanceResolution }) => void; onMissingConfig: () => void }) {
    const { t } = useTranslation();
    const config = useConfigStore((state) => state.config);
    const isVideo = node?.type === CanvasNodeType.Video;
    const capability = isVideo ? "video" : "image";
    const models = useMemo(() => selectableModelsByCapability(config, capability), [config, capability]);
    const storageKey = isVideo ? VIDEO_MODEL_STORAGE_KEY : IMAGE_MODEL_STORAGE_KEY;
    const [model, setModel] = useState("");
    const [resolution, setResolution] = useState<VideoEnhanceResolution>("1080p");
    const durationMs = Number(node?.metadata?.durationMs);
    const durationSeconds = Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : 0;

    useEffect(() => {
        if (!open) return;
        const saved = window.localStorage.getItem(storageKey) || "";
        const preferred = models.find((item) => /enhance|super|超分/i.test(item)) || "";
        setModel(models.includes(saved) ? saved : preferred || models[0] || "");
        setResolution("1080p");
    }, [open, node?.id, models, storageKey]);

    const changeModel = (value: string) => {
        setModel(value);
        window.localStorage.setItem(storageKey, value);
    };
    const rate = RESOLUTIONS.find((item) => item.value === resolution)?.rate ?? 5;
    const cost = isVideo && durationSeconds > 0 ? (durationSeconds / 60) * rate : null;

    return (
        <Modal title={null} open={open && Boolean(node?.metadata?.content)} onCancel={onClose} footer={null} width="min(560px, calc(100vw - 32px))" centered destroyOnHidden transitionName="" maskTransitionName="">
            <div className="space-y-4" data-canvas-no-zoom data-canvas-shortcuts-ignore>
                <div>
                    <h2 className="text-xl font-semibold">{isVideo ? t("canvas.superResolve.videoTitle") : t("canvas.superResolve.imageTitle")}</h2>
                    <p className="mt-1 text-sm opacity-60">{isVideo ? t("canvas.superResolve.videoDescription") : t("canvas.superResolve.imageDescription")}</p>
                </div>
                <div className="flex items-center justify-center overflow-hidden rounded-xl border bg-black p-2">
                    {isVideo ? (
                        <video src={node?.metadata?.content} muted playsInline preload="metadata" className="max-h-60 w-full rounded-lg object-contain" />
                    ) : (
                        <img src={node?.metadata?.content} alt="" className="max-h-60 max-w-full object-contain" draggable={false} />
                    )}
                </div>
                <div className="space-y-2">
                    <span className="text-sm font-medium opacity-75">{t("canvas.superResolve.model")}</span>
                    <ModelPicker config={config} value={model} onChange={changeModel} capability={capability} fullWidth onMissingConfig={onMissingConfig} placeholder={t("canvas.superResolve.modelPlaceholder")} />
                </div>
                {isVideo ? (
                    <div className="space-y-2">
                        <span className="text-sm font-medium opacity-75">{t("canvas.superResolve.resolution")}</span>
                        <Segmented block size="large" value={resolution} onChange={(value) => setResolution(value as VideoEnhanceResolution)} options={RESOLUTIONS.map((item) => ({ value: item.value, label: item.label }))} />
                    </div>
                ) : null}
                {isVideo ? <p className="text-xs opacity-60">{cost === null ? t("canvas.superResolve.costUnknown") : t("canvas.superResolve.costEstimate", { cost: cost.toFixed(2) })}</p> : null}
                <Button type="primary" size="large" className="w-full" icon={<Sparkles className="size-4" />} disabled={!model} onClick={() => onConfirm(isVideo ? { model, resolution } : { model })}>
                    {t("canvas.superResolve.confirm")}
                </Button>
            </div>
        </Modal>
    );
}
