import { useEffect, useMemo, useState } from "react";
import { Button, Modal } from "antd";
import { Scan } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ModelPicker } from "@/components/model-picker";
import { selectableModelsByCapability, useConfigStore } from "@/stores/use-config-store";
import type { CanvasNodeData } from "@/types/canvas";

const DEPTH_MODEL_STORAGE_KEY = "canvas-depth-model";

export function CanvasNodeDepthDialog({ node, open, onClose, onConfirm, onMissingConfig }: { node: CanvasNodeData | null; open: boolean; onClose: () => void; onConfirm: (model: string) => void; onMissingConfig: () => void }) {
    const { t } = useTranslation();
    const config = useConfigStore((state) => state.config);
    const videoModels = useMemo(() => selectableModelsByCapability(config, "video"), [config]);
    const [model, setModel] = useState("");
    const durationMs = Number(node?.metadata?.durationMs);
    const durationSeconds = Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : 0;

    useEffect(() => {
        if (!open) return;
        const saved = window.localStorage.getItem(DEPTH_MODEL_STORAGE_KEY) || "";
        const preferred = videoModels.find((item) => /depth|深度/i.test(item)) || "";
        setModel(videoModels.includes(saved) ? saved : preferred || videoModels[0] || "");
    }, [open, node?.id, videoModels]);

    const changeModel = (value: string) => {
        setModel(value);
        window.localStorage.setItem(DEPTH_MODEL_STORAGE_KEY, value);
    };
    const cost = durationSeconds > 0 ? (durationSeconds / 60) * 0.1 : null;

    return (
        <Modal title={null} open={open && Boolean(node?.metadata?.content)} onCancel={onClose} footer={null} width="min(560px, calc(100vw - 32px))" centered destroyOnHidden transitionName="" maskTransitionName="">
            <div className="space-y-4" data-canvas-no-zoom data-canvas-shortcuts-ignore>
                <div>
                    <h2 className="text-xl font-semibold">{t("canvas.depth.title")}</h2>
                    <p className="mt-1 text-sm opacity-60">{t("canvas.depth.description")}</p>
                </div>
                <div className="flex items-center justify-center overflow-hidden rounded-xl border bg-black p-2">
                    <video src={node?.metadata?.content} muted playsInline preload="metadata" className="max-h-60 w-full rounded-lg object-contain" />
                </div>
                <div className="space-y-2">
                    <span className="text-sm font-medium opacity-75">{t("canvas.depth.model")}</span>
                    <ModelPicker config={config} value={model} onChange={changeModel} capability="video" fullWidth onMissingConfig={onMissingConfig} placeholder={t("canvas.depth.modelPlaceholder")} />
                </div>
                <p className="text-xs opacity-60">{cost === null ? t("canvas.depth.costUnknown") : t("canvas.depth.costEstimate", { cost: cost.toFixed(4).replace(/0+$/, "").replace(/\.$/, "") })}</p>
                <Button type="primary" size="large" className="w-full" icon={<Scan className="size-4" />} disabled={!model} onClick={() => onConfirm(model)}>
                    {t("canvas.depth.confirm")}
                </Button>
            </div>
        </Modal>
    );
}
