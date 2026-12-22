import { useTranslation } from "react-i18next";

import { formatTimecode } from "./utils";

type TimelineRulerProps = {
    labels: number[];
    secondWidth: number;
    inFrame: number | null;
    outFrame: number | null;
    pxPerFrame: number;
    gridStyle: React.CSSProperties;
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
};

export function TimelineRuler({ labels, secondWidth, inFrame, outFrame, pxPerFrame, gridStyle, onPointerDown }: TimelineRulerProps) {
    const { t } = useTranslation();

    return (
        <div className="editor-ruler" style={gridStyle} onPointerDown={onPointerDown}>
            {labels.map((second) => (
                <span key={second} className="editor-ruler-label" style={{ left: second * secondWidth }}>
                    {formatTimecode(second).slice(0, 8)}
                </span>
            ))}
            {inFrame !== null ? <span className="editor-range-line editor-range-line-in" style={{ left: inFrame * pxPerFrame }} title={t("editor.rough.markIn")} /> : null}
            {outFrame !== null ? <span className="editor-range-line editor-range-line-out" style={{ left: outFrame * pxPerFrame }} title={t("editor.rough.markOut")} /> : null}
        </div>
    );
}
