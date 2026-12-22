import { useTranslation } from "react-i18next";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";

import { EDITOR_FPS, formatTimecode } from "./utils";

type TransportBarProps = {
    playhead: number;
    playing: boolean;
    totalFrames: number;
    onSeek: (frame: number) => void;
    onStep: (frames: number) => void;
    onToggle: () => void;
};

export function TransportBar({ playhead, playing, totalFrames, onSeek, onStep, onToggle }: TransportBarProps) {
    const { t } = useTranslation();

    return (
        <div className="editor-transport">
            <button type="button" className="editor-icon-button" onClick={() => onStep(-1)} title={t("editor.rough.prevFrame")}>
                <SkipBack className="size-3.5" />
            </button>
            <button type="button" className="editor-play-button" onClick={onToggle} title={playing ? t("editor.rough.pause") : t("editor.rough.play")}>
                {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            </button>
            <button type="button" className="editor-icon-button" onClick={() => onStep(1)} title={t("editor.rough.nextFrame")}>
                <SkipForward className="size-3.5" />
            </button>
            <input type="range" min={0} max={totalFrames} step={1 / EDITOR_FPS} value={Math.min(playhead, totalFrames)} onChange={(event) => onSeek(Number(event.target.value))} className="editor-scrubber" />
            <span className="editor-timecode editor-timecode-current">{formatTimecode(playhead / EDITOR_FPS)}</span>
            <span className="editor-timecode editor-timecode-muted">/ {formatTimecode(totalFrames / EDITOR_FPS)}</span>
        </div>
    );
}
