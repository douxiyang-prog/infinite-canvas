import { useTranslation } from "react-i18next";
import { Eye, EyeOff } from "lucide-react";

import { cn } from "@/lib/utils";
import type { TimelineTrack } from "./types";

type TrackHeaderProps = {
    track: TimelineTrack["id"];
    label?: string;
    hidden: boolean;
    onToggle: () => void;
};

export function TrackHeader({ track, label, hidden, onToggle }: TrackHeaderProps) {
    const { t } = useTranslation();
    const audio = track === "A1";

    return (
        <div className={cn("editor-track-header", hidden && "editor-track-header-hidden")}>
            <span className={cn("editor-track-kind", audio && "editor-track-kind-audio")}>{audio ? "A" : "V"}</span>
            <span className="min-w-0 flex-1 truncate" title={label ? `${track} · ${label}` : track}>
                {track}
                {label ? ` · ${label}` : ""}
            </span>
            <button type="button" className="editor-track-visibility" title={hidden ? t("editor.rough.showTrack") : t("editor.rough.hideTrack")} onClick={onToggle}>
                {hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
            </button>
        </div>
    );
}
