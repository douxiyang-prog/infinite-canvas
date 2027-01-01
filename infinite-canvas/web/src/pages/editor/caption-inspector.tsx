import { Input, InputNumber, Select, Slider, Switch } from "antd";
import { useTranslation } from "react-i18next";

import { captionImageTransform, DEFAULT_CAPTION_STYLE, normalizeCaptionStyle } from "./captions";
import type { CaptionBlock, CaptionStyle, CaptionTrack, ReviewItem } from "./types";

export function CaptionInspector({ caption, track, image, onChange, onStyleChange, onReplace }: {
    caption: CaptionBlock | null;
    track: CaptionTrack;
    image?: ReviewItem;
    onChange: (patch: Partial<CaptionBlock>) => void;
    onStyleChange: (style: CaptionStyle) => void;
    onReplace: () => void;
}) {
    const { t } = useTranslation();
    const current = normalizeCaptionStyle({ ...track.style, ...caption?.style });
    const setStyle = (patch: Partial<CaptionStyle>) => {
        if (caption) onChange({ style: { ...caption.style, ...patch } });
        else onStyleChange({ ...current, ...patch });
    };
    const transform = caption?.transform ?? captionImageTransform;
    const setTransform = (patch: Partial<typeof transform>) => onChange({ transform: { ...transform, ...patch } });
    const heading = <div className="editor-inspector-eyebrow">{track.id} · {track.name || t("editor.captions.title")}</div>;
    if (track.locked) return <div className="editor-inspector-content">{heading}<div className="editor-inspector-tip">{t("editor.rough.trackLocked")}</div></div>;
    if (caption?.imageId) return (
        <div className="editor-inspector-content space-y-3">
            {heading}
            {image?.url ? <img src={image.url} alt={image.title} className="h-28 w-full rounded object-contain" style={{ background: "repeating-conic-gradient(#8883 0 25%, transparent 0 50%) 0 0 / 16px 16px" }} /> : <div className="editor-inspector-tip">{t("editor.inspector.missingClip")}</div>}
            <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate">{image?.name ?? caption.text}</span>
                <button className="shrink-0 text-amber-500" onClick={onReplace}>{t("editor.captions.replace")}</button>
            </div>
            <CaptionNumber label={t("editor.inspector.scale")} value={Math.round(transform.scale * 100)} min={10} max={400} suffix="%" onChange={(scale) => setTransform({ scale: scale / 100 })} />
            <CaptionNumber label={t("editor.captions.x")} value={Math.round(transform.x * 100 + 50)} min={0} max={100} suffix="%" onChange={(x) => setTransform({ x: (x - 50) / 100 })} />
            <CaptionNumber label={t("editor.captions.y")} value={Math.round(transform.y * 100 + 50)} min={0} max={100} suffix="%" onChange={(y) => setTransform({ y: (y - 50) / 100 })} />
            <CaptionNumber label={t("editor.inspector.opacity")} value={Math.round(transform.opacity * 100)} min={0} max={100} suffix="%" onChange={(opacity) => setTransform({ opacity: opacity / 100 })} />
            <button className="editor-inspector-detach" onClick={() => onChange({ transform: captionImageTransform })}>{t("editor.inspector.resetTransform")}</button>
        </div>
    );
    return (
        <div className="editor-inspector-content">
            {heading}
            {caption ? (
                <div className="mt-3 rounded-lg border border-stone-800 p-3">
                    <div className="mb-2 text-[11px] text-stone-500">{t("editor.captions.text")}</div>
                    <Input.TextArea className="editor-caption-text" rows={4} value={caption.text} onKeyDown={(event) => { if (event.key === "Escape" && !event.nativeEvent.isComposing) event.currentTarget.blur(); }} onChange={(event) => onChange({ text: event.target.value })} />
                </div>
            ) : <div className="editor-inspector-tip">{t("editor.captions.select")}</div>}
            <section className="editor-inspector-section mt-4">
                <div className="editor-inspector-section-title">{t("editor.captions.style")}</div>
                <div className="space-y-2.5">
                    <Select
                        value={current.fontFamily}
                        options={["Arial", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "serif", "monospace"].map((fontFamily) => ({ value: fontFamily, label: fontFamily }))}
                        onChange={(fontFamily) => setStyle({ fontFamily })}
                    />
                    <CaptionNumber label={t("editor.captions.size")} value={current.fontSize} min={24} max={180} onChange={(fontSize) => setStyle({ fontSize })} />
                    <CaptionNumber label={t("editor.captions.x")} value={Math.round(current.x * 100)} min={0} max={100} suffix="%" onChange={(x) => setStyle({ x: x / 100 })} />
                    <CaptionNumber label={t("editor.captions.y")} value={Math.round(current.y * 100)} min={0} max={100} suffix="%" onChange={(y) => setStyle({ y: y / 100 })} />
                    <CaptionNumber label={t("editor.inspector.opacity")} value={Math.round((current.opacity ?? 1) * 100)} min={0} max={100} suffix="%" onChange={(opacity) => setStyle({ opacity: opacity / 100 })} />
                    <div className="flex items-center justify-between gap-2 text-xs"><span>{t("editor.captions.bold")}</span><Switch size="small" checked={current.bold} onChange={(bold) => setStyle({ bold })} /></div>
                    <div className="flex items-center justify-between gap-2 text-xs"><span>{t("editor.captions.outline")}</span><Switch size="small" checked={current.outline} onChange={(outline) => setStyle({ outline })} /></div>
                    <div className="flex items-center justify-between gap-2 text-xs"><span>{t("editor.captions.shadow")}</span><Switch size="small" checked={current.shadow} onChange={(shadow) => setStyle({ shadow })} /></div>
                    <div className="grid grid-cols-2 gap-2">
                        <label className="text-[11px] text-stone-500">{t("editor.captions.color")}<input className="mt-1 h-8 w-full" type="color" value={current.color} onChange={(event) => setStyle({ color: event.target.value })} /></label>
                        <label className="text-[11px] text-stone-500">{t("editor.captions.outlineColor")}<input className="mt-1 h-8 w-full" type="color" value={current.outlineColor} onChange={(event) => setStyle({ outlineColor: event.target.value })} /></label>
                    </div>
                    {caption && <button type="button" className="editor-inspector-detach" onClick={() => onStyleChange(current)}>{t("editor.captions.apply", { id: track.id })}</button>}
                    <button type="button" className="editor-inspector-detach" onClick={() => caption ? onChange({ style: undefined }) : onStyleChange(DEFAULT_CAPTION_STYLE)}>{t("editor.captions.reset")}</button>
                </div>
            </section>
        </div>
    );
}

function CaptionNumber({ label, value, min, max, suffix, onChange }: { label: string; value: number; min: number; max: number; suffix?: string; onChange: (value: number) => void }) {
    const commit = (next: number) => onChange(Math.max(min, Math.min(max, Number(next))));
    return (
        <div className="editor-inspector-number-field">
            <div className="flex items-center justify-between gap-2 text-xs">
                <span>{label}</span>
                <InputNumber className="editor-inspector-number" size="small" value={value} min={min} max={max} suffix={suffix} onChange={(next) => next !== null && commit(Number(next))} />
            </div>
            <Slider className="editor-inspector-slider" min={min} max={max} value={value} tooltip={{ formatter: (next) => `${Number(next)}${suffix || ""}` }} onChange={commit} />
        </div>
    );
}

