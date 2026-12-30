import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Checkbox, Input, Modal, Progress, Segmented, Select, Spin } from "antd";
import { ChevronDown, ChevronRight, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cgtwFileUrl, fetchCgtwFiles, type CgtwFileEntry, type CgtwTask } from "@/services/api/cgtw";
import { uploadMediaFile } from "@/services/file-storage";

import type { ReviewItem } from "./types";
import { fetchEpisodeTasks, formatBytes, groupByShot, mapLimit, withCgtwFilePaths } from "./utils";

type ShotEntry = { shot: string; tasks: CgtwTask[] };
type ShotFile = { task: CgtwTask; file: CgtwFileEntry };

const fileKey = (taskId: string, file: CgtwFileEntry) => `${taskId}|${file.name}|${file.mtime}`;

function latestFile(files: ShotFile[]) {
    return files.reduce((latest, entry) => ((entry.file.version ?? 0) > (latest.file.version ?? 0) ? entry : latest));
}

export function ManualImportDialog({
    open,
    db,
    episodes,
    defaultEps,
    onClose,
    onImport,
}: {
    open: boolean;
    db: string;
    episodes: string[];
    defaultEps: string;
    onClose: () => void;
    onImport: (input: { source: "manual" | "local"; eps: string; items: ReviewItem[] }) => void;
}) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const [source, setSource] = useState<"cgtw" | "local">("local");
    const [eps, setEps] = useState(defaultEps);
    const [shots, setShots] = useState<ShotEntry[]>([]);
    const [loadingShots, setLoadingShots] = useState(false);
    const [query, setQuery] = useState("");
    const [expandedShots, setExpandedShots] = useState<Set<string>>(() => new Set());
    const [shotFiles, setShotFiles] = useState<Record<string, { loading: boolean; files: ShotFile[] }>>({});
    const [selected, setSelected] = useState<Set<string>>(() => new Set());
    const [localFiles, setLocalFiles] = useState<File[]>([]);
    const [progress, setProgress] = useState<{ index: number; percent: number } | null>(null);
    const [failure, setFailure] = useState("");
    const upload = useRef<AbortController | null>(null);
    const busy = progress !== null;
    const canUseCgtw = Boolean(db && episodes.length);
    useEffect(() => () => upload.current?.abort(), []);

    useEffect(() => {
        if (!open) return;
        setSource(canUseCgtw ? "cgtw" : "local");
        setEps(defaultEps);
        setQuery("");
        setExpandedShots(new Set());
        setShotFiles({});
        setSelected(new Set());
        setLocalFiles([]);
        setFailure("");
    }, [open]);

    useEffect(() => {
        if (!open || source !== "cgtw" || !canUseCgtw || !eps) {
            setShots([]);
            setLoadingShots(false);
            setSelected(new Set());
            return;
        }
        let cancelled = false;
        setLoadingShots(true);
        setShotFiles({});
        setSelected(new Set());
        void (async () => {
            try {
                const tasks = await fetchEpisodeTasks(db, eps);
                if (!cancelled) setShots(groupByShot(tasks));
            } catch (error) {
                if (!cancelled) message.error(error instanceof Error ? error.message : t("editor.messages.loadEpisodeFailed"));
            } finally {
                if (!cancelled) setLoadingShots(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [open, db, eps, source, canUseCgtw]);

    const filteredShots = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        return keyword ? shots.filter((entry) => entry.shot.toLowerCase().includes(keyword)) : shots;
    }, [shots, query]);

    const loadVersions = async (entry: ShotEntry) => {
        if (shotFiles[entry.shot]?.loading || shotFiles[entry.shot]?.files) return;
        setShotFiles((previous) => ({ ...previous, [entry.shot]: { loading: true, files: [] } }));
        const results = await mapLimit(entry.tasks, 4, async (task) => {
            try {
                const list = await fetchCgtwFiles(db, task.id, "review");
                return withCgtwFilePaths(list)
                    .filter((file) => !file.isDir && file.importKind)
                    .map((file) => ({ task, file }));
            } catch {
                return [];
            }
        });
        const files = results.flat();
        setShotFiles((previous) => ({ ...previous, [entry.shot]: { loading: false, files } }));
        if (files.length) setSelected((previous) => new Set([...previous, fileKey(latestFile(files).task.id, latestFile(files).file)]));
    };

    const toggleVersions = (entry: ShotEntry, expand: boolean) => {
        setExpandedShots((previous) => {
            const next = new Set(previous);
            if (expand) next.add(entry.shot);
            else if (next.has(entry.shot)) next.delete(entry.shot);
            else next.add(entry.shot);
            return next;
        });
        if (expand || !expandedShots.has(entry.shot)) void loadVersions(entry);
    };

    const selectedForShot = (shot: string) => (shotFiles[shot]?.files ?? []).filter((entry) => selected.has(fileKey(entry.task.id, entry.file)));

    const toggleShot = (entry: ShotEntry) => {
        const chosen = selectedForShot(entry.shot);
        if (chosen.length) {
            setSelected((previous) => {
                const next = new Set(previous);
                for (const item of chosen) next.delete(fileKey(item.task.id, item.file));
                return next;
            });
            return;
        }
        const files = shotFiles[entry.shot]?.files;
        if (!files?.length) {
            setExpandedShots((previous) => new Set([...previous, entry.shot]));
            void loadVersions(entry);
            return;
        }
        setSelected((previous) => new Set([...previous, fileKey(latestFile(files).task.id, latestFile(files).file)]));
    };

    const toggleFile = (entry: ShotFile, checked: boolean) => {
        setSelected((previous) => {
            const next = new Set(previous);
            const key = fileKey(entry.task.id, entry.file);
            if (checked) next.add(key);
            else next.delete(key);
            return next;
        });
    };

    const importCgtw = () => {
        const items: ReviewItem[] = [];
        for (const entry of shots) {
            for (const chosen of selectedForShot(entry.shot)) {
                const { task, file } = chosen;
                items.push({
                    id: `${db}|${task.id}|${file.name}|${file.mtime}`,
                    kind: "file",
                    db,
                    eps,
                    shot: entry.shot,
                    taskId: task.id,
                    taskIds: [task.id],
                    pipeline: task.pipeline,
                    name: file.name,
                    version: file.version,
                    importKind: file.importKind,
                    title: `${entry.shot} · v${file.version ?? "?"} · ${file.name}`,
                    url: cgtwFileUrl(db, task.id, "review", file.name),
                    size: file.size,
                    mtime: file.mtime,
                    sourcePath: file.path,
                });
            }
        }
        if (!items.length) return;
        onImport({ source: "manual", eps, items });
        onClose();
    };

    const importLocal = async () => {
        if (upload.current || !localFiles.length) return;
        const controller = new AbortController();
        upload.current = controller;
        setFailure("");
        const items: ReviewItem[] = [];
        try {
            for (const [index, file] of localFiles.entries()) {
                setProgress({ index, percent: -1 });
                const isVideo = file.type.startsWith("video/");
                const isAudio = file.type.startsWith("audio/");
                const kind = isVideo ? "video" : isAudio ? "audio" : "image";
                const uploaded = await uploadMediaFile(file, kind, {
                    tracking: { signal: controller.signal, onProgress: (percent) => setProgress({ index, percent }) },
                });
                const shot = file.name.replace(/\.[^.]+$/, "");
                items.push({
                    id: `local|${uploaded.storageKey}`,
                    kind: "file",
                    db: "",
                    eps: "",
                    shot,
                    taskId: "",
                    pipeline: "",
                    name: file.name,
                    version: null,
                    importKind: kind,
                    title: `${shot} · ${file.name}`,
                    url: uploaded.url,
                    storageKey: uploaded.storageKey,
                    size: uploaded.bytes,
                    mtime: new Date().toISOString(),
                });
            }
        } catch (error) {
            const reason = controller.signal.aborted ? t("editor.manual.cancelled") : error instanceof Error ? error.message : String(error);
            setFailure(t("editor.manual.uploadFailed", { message: `${localFiles[items.length].name} · ${reason}` }));
            setLocalFiles(localFiles.slice(items.length));
        } finally {
            upload.current = null;
            setProgress(null);
        }
        if (items.length) onImport({ source: "local", eps: "", items });
        if (items.length === localFiles.length) onClose();
    };

    const renderShot = (entry: ShotEntry) => {
        const state = shotFiles[entry.shot];
        const expanded = expandedShots.has(entry.shot);
        const chosen = selectedForShot(entry.shot);
        return (
            <div key={entry.shot} className="border-b border-stone-100 last:border-0 dark:border-stone-800/60">
                <div className="flex items-center gap-2 px-2 py-1.5 text-xs">
                    <Checkbox checked={chosen.length > 0} onChange={() => toggleShot(entry)} />
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left" onClick={() => toggleVersions(entry, false)}>
                        {expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
                        <span className="shrink-0 font-medium">{entry.shot}</span>
                        <span className="min-w-0 truncate text-[10px] text-stone-400">
                            {entry.tasks
                                .map((task) => task.pipeline)
                                .filter(Boolean)
                                .join(" / ")}
                        </span>
                    </button>
                    <span className="shrink-0 text-[10px] text-stone-400">
                        {chosen.length}/{state?.files.length ?? 0}
                    </span>
                </div>
                {expanded ? (
                    <div className="space-y-0.5 pb-1 pl-8 pr-2">
                        {state?.loading ? (
                            <div className="flex justify-center py-2">
                                <Spin size="small" />
                            </div>
                        ) : state?.files.length ? (
                            [...state.files]
                                .sort((a, b) => (b.file.version ?? 0) - (a.file.version ?? 0))
                                .map((entryFile) => {
                                    const key = fileKey(entryFile.task.id, entryFile.file);
                                    return (
                                        <label key={key} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-[11px] hover:bg-black/5 dark:hover:bg-white/10">
                                            <Checkbox checked={selected.has(key)} onChange={(event) => toggleFile(entryFile, event.target.checked)} />
                                            <span className="min-w-0 flex-1 truncate" title={entryFile.file.name}>
                                                {entryFile.file.name}
                                            </span>
                                            <span className="shrink-0 text-stone-400">
                                                v{entryFile.file.version ?? "?"} · {formatBytes(entryFile.file.size)}
                                            </span>
                                        </label>
                                    );
                                })
                        ) : (
                            <div className="py-1 text-[11px] text-stone-400">{t("editor.manual.noVersions")}</div>
                        )}
                    </div>
                ) : null}
            </div>
        );
    };

    return (
        <Modal
            open={open}
            title={t("editor.manual.title")}
            width={760}
            onCancel={() => !busy && onClose()}
            destroyOnHidden
            footer={
                <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-stone-500">{source === "cgtw" ? t("editor.manual.selected", { n: selected.size }) : t("editor.manual.fileCount", { n: localFiles.length })}</span>
                    <div className="flex gap-2">
                        <Button onClick={() => (busy ? upload.current?.abort() : onClose())}>{busy ? t("editor.manual.stopUpload") : t("editor.submit.cancel")}</Button>
                        <Button type="primary" loading={busy} disabled={source === "cgtw" ? !db || !eps || !selected.size : !localFiles.length} onClick={() => (source === "cgtw" ? importCgtw() : void importLocal())}>
                            {t("editor.manual.import")}
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="space-y-3">
                <Segmented
                    value={source}
                    disabled={busy}
                    options={[
                        { value: "cgtw", label: t("editor.manual.sourceCgtw"), disabled: !canUseCgtw },
                        { value: "local", label: t("editor.manual.sourceLocal") },
                    ]}
                    onChange={(value) => setSource(value as "cgtw" | "local")}
                />
                {source === "cgtw" ? (
                    <>
                        <div className="flex items-center gap-2">
                            <span className="shrink-0 text-xs text-stone-500">{t("editor.manual.episode")}</span>
                            <Select
                                className="min-w-44"
                                value={eps || undefined}
                                placeholder={t("editor.manual.episodePlaceholder")}
                                showSearch
                                optionFilterProp="label"
                                options={episodes.map((value) => ({ value, label: value }))}
                                onChange={(value) => setEps(value)}
                            />
                        </div>
                        <Input allowClear value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("editor.manual.searchShots")} />
                        <div className="h-[360px] overflow-auto rounded border border-stone-200 dark:border-stone-800">
                            {loadingShots ? (
                                <div className="flex justify-center p-8">
                                    <Spin />
                                </div>
                            ) : !eps ? (
                                <div className="p-8 text-center text-xs text-stone-400">{t("editor.manual.chooseEpisode")}</div>
                            ) : filteredShots.length ? (
                                filteredShots.map(renderShot)
                            ) : (
                                <div className="p-8 text-center text-xs text-stone-400">{t("editor.manual.noShots")}</div>
                            )}
                        </div>
                    </>
                ) : (
                    <div className="space-y-2">
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-stone-200 px-3 py-1.5 text-xs hover:bg-black/5 dark:border-stone-700 dark:hover:bg-white/10">
                            <Upload className="size-3.5" />
                            {t("editor.manual.chooseFiles")}
                            <input
                                type="file"
                                disabled={busy}
                                multiple
                                accept="video/*,audio/*,image/*"
                                className="hidden"
                                onChange={(event) => {
                                    const files = Array.from(event.target.files ?? []);
                                    setLocalFiles((previous) => [...previous, ...files]);
                                    event.target.value = "";
                                }}
                            />
                        </label>
                        <div className="h-[360px] overflow-auto rounded border border-stone-200 dark:border-stone-800">
                            {localFiles.length ? (
                                localFiles.map((file, index) => (
                                    <div key={`${file.name}|${index}`} className="flex items-center gap-2 border-b border-stone-100 px-2 py-1.5 text-[11px] last:border-0 dark:border-stone-800/60">
                                        <span className="min-w-0 flex-1 truncate">{file.name}</span>
                                        <span className="shrink-0 text-stone-400">{formatBytes(file.size)}</span>
                                        <button
                                            type="button"
                                            disabled={busy}
                                            className="shrink-0 rounded px-1 text-stone-400 hover:bg-black/5 dark:hover:bg-white/10"
                                            onClick={() => {
                                                setFailure("");
                                                setLocalFiles((previous) => previous.filter((_, itemIndex) => itemIndex !== index));
                                            }}
                                        >
                                            ×
                                        </button>
                                    </div>
                                ))
                            ) : (
                                <div className="p-8 text-center text-xs text-stone-400">{t("editor.manual.noFiles")}</div>
                            )}
                        </div>
                        <div className="text-[11px] text-stone-400">{t("editor.manual.localHint")}</div>
                        {failure && (
                            <div role="alert" className="break-all text-xs text-red-500">
                                {failure}
                            </div>
                        )}
                    </div>
                )}
                {progress && (
                    <div role="status" className="text-xs">
                        <div className="truncate">
                            {progress.index + 1}/{localFiles.length} · {progress.percent < 0 ? t("editor.manual.reading") : progress.percent === 100 ? t("editor.manual.saving") : t("editor.manual.uploading")} · {localFiles[progress.index]?.name}
                        </div>
                        <Progress percent={Math.max(0, progress.percent)} size="small" status="active" />
                    </div>
                )}
            </div>
        </Modal>
    );
}
