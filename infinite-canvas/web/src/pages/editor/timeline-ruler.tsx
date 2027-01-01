import { useTranslation } from "react-i18next";

import { formatTimecode } from "./utils";

type TimelineRulerProps = {
    labels: number[];
    secondWidth: number;
    inFrame: number | null;
    outFrame: number | null;
    pxPerFrame: number;
    fps: number;
    minorDivisions: number;
    gridStyle: React.CSSProperties;
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
};

export function TimelineRuler({ labels, secondWidth, inFrame, outFrame, pxPerFrame, fps, minorDivisions, gridStyle, onPointerDown }: TimelineRulerProps) {
    const { t } = useTranslation();
    const minorWidth = Math.max(2, secondWidth / minorDivisions);

    return (
        <div className="editor-ruler" tabIndex={-1} style={gridStyle} onPointerDown={onPointerDown}>
            <span className="editor-ruler-minor-ticks" style={{ backgroundSize: `${minorWidth}px 100%` }} />
            {labels.map((second) => (
                <span key={second} className="editor-ruler-label" style={{ left: second * secondWidth }}>
                    {formatTimecode(second, fps)}
                </span>
            ))}
            {inFrame !== null ? <span className="editor-range-line editor-range-line-in" style={{ left: inFrame * pxPerFrame }} title={t("editor.rough.markIn")} /> : null}
            {outFrame !== null ? <span className="editor-range-line editor-range-line-out" style={{ left: outFrame * pxPerFrame }} title={t("editor.rough.markOut")} /> : null}
        </div>
    );
}
