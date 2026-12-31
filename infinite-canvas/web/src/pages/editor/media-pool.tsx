import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Empty, Spin } from "antd";
import { ChevronDown, ChevronRight, Copy, Film, Folder, FolderOpen, Music, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatBytes } from "./utils";
import type { MediaGroup, ReviewItem } from "./types";

function Thumbnail({ item }: { item: ReviewItem }) {
    const frame = useRef<HTMLCanvasElement>(null);
    const [visible, setVisible] = useState(false);
    const [hover, setHover] = useState(false);
    const [duration, setDuration] = useState("");
    const [failed, setFailed] = useState(false);
    const video = item.importKind === "video" && item.url;

    useEffect(() => {
        if (!video || !frame.current) return;
        const observer = new IntersectionObserver(([entry]) => {
            setVisible(entry.isIntersecting);
            if (!entry.isIntersecting) setHover(false);
        });
        observer.observe(frame.current);
        return () => observer.disconnect();
    }, [video]);

    const preview = useRef<HTMLVideoElement>(null);
    const capture = (el: HTMLVideoElement) => {
        const canvas = frame.current;
        if (!canvas || duration || !el.videoWidth) return;
        canvas.width = canvas.clientWidth || el.videoWidth;
        canvas.height = Math.round((canvas.width * el.videoHeight) / el.videoWidth);
        canvas.getContext("2d")?.drawImage(el, 0, 0, canvas.width, canvas.height);
        const seconds = Math.floor(el.duration);
        setDuration(Number.isFinite(seconds) ? [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, "0")).join(":") : "–");
    };

    useLayoutEffect(() => {
        const el = preview.current;
        if (!el?.requestVideoFrameCallback || duration) return;
        const id = el.requestVideoFrameCallback(() => capture(el));
        return () => el.cancelVideoFrameCallback(id);
    }, [visible, duration]);

    return (
        <span className="relative mb-1 grid aspect-video w-full place-items-center overflow-hidden rounded bg-black/80 text-white/60" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
            {item.importKind === "image" && item.url ? (
                <img draggable={false} loading="lazy" src={item.url} alt="" className="absolute size-full object-contain" />
            ) : item.importKind === "audio" ? (
                <Music className="size-5" />
            ) : (
                <>
                    {!duration && <Film className="absolute size-5" />}
                    <canvas ref={frame} className="absolute size-full object-contain" />
                    {video && visible && !failed && (!duration || hover) && (
                        <video
                            ref={preview}
                            src={video}
                            muted
                            playsInline
                            preload="auto"
                            autoPlay={hover}
                            loop
                            className={cn("absolute size-full object-contain", !hover && "opacity-0")}
                            onError={() => setFailed(true)}
                            onLoadedData={(event) => {
                                const el = event.currentTarget;
                                if (hover) void el.play().catch(() => {});
                                if (!("requestVideoFrameCallback" in el)) capture(el);
                            }}
                            onMouseMove={(event) => {
                                const el = event.currentTarget;
                                if (!Number.isFinite(el.duration) || el.seeking) return;
                                el.currentTime = (el.duration * event.nativeEvent.offsetX) / el.clientWidth;
                            }}
                        />
                    )}
                    {duration && <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10px] text-white tabular-nums">{duration}</span>}
                </>
            )}
        </span>
    );
}

type Props = {
    initialFolder?: string;
    groups: MediaGroup[];
    items: ReviewItem[];
    currentId: string;
    latestSet: Set<string>;
    uploadingId: string;
    onImport: () => void;
    onSelect: (id: string) => void;
    onPreview: () => void;
    copyGroup: (group: MediaGroup) => void;
    deleteGroup: (group: MediaGroup) => void;
    deleteItem: (item: ReviewItem) => void;
    renameItem: (item: ReviewItem, title: string) => void;
    uploadFor: (item: ReviewItem, file: File) => void;
};

