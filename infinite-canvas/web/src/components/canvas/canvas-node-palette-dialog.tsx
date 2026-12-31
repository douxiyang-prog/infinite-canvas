import { useEffect, useState } from "react";
import { Button, Modal, Segmented } from "antd";
import { Palette } from "lucide-react";
import { useTranslation } from "react-i18next";

const PALETTE_COUNTS = [4, 8, 16, 32];

export function CanvasNodePaletteDialog({ dataUrl, open, onClose, onConfirm }: { dataUrl: string; open: boolean; onClose: () => void; onConfirm: (count: number) => void }) {
    const { t } = useTranslation();
    const [count, setCount] = useState(16);

    useEffect(() => {
        if (open) setCount(16);
    }, [open, dataUrl]);

    return (
        <Modal title={null} open={open && Boolean(dataUrl)} onCancel={onClose} footer={null} width="min(520px, calc(100vw - 32px))" centered destroyOnHidden transitionName="" maskTransitionName="">
            <div className="space-y-4" data-canvas-no-zoom data-canvas-shortcuts-ignore>
                <div>
                    <h2 className="text-xl font-semibold">{t("canvas.editors.paletteTitle")}</h2>
                    <p className="mt-1 text-sm opacity-60">{t("canvas.editors.paletteDescription")}</p>
                </div>
                <div className="flex items-center justify-center overflow-hidden rounded-xl border p-3">
                    <img src={dataUrl} alt="" className="max-h-60 max-w-full object-contain" draggable={false} />
                </div>
                <div className="space-y-2">
                    <span className="text-sm font-medium opacity-75">{t("canvas.editors.paletteCount")}</span>
                    <Segmented
                        block
                        size="large"
                        value={count}
                        onChange={(value) => setCount(Number(value))}
                        options={PALETTE_COUNTS.map((value) => ({ value, label: t("canvas.editors.paletteCountOption", { count: value }) }))}
                    />
                </div>
                <Button type="primary" size="large" className="w-full" icon={<Palette className="size-4" />} onClick={() => onConfirm(count)}>
                    {t("canvas.editors.paletteExtract")}
                </Button>
            </div>
        </Modal>
    );
}
