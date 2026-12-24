import { useTranslation } from "react-i18next";
import { Eye, EyeOff, Headphones, Lock, Unlock, Volume2, VolumeX } from "lucide-react";

import { cn } from "@/lib/utils";
import { isAudioTrackId, type TimelineTrack } from "./types";
import { LevelMeter, type MeterLevel } from "./level-meter";

type TrackHeaderProps = {
    track: TimelineTrack["id"];
    label?: string;
    hidden: boolean;
    muted: boolean;
    solo: boolean;
    locked: boolean;
    selected?: boolean;
    onSelect: () => void;
    onToggle: () => void;
    onToggleMute: () => void;
    onToggleSolo: () => void;
    onToggleLock: () => void;
    meter?: MeterLevel;
};

export function TrackHeader({ track, label, hidden, muted, solo, locked, selected, onSelect, onToggle, onToggleMute, onToggleSolo, onToggleLock, meter }: TrackHeaderProps) {
    const { t } = useTranslation();
    const audio = isAudioTrackId(track);

    return (
        <div
            role="button"
            tabIndex={0}
            className={cn("editor-track-header", hidden && "editor-track-header-hidden", selected && "editor-track-header-selected")}
            onClick={onSelect}
            onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect();
                }
            }}
        >
            <span className={cn("editor-track-kind", audio && "editor-track-kind-audio")}>{audio ? "A" : "V"}</span>
            <span className="min-w-0 flex-1 truncate" title={label ? `${track} · ${label}` : track}>
                {track}
                {label ? ` · ${label}` : ""}
            </span>
            <button
                type="button"
                className={cn("editor-track-visibility", locked && "editor-track-lock-on")}
                title={locked ? t("editor.rough.unlockTrack") : t("editor.rough.lockTrack")}
                onClick={(event) => {
                    event.stopPropagation();
                    onToggleLock();
                }}
            >
                {locked ? <Lock className="size-3" /> : <Unlock className="size-3" />}
            </button>
            <button
                type="button"
                className={cn("editor-track-visibility", muted && "editor-track-mute-on")}
                title={muted ? t("editor.rough.unmuteTrack") : t("editor.rough.muteTrack")}
                onClick={(event) => {
                    event.stopPropagation();
                    onToggleMute();
                }}
            >
                {muted ? <VolumeX className="size-3" /> : <Volume2 className="size-3" />}
            </button>
            <button
                type="button"
                className={cn("editor-track-visibility", solo && "editor-track-solo-on")}
                title={solo ? t("editor.rough.unsoloTrack") : t("editor.rough.soloTrack")}
                onClick={(event) => {
                    event.stopPropagation();
                    onToggleSolo();
                }}
            >
                <Headphones className="size-3" />
            </button>
            <button
                type="button"
                className="editor-track-visibility"
                title={hidden ? t("editor.rough.showTrack") : t("editor.rough.hideTrack")}
                onClick={(event) => {
                    event.stopPropagation();
                    onToggle();
                }}
            >
                {hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
            </button>
            {audio && meter ? <LevelMeter level={meter} /> : null}
        </div>
    );
}