export function MediaPool({ initialFolder = "", groups, items, currentId, latestSet, uploadingId, onImport, onSelect, onPreview, copyGroup, deleteGroup, deleteItem, renameItem, uploadFor }: Props) {
    const { t } = useTranslation();
    const [folder, setFolder] = useState(initialFolder);
    const [shot, setShot] = useState("");
    const [tree, setTree] = useState(true);
    const [size, setSize] = useState(144);
    const [editingId, setEditingId] = useState("");
    const [draft, setDraft] = useState("");
    const grid = useRef<HTMLDivElement>(null);
    const folders = useMemo(() => {
        const bins = new Map<string, { group?: MediaGroup; files: ReviewItem[]; shots: Map<string, ReviewItem[]> }>();
        for (const group of groups) bins.set(group.id, { group, files: [], shots: new Map() });
        for (const item of items) {
            const id = item.groupId && bins.has(item.groupId) ? item.groupId : "ungrouped";
            if (!bins.has(id)) bins.set(id, { files: [], shots: new Map() });
            const bin = bins.get(id)!;
            bin.files.push(item);
            if (!item.shot || bin.group?.source === "local") continue;
            const name = [item.eps, item.shot].filter(Boolean).join(" · ");
            if (!bin.shots.has(name)) bin.shots.set(name, []);
            bin.shots.get(name)!.push(item);
        }
        return bins;
    }, [groups, items]);
    const active = folders.get(folder);
    const files = active?.shots.get(shot) ?? active?.files ?? items;
    const open = (id: string, name = "") => {
        setFolder(id);
        setShot(name);
        grid.current?.scrollTo(0, 0);
    };

    const startRename = (item: ReviewItem) => {
        setEditingId(item.id);
        setDraft(item.title);
    };
    const commitRename = (item: ReviewItem) => {
        renameItem(item, draft);
        setEditingId("");
    };

    const renderMediaItem = (item: ReviewItem) => (
        <div
            key={item.id}
            draggable={editingId !== item.id && item.kind === "file" && Boolean(item.url)}
            title={item.title}
            className={cn("group relative flex min-w-0 items-end gap-1 rounded p-1 text-xs ring-inset", currentId === item.id ? "bg-amber-500/10 ring-1 ring-amber-500" : "hover:bg-black/5 dark:hover:bg-white/5")}
            onDragStart={(event) => {
                if (item.kind !== "file" || !item.url) {
                    event.preventDefault();
                    return;
                }
                event.dataTransfer.effectAllowed = "copy";
                event.dataTransfer.setData("application/x-infinite-canvas-media", item.id);
                event.dataTransfer.setData("text/plain", item.id);
                onSelect(item.id);
            }}
        >
            {editingId === item.id ? (
                <div className="min-w-0 flex-1 text-left">
                    <Thumbnail key={item.url} item={item} />
                    <input
                        autoFocus
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onBlur={() => commitRename(item)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") {
                                event.preventDefault();
                                event.currentTarget.blur();
                            } else if (event.key === "Escape") {
                                event.stopPropagation();
                                setEditingId("");
                            }
                        }}
                        className="w-full rounded border border-amber-500/60 bg-transparent px-1 py-0.5 text-xs outline-none"
                    />
                    <div className="truncate text-[10px] text-stone-400">
                        {item.importKind === "video" ? t("editor.video") : item.importKind === "audio" ? t("editor.audio") : t("editor.image")} · {formatBytes(item.size)}
                    </div>
                </div>
            ) : (
                <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => onSelect(item.id)}
                    onDoubleClick={() => {
                        if (item.url) onPreview();
                    }}
                >
                    <Thumbnail key={item.url} item={item} />
                    <div className="truncate text-stone-700 dark:text-stone-200">
                        {item.kind === "placeholder" ? `${t("editor.rough.notUploaded")} · ${item.shot}` : item.title}
                        {latestSet.has(item.id) ? <span className="ml-1 rounded bg-amber-500/15 px-1 text-[9px] text-amber-500">{t("editor.latest")}</span> : null}
                    </div>
                    <div className="truncate text-[10px] text-stone-400">
                        {item.kind === "placeholder" ? t("editor.emptyShot") : `${item.importKind === "video" ? t("editor.video") : item.importKind === "audio" ? t("editor.audio") : t("editor.image")} · ${formatBytes(item.size)}`}
                    </div>
                </button>
            )}
            {item.kind === "placeholder" ? (
                <label className="shrink-0 cursor-pointer rounded px-1 py-0.5 text-stone-400 hover:bg-black/5 dark:hover:bg-white/10" title={t("editor.uploadTitle")}>
                    {uploadingId === item.id ? <Spin size="small" /> : <Upload className="size-3.5" />}
                    <input
                        type="file"
                        accept="video/*,audio/*,image/*"
                        className="hidden"
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            if (file) void uploadFor(item, file);
                            event.target.value = "";
                        }}
                    />
                </label>
            ) : null}
            {item.kind !== "placeholder" ? (
                <button type="button" className="absolute right-8 top-1 rounded bg-black/70 p-1 text-white opacity-0 hover:text-amber-300 focus:opacity-100 group-hover:opacity-100" title={t("editor.media.rename")} onClick={() => startRename(item)}>
                    <Pencil className="size-3.5" />
                </button>
            ) : null}
            <button type="button" className="absolute right-1 top-1 rounded bg-black/70 p-1 text-white opacity-0 hover:text-red-400 focus:opacity-100 group-hover:opacity-100" title={t("editor.media.delete")} onClick={() => void deleteItem(item)}>
                <Trash2 className="size-3.5" />
            </button>
        </div>
    );

    return (
        <div className="flex h-full min-h-0 flex-col text-xs">
            <div className="flex h-8 shrink-0 items-center gap-2 border-b border-stone-500/20 px-2">
                <button type="button" title={t("editor.pool.folders")} aria-pressed={tree} onClick={() => setTree(!tree)}>
                    <FolderOpen className="size-4" />
                </button>
                <button type="button" className="min-w-0 truncate" title={t("editor.pool.all")} onClick={() => open("")}>
                    {active ? [active.group?.name || t("editor.media.fallback"), shot].filter(Boolean).join(" / ") : t("editor.pool.all")} · {files.length}
                </button>
                <button type="button" className="ml-auto flex shrink-0 items-center gap-1" onClick={onImport}>
                    <Plus className="size-3" />
                    {t("editor.media.importAction")}
                </button>
                <input type="range" min="100" max="260" value={size} aria-label={t("editor.pool.size")} className="w-1/5 max-w-24 accent-amber-500" onChange={(event) => setSize(Number(event.target.value))} />
            </div>
            <div className="flex min-h-0 flex-1">
                {tree && folders.size > 0 && (
                    <div className="w-1/3 max-w-56 shrink-0 overflow-auto border-r border-stone-500/20 p-1">
                        <button type="button" className={cn("flex w-full items-center gap-1 rounded p-1", !active && "bg-amber-500/15")} onClick={() => open("")}>
                            <FolderOpen className="size-3.5" />
                            {t("editor.pool.all")}
                        </button>
                        {[...folders].map(([id, bin]) => (
                            <div key={id}>
                                <div className={cn("group flex items-center gap-1 rounded p-1 hover:bg-stone-500/10", active === bin && !shot && "bg-amber-500/15")}>
                                    <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left" aria-expanded={active === bin} title={bin.group?.name} onClick={() => open(active === bin && !shot ? "" : id)}>
                                        {active === bin ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
                                        <Folder className="size-3.5 shrink-0 text-amber-500" />
                                        <span className="truncate">{bin.group?.name || t("editor.media.fallback")}</span>
                                    </button>
                                    <span className="text-[10px] opacity-60 group-hover:hidden">
                                        {bin.group?.track} {bin.files.length}
                                    </span>
                                    {bin.group && (
                                        <div className="hidden gap-1 group-hover:flex">
                                            <button type="button" title={t("editor.media.copy")} onClick={() => copyGroup(bin.group!)}>
                                                <Copy className="size-3.5" />
                                            </button>
                                            <button type="button" title={t("editor.media.delete")} onClick={() => deleteGroup(bin.group!)}>
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </div>
                                    )}
                                </div>
                                {active === bin &&
                                    [...bin.shots.keys()].map((name) => (
                                        <button type="button" key={name} title={name} className={cn("block w-full truncate rounded py-1 pl-6 text-left hover:bg-stone-500/10", shot === name && "bg-amber-500/15")} onClick={() => open(id, name)}>
                                            {name}
                                        </button>
                                    ))}
                            </div>
                        ))}
                    </div>
                )}
                <div ref={grid} className="min-w-0 flex-1 overflow-auto p-2">
                    {files.length ? (
                        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill,minmax(min(100%,${size}px),1fr))` }}>
                            {files.map(renderMediaItem)}
                        </div>
                    ) : (
                        <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("editor.importEmpty")} />
                    )}
                </div>
            </div>
        </div>
    );
}
