import { App, Dropdown, Input } from "antd";
import { Ellipsis, Eye, EyeOff, Lock, Unlock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { captionImageTransform, visibleCaptions } from "./captions";
import type { CaptionTrack, ReviewItem } from "./types";

export function CaptionHeader({ track, selected, onSelect, onChange, onDelete }: {
    track: CaptionTrack; selected: boolean; onSelect: () => void; onChange: (patch: Partial<CaptionTrack>) => void; onDelete: () => void;
}) {
    const { t } = useTranslation();
    const { modal } = App.useApp();
    const rename = () => {
        let name = track.name || "";
        modal.confirm({
            title: t("editor.project.rename"),
            content: <Input defaultValue={name} placeholder={t("editor.captions.title")} onChange={(event) => { name = event.target.value; }} />,
            onOk: () => onChange({ name: name.trim() }),
        });
    };
    return <div className={cn("editor-track-header", selected && "editor-track-header-selected", track.hidden && "editor-track-header-hidden")}
        onClick={(event) => { if (event.target === event.currentTarget) onSelect(); }}>
        <button type="button" className="flex min-w-0 flex-1 items-center gap-1 self-stretch" aria-pressed={selected} onClick={onSelect} onDoubleClick={rename}>
            <span className="editor-track-kind min-w-fit bg-amber-700 px-1">{track.id}</span>
            <span className="truncate">{track.name || t("editor.captions.title")}</span>
        </button>
        <button type="button" className={cn("editor-track-visibility", track.locked && "editor-track-lock-on")} title={t(track.locked ? "editor.rough.unlockTrack" : "editor.rough.lockTrack")} onClick={() => onChange({ locked: !track.locked })}>{track.locked ? <Lock className="size-3" /> : <Unlock className="size-3" />}</button>
        <button type="button" className="editor-track-visibility" title={t(track.hidden ? "editor.rough.showTrack" : "editor.rough.hideTrack")} onClick={() => onChange({ hidden: !track.hidden })}>{track.hidden ? <EyeOff className="size-3" /> : <Eye className="size-3" />}</button>
        <Dropdown trigger={["click"]} menu={{ items: [
            { key: "rename", label: t("editor.project.rename"), onClick: rename },
            { key: "delete", label: t("editor.captions.deleteTrack"), disabled: track.locked, danger: true, onClick: onDelete },
        ] }}><button type="button" className="editor-track-visibility" aria-label={track.id}><Ellipsis className="size-3.5" /></button></Dropdown>
    </div>;
}

export function CaptionLayer({ block, image, height }: {
    block: ReturnType<typeof visibleCaptions>[number]; image?: ReviewItem; height: number;
}) {
    if (block.imageId) {
        const transform = block.transform ?? captionImageTransform;
        return image?.url ? <img src={image.url} alt={image.title} className="pointer-events-none absolute inset-0 size-full object-contain"
            style={{ transform: `translate(${transform.x * 100}%, ${transform.y * 100}%) scale(${transform.scale})`, opacity: transform.opacity }} /> : null;
    }
    const style = block.style;
    return <div className="pointer-events-none absolute max-w-[84%] -translate-x-1/2 -translate-y-1/2 whitespace-pre-line text-center leading-tight" style={{
        left: `${style.x * 100}%`, top: `${style.y * 100}%`, opacity: style.opacity, color: style.color, fontFamily: style.fontFamily,
        fontSize: style.fontSize * (height / 720), fontWeight: style.bold ? 700 : 400,
        textShadow: style.shadow ? "0 2px 6px rgba(0,0,0,.85)" : "none",
        WebkitTextStroke: style.outline ? `${2 * height / 720}px ${style.outlineColor}` : undefined,
    }}>{block.text}</div>;
}
