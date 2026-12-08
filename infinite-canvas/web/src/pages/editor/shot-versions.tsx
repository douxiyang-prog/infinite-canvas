import { useEffect, useMemo, useState } from "react";
import { Modal, Spin } from "antd";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { fetchCgtwFiles, type CgtwFileEntry } from "@/services/api/cgtw";

import { CLIP_COLORS } from "./clip-colors";

import type { ReviewItem } from "./types";
import { formatBytes, mapLimit, withCgtwFilePaths } from "./utils";

export type ShotVersion = { taskId: string; file: CgtwFileEntry };

const taskIdsOf = (item: ReviewItem | null) => (item ? (item.taskIds?.length ? item.taskIds : item.taskId ? [item.taskId] : []) : []);

export function useShotVersions(item: ReviewItem | null, enabled = true) {
    const taskIdsKey = taskIdsOf(item).join("|");
    const [state, setState] = useState<{ loading: boolean; versions: ShotVersion[] }>({ loading: false, versions: [] });
    useEffect(() => {
        const taskIds = taskIdsKey ? taskIdsKey.split("|") : [];
        if (!enabled || !item || !taskIds.length) {
            setState({ loading: false, versions: [] });
            return;
        }
        let cancelled = false;
        setState({ loading: true, versions: [] });
        void (async () => {
            const results = await mapLimit(taskIds, 4, async (taskId) => {
                try {
                    const list = await fetchCgtwFiles(item.db, taskId, "review");
                    return withCgtwFilePaths(list).filter((file) => !file.isDir && file.importKind).map((file) => ({ taskId, file }));
                } catch {
                    return [];
                }
            });
            if (!cancelled) setState({ loading: false, versions: results.flat() });
        })();
        return () => {
            cancelled = true;
        };
    }, [enabled, item?.db, taskIdsKey]);
    return state;
}

export function ShotVersions({ item, onPick, actionLabel, compact }: { item: ReviewItem | null; onPick: (version: ShotVersion) => void; actionLabel?: string; compact?: boolean }) {
    const { t } = useTranslation();
    const { loading, versions } = useShotVersions(item);
    const sorted = useMemo(() => [...versions].sort((a, b) => (b.file.version ?? 0) - (a.file.version ?? 0)), [versions]);
    return (
        <div className={compact ? "" : "border-b border-stone-200 dark:border-stone-800"}>
            {compact ? null : (
                <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-xs font-medium">
                    {t("editor.versions.title")}
                    <span className="ml-auto text-[10px] font-normal text-stone-400">{sorted.length}</span>
                </div>
            )}
            <div className={compact ? "max-h-72 overflow-auto" : "max-h-44 overflow-auto p-1"}>
                {loading ? (
                    <div className="flex justify-center py-3"><Spin size="small" /></div>
                ) : !item || !taskIdsOf(item).length ? (
                    <div className="px-3 py-2 text-[11px] text-stone-400">{t("editor.versions.noSource")}</div>
                ) : !sorted.length ? (
                    <div className="px-3 py-2 text-[11px] text-stone-400">{t("editor.versions.empty")}</div>
                ) : (
                    sorted.map((version) => (
                        <div key={`${version.taskId}|${version.file.name}|${version.file.mtime}`} className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] hover:bg-black/5 dark:hover:bg-white/10">
                            <span className="shrink-0 font-mono text-[10px] text-stone-400">v{version.file.version ?? "?"}</span>
                            <span className="min-w-0 flex-1 truncate" title={version.file.name}>{version.file.name}</span>
                            <span className="shrink-0 text-[10px] text-stone-400">{formatBytes(version.file.size)}</span>
                            <button type="button" className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-amber-600 hover:bg-amber-500/10 dark:text-amber-400" onClick={() => onPick(version)}>
                                {actionLabel ?? t("editor.versions.import")}
                            </button>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}

export function VersionPickerDialog({ open, item, onClose, onPick }: { open: boolean; item: ReviewItem | null; onClose: () => void; onPick: (version: ShotVersion, color?: string) => void }) {
    const { t } = useTranslation();
    const [color, setColor] = useState("");
    useEffect(() => {
        if (open) setColor("");
    }, [open, item?.id]);
    return (
        <Modal open={open} title={t("editor.versions.replaceTitle")} footer={null} width={520} onCancel={onClose} destroyOnHidden>
            {item ? <div className="mb-2 text-xs text-stone-500">{item.eps} · {item.shot} · {item.version ? `v${item.version}` : t("editor.versions.current")}</div> : null}
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] text-stone-500">{t("editor.versions.clipColor")}</span>
                <button type="button" className={cn("grid size-5 place-items-center rounded-full border border-stone-300 text-[9px] text-stone-500 dark:border-stone-600", color === "" && "ring-2 ring-amber-500")} title={t("editor.colors.default")} onClick={() => setColor("")}>
                    —
                </button>
                {CLIP_COLORS.map((entry) => (
                    <button key={entry.id} type="button" className={cn("size-5 rounded-full border border-transparent", entry.swatch, color === entry.id && "ring-2 ring-amber-500")} title={t(entry.labelKey)} onClick={() => setColor(entry.id)} />
                ))}
            </div>
            <ShotVersions item={item} compact actionLabel={t("editor.versions.replace")} onPick={(version) => { onPick(version, color || undefined); onClose(); }} />
        </Modal>
    );
}
