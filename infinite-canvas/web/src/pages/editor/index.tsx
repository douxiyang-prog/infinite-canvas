import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { App, Button, Empty, Input, Progress, Select, Spin } from "antd";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, FolderOpen, MonitorPlay, RefreshCw, Upload } from "lucide-react";
import { nanoid } from "nanoid";

import { CgtwConnect, CGTW_SESSION_KEY } from "@/components/cgtw/cgtw-connect";
import { CgtwStatusTag } from "@/components/cgtw/cgtw-status-tag";
import { cn } from "@/lib/utils";
import { fetchCgtwFacets, fetchCgtwFiles, fetchCgtwProjects, fetchCgtwSession, fetchCgtwTasks, cgtwFileUrl, type CgtwFileEntry, type CgtwTask } from "@/services/api/cgtw";
import { uploadMediaFile } from "@/services/file-storage";
import { useAgentStore } from "@/stores/use-agent-store";
import { useCgtwStore } from "@/stores/use-cgtw-store";

import { RoughCut, type RoughCutHandle } from "./rough-cut";
import { formatBytes, formatTimecode, groupByShot, mapLimit, mergeReviewItems } from "./utils";
import type { ReviewItem, ReviewNote, TimelineSpec } from "./types";

type EpisodeState = { tasks?: CgtwTask[]; loading: boolean; expanded: boolean };

async function fetchAllTasks(db: string, eps: string) {
    const tasks: CgtwTask[] = [];
    let offset = 0;
    for (let page = 0; page < 200; page += 1) {
        const result = await fetchCgtwTasks(db, { mine: false, eps, pipeline: "", status: "", q: "" }, offset);
        tasks.push(...result.items);
        if (!result.items.length || tasks.length >= result.total) break;
        offset += result.items.length;
    }
    return tasks;
}

export default function EditorPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const agentUrl = useAgentStore((state) => state.url);
    const agentToken = useAgentStore((state) => state.token);
    const db = useCgtwStore((state) => state.db);
    const setDb = useCgtwStore((state) => state.setDb);
    const [episodeMap, setEpisodeMap] = useState<Record<string, EpisodeState>>({});
    const [shotCounts, setShotCounts] = useState<Record<string, Record<string, number>>>({});
    const [items, setItems] = useState<ReviewItem[]>([]);
    const [currentId, setCurrentId] = useState("");
    const [timelineSpec, setTimelineSpec] = useState<TimelineSpec | null>(null);
    const [importing, setImporting] = useState<{ eps: string; done: number; total: number } | null>(null);
    const [uploadingId, setUploadingId] = useState("");
    const [leftTab, setLeftTab] = useState<"media" | "cgtw">("cgtw");
    const [mode, setMode] = useState<"review" | "rough">("review");
    const [notes, setNotes] = useState<ReviewNote[]>([]);
    const [noteText, setNoteText] = useState("");
    const playerRef = useRef<RoughCutHandle>(null);

    const session = useQuery({ queryKey: [...CGTW_SESSION_KEY, agentUrl, agentToken], queryFn: fetchCgtwSession, retry: false, refetchOnWindowFocus: false });
    const projects = useQuery({ queryKey: ["editor", "projects", agentUrl, agentToken], queryFn: fetchCgtwProjects, enabled: !!session.data?.loggedIn });
    const facets = useQuery({ queryKey: ["editor", "facets", db], queryFn: () => fetchCgtwFacets(db), enabled: !!db && !!session.data?.loggedIn });

    useEffect(() => {
        if (db || !projects.data?.length) return;
        const active = projects.data.find((project) => project.status === "Active") ?? projects.data[0];
        setDb(active.db);
    }, [db, projects.data, setDb]);

    useEffect(() => {
        setItems([]);
        setCurrentId("");
        setTimelineSpec(null);
        setEpisodeMap({});
        setShotCounts({});
        setNotes([]);
    }, [db]);

    const episodes = useMemo(() => [...(facets.data?.eps ?? [])].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [facets.data]);
    const current = items.find((item) => item.id === currentId) ?? null;
    const currentNotes = useMemo(() => notes.filter((note) => note.itemId === currentId), [notes, currentId]);
    const latestSet = useMemo(() => {
        const latest = new Map<string, ReviewItem>();
        for (const item of items) {
            if (item.kind !== "file") continue;
            const current = latest.get(item.shot);
            if (!current || (item.version ?? 0) > (current.version ?? 0)) latest.set(item.shot, item);
        }
        return new Set([...latest.values()].map((item) => item.id));
    }, [items]);
    const playlistGroups = useMemo(() => {
        const groups = new Map<string, ReviewItem[]>();
        for (const item of items) {
            const key = `${item.eps}|${item.shot}`;
            groups.set(key, [...(groups.get(key) ?? []), item]);
        }
        return [...groups.entries()];
    }, [items]);

    const loadEpisode = async (eps: string, expanded: boolean) => {
        setEpisodeMap((previous) => ({ ...previous, [eps]: { ...(previous[eps] ?? { loading: false, expanded: false }), loading: true, expanded } }));
        try {
            const tasks = await fetchAllTasks(db, eps);
            setEpisodeMap((previous) => ({ ...previous, [eps]: { tasks, loading: false, expanded } }));
            return tasks;
        } catch (error) {
            setEpisodeMap((previous) => ({ ...previous, [eps]: { ...(previous[eps] ?? { tasks: [], loading: false, expanded }), loading: false, expanded } }));
            throw error;
        }
    };

    const toggleEpisode = (eps: string) => {
        const state = episodeMap[eps];
        if (state?.expanded) {
            setEpisodeMap((previous) => ({ ...previous, [eps]: { ...state, expanded: false } }));
            return;
        }
        if (state?.tasks) {
            setEpisodeMap((previous) => ({ ...previous, [eps]: { ...state, expanded: true } }));
            return;
        }
        void loadEpisode(eps, true).catch((error) => message.error(error instanceof Error ? error.message : t("editor.messages.loadEpisodeFailed")));
    };

    const importEpisode = async (eps: string) => {
        if (!db || importing) return;
        setImporting({ eps, done: 0, total: 1 });
        try {
            const tasks = episodeMap[eps]?.tasks ?? (await loadEpisode(eps, true));
            setEpisodeMap((previous) => ({ ...previous, [eps]: { tasks, loading: false, expanded: true } }));
            const groups = groupByShot(tasks);
            setImporting({ eps, done: 0, total: Math.max(tasks.length, 1) });
            let done = 0;
            const scanned = await mapLimit(tasks, 4, async (task) => {
                let files: CgtwFileEntry[] = [];
                try {
                    const list = await fetchCgtwFiles(db, task.id, "review");
                    files = list.entries.filter((entry) => !entry.isDir && entry.importKind);
                } catch {
                    files = [];
                }
                done += 1;
                setImporting((previous) => (previous ? { ...previous, done } : previous));
                return { task, files };
            });
            const filesByTask = new Map(scanned.map(({ task, files }) => [task.id, files]));
            const nextItems: ReviewItem[] = [];
            const counts: Record<string, number> = {};
            for (const group of groups) {
                const files: ReviewItem[] = [];
                for (const task of group.tasks) {
                    for (const file of filesByTask.get(task.id) ?? []) {
                        files.push({
                            id: `${db}|${task.id}|${file.name}|${file.mtime}`,
                            kind: "file",
                            db,
                            eps,
                            shot: group.shot,
                            taskId: task.id,
                            pipeline: task.pipeline,
                            name: file.name,
                            version: file.version,
                            importKind: file.importKind,
                            title: `${group.shot} · ${task.pipeline} · v${file.version ?? "?"}`,
                            url: cgtwFileUrl(db, task.id, "review", file.name),
                            size: file.size,
                            mtime: file.mtime,
                        });
                    }
                }
                const unique = [...new Map(files.map((item) => [item.id, item])).values()].sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
                counts[group.shot] = unique.length;
                if (unique.length) {
                    nextItems.push(...unique);
                } else {
                    const task = group.tasks[0];
                    nextItems.push({
                        id: `${db}|${eps}|${group.shot}|placeholder`,
                        kind: "placeholder",
                        db,
                        eps,
                        shot: group.shot,
                        taskId: task?.id ?? "",
                        pipeline: task?.pipeline ?? "",
                        name: "upload",
                        version: null,
                        importKind: null,
                        title: `${group.shot} · ${t("editor.upload")}`,
                    });
                }
            }
            if (!groups.length) {
                nextItems.push({
                    id: `${db}|${eps}|placeholder`,
                    kind: "placeholder",
                    db,
                    eps,
                    shot: eps,
                    taskId: "",
                    pipeline: "",
                    name: "upload",
                    version: null,
                    importKind: null,
                    title: `${eps} · ${t("editor.upload")}`,
                });
            }
            const timelineShots = groups
                .map((group) => {
                    const latest = nextItems.find((item) => item.shot === group.shot && item.kind === "file");
                    const placeholder = nextItems.find((item) => item.shot === group.shot && item.kind === "placeholder");
                    const chosen = latest ?? placeholder;
                    return chosen ? { shot: group.shot, itemId: chosen.id } : null;
                })
                .filter((entry): entry is { shot: string; itemId: string } => Boolean(entry));
            if (!groups.length) {
                const placeholder = nextItems.find((item) => item.kind === "placeholder");
                if (placeholder) timelineShots.push({ shot: eps, itemId: placeholder.id });
            }
            setItems(mergeReviewItems(items, nextItems));
            setShotCounts((previous) => ({ ...previous, [eps]: counts }));
            setTimelineSpec(timelineShots.length ? { token: nanoid(), eps, shots: timelineShots } : null);
            setLeftTab("media");
            setMode("rough");
            if (timelineShots.length) {
                setCurrentId(timelineShots[0].itemId);
            } else if (!currentId) {
                const first = nextItems.find((item) => item.kind === "file") ?? nextItems[0];
                if (first) {
                    setCurrentId(first.id);
                }
            }
            const fileCount = nextItems.filter((item) => item.kind === "file").length;
            const emptyCount = nextItems.length - fileCount;
            const emptyText = emptyCount ? t("editor.messages.importedEmpty", { n: emptyCount }) : "";
            message.success(t("editor.messages.imported", { files: fileCount, empty: emptyText }));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("editor.messages.importFailed"));
        } finally {
            setImporting(null);
        }
    };

    const uploadFor = async (item: ReviewItem, file: File) => {
        setUploadingId(item.id);
        try {
            const isVideo = file.type.startsWith("video/");
            const uploaded = await uploadMediaFile(file, isVideo ? "video" : "image");
            setItems((previous) =>
                previous.map((entry) =>
                    entry.id === item.id
                        ? {
                              ...entry,
                              kind: "file",
                              name: file.name,
                              importKind: isVideo ? "video" : "image",
                              url: uploaded.url,
                              storageKey: uploaded.storageKey,
                              size: uploaded.bytes,
                              title: `${entry.shot || entry.eps} · ${file.name}`,
                          }
                        : entry,
                ),
            );
            message.success(t("editor.messages.uploaded"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("editor.messages.uploadFailed"));
        } finally {
            setUploadingId("");
        }
    };

    const selectPlaceholder = (eps: string, shot: string) => {
        const placeholder = items.find((item) => item.eps === eps && item.shot === shot && item.kind === "placeholder");
        if (placeholder) {
            setCurrentId(placeholder.id);
            setLeftTab("media");
            return;
        }
        message.info(t("editor.messages.placeholderHint"));
    };

    useEffect(() => {
        if (leftTab !== "media" || !currentId) return;
        document.querySelector('[data-editor-active-version="true"]')?.scrollIntoView({ block: "nearest" });
    }, [currentId, leftTab]);

    const addNote = () => {
        if (!current || !noteText.trim()) return;
        const time = playerRef.current?.getTime() ?? 0;
        setNotes((previous) => [...previous, { id: nanoid(), itemId: current.id, time, text: noteText.trim(), createdAt: new Date().toISOString() }]);
        setNoteText("");
    };

    const header = (
        <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-stone-200 px-5 py-3 dark:border-stone-800">
            <div className="flex items-center gap-2">
                <MonitorPlay className="size-5" />
                <h1 className="text-lg font-semibold">{t("editor.title")}</h1>
            </div>
            <div className="flex overflow-hidden rounded-md border border-stone-200 text-xs dark:border-stone-800">
                <button type="button" className={cn("px-2.5 py-1", mode === "review" ? "bg-stone-100 font-medium text-stone-950 dark:bg-stone-800 dark:text-stone-100" : "text-stone-500 hover:bg-black/5 dark:hover:bg-white/10")} onClick={() => setMode("review")}>
                    {t("editor.modes.review")}
                </button>
                <button type="button" className={cn("px-2.5 py-1", mode === "rough" ? "bg-stone-100 font-medium text-stone-950 dark:bg-stone-800 dark:text-stone-100" : "text-stone-500 hover:bg-black/5 dark:hover:bg-white/10")} onClick={() => setMode("rough")}>
                    {t("editor.modes.rough")}
                </button>
            </div>
            <div className="min-w-0 flex-1 truncate text-xs text-stone-500">{current ? `${current.eps} · ${current.shot} · ${current.title}` : t("editor.noVersion")}</div>
            {session.data?.loggedIn ? (
                <div className="flex items-center gap-2">
                    <Button icon={<RefreshCw className="size-4" />} loading={projects.isFetching || facets.isFetching} onClick={() => { void projects.refetch(); void facets.refetch(); }}>
                        {t("editor.refresh")}
                    </Button>
                </div>
            ) : null}
        </header>
    );

    if (session.isLoading) {
        return (
            <main className="flex h-full flex-col overflow-hidden bg-background text-stone-950 dark:text-stone-100">
                {header}
                <div className="flex flex-1 items-center justify-center"><Spin /></div>
            </main>
        );
    }

    if (!session.data?.loggedIn) {
        return (
            <main className="flex h-full flex-col overflow-hidden bg-background text-stone-950 dark:text-stone-100">
                {header}
                <div className="flex min-h-0 flex-1 justify-center overflow-auto p-6">
                    <div className="w-full max-w-md"><CgtwConnect session={session.data} error={session.error as Error | null} /></div>
                </div>
            </main>
        );
    }

    return (
        <main className="flex h-full flex-col overflow-hidden bg-background text-stone-950 dark:text-stone-100">
            {header}
            <div className="flex min-h-0 flex-1">
                <aside className="flex w-56 shrink-0 flex-col border-r border-stone-200 dark:border-stone-800">
                    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-stone-200 px-1 dark:border-stone-800">
                        <button type="button" className={cn("flex-1 rounded px-2 py-1 text-xs", leftTab === "media" ? "bg-stone-100 font-medium text-stone-950 dark:bg-stone-800 dark:text-stone-100" : "text-stone-500 hover:bg-black/5 dark:hover:bg-white/10")} onClick={() => setLeftTab("media")}>
                            {t("editor.tabs.media")}
                        </button>
                        <button type="button" className={cn("flex-1 rounded px-2 py-1 text-xs", leftTab === "cgtw" ? "bg-stone-100 font-medium text-stone-950 dark:bg-stone-800 dark:text-stone-100" : "text-stone-500 hover:bg-black/5 dark:hover:bg-white/10")} onClick={() => setLeftTab("cgtw")}>
                            {t("editor.tabs.cgtw")}
                        </button>
                    </div>
                    {leftTab === "cgtw" ? (
                        <div className="flex min-h-0 flex-1 flex-col">
                            <div className="p-2">
                                <Select
                                    className="w-full"
                                    value={db || undefined}
                                    placeholder={t("editor.projectPlaceholder")}
                                    showSearch
                                    optionFilterProp="label"
                                    loading={projects.isLoading}
                                    options={(projects.data ?? []).map((project) => ({ value: project.db, label: `${project.code} ${project.name}` }))}
                                    onChange={(value) => setDb(value)}
                                />
                            </div>
                            {importing ? (
                                <div className="border-y border-stone-200 px-3 py-2 dark:border-stone-800">
                                    <Progress percent={Math.round((importing.done / Math.max(1, importing.total)) * 100)} size="small" showInfo={false} />
                                    <div className="text-[11px] text-stone-400">{t("editor.scan", { eps: importing.eps, done: importing.done, total: importing.total })}</div>
                                </div>
                            ) : null}
                            <div className="min-h-0 flex-1 overflow-auto py-1">
                                {facets.isLoading ? (
                                    <div className="flex justify-center p-6"><Spin size="small" /></div>
                                ) : facets.isError ? (
                                    <div className="p-3 text-xs text-red-500">{facets.error.message}</div>
                                ) : !episodes.length ? (
                                    <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("editor.noEpisodes")} />
                                ) : (
                                    episodes.map((eps) => {
                                        const state = episodeMap[eps];
                                        const shots = state?.tasks ? groupByShot(state.tasks) : [];
                                        const counts = shotCounts[eps];
                                        return (
                                            <div key={eps} className="border-b border-stone-100 dark:border-stone-800/60">
                                                <div className="flex items-center gap-1 px-2 py-1.5 text-xs">
                                                    <button type="button" className="grid size-6 shrink-0 place-items-center rounded text-stone-400 hover:bg-black/5 dark:hover:bg-white/10" onClick={() => toggleEpisode(eps)} aria-label={t("editor.expandEpisode")}>
                                                        {state?.expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                                                    </button>
                                                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => void importEpisode(eps)} title={t("editor.importEpisodeTitle")}>
                                                        <span className="font-medium">{eps}</span>
                                                        <span className="ml-1 text-stone-400">{state?.loading ? t("editor.loading") : state?.tasks ? t("editor.shotCount", { n: shots.length }) : ""}</span>
                                                        {counts ? <span className="ml-1 text-stone-400">· {t("editor.withMedia", { n: Object.values(counts).filter((value) => value > 0).length })}</span> : null}
                                                    </button>
                                                    <Button size="small" type="text" disabled={!!importing} loading={importing?.eps === eps} onClick={(event) => { event.stopPropagation(); void importEpisode(eps); }}>
                                                        {t("editor.importAction")}
                                                    </Button>
                                                </div>
                                                {state?.expanded ? (
                                                    state.loading ? (
                                                        <div className="flex justify-center py-2"><Spin size="small" /></div>
                                                    ) : shots.length ? (
                                                        <div className="pb-1">
                                                            {shots.map((group) => (
                                                                <div key={group.shot} className="flex items-center gap-2 px-4 py-1 text-[11px] text-stone-500">
                                                                    <span className="shrink-0 text-stone-700 dark:text-stone-300">{group.shot}</span>
                                                                    <span className="min-w-0 truncate">{group.tasks.map((task) => task.pipeline).filter(Boolean).join(" / ")}</span>
                                                                    <CgtwStatusTag status={group.tasks[0]?.status || ""} />
                                                                    {counts && counts[group.shot] === 0 ? (
                                                                        <button type="button" className="ml-auto shrink-0 rounded border border-stone-200 px-1.5 py-0.5 text-[10px] hover:bg-black/5 dark:border-stone-700 dark:hover:bg-white/10" onClick={() => selectPlaceholder(eps, group.shot)}>
                                                                            {t("editor.upload")}
                                                                        </button>
                                                                    ) : null}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    ) : (
                                                        <div className="px-4 py-1 text-[11px] text-stone-400">{t("editor.emptyEpisode")}</div>
                                                    )
                                                ) : null}
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                            <div className="border-t border-stone-200 p-2 text-[10px] leading-4 text-stone-500 dark:border-stone-800">{t("editor.treeHint")}</div>
                        </div>
                    ) : (
                        <div className="flex min-h-0 flex-1 flex-col">
                            <div className="flex h-8 shrink-0 items-center gap-2 border-b border-stone-200 px-3 text-xs text-stone-500 dark:border-stone-800">
                                <FolderOpen className="size-3.5" /> {t("editor.mediaTitle")}
                                <span className="ml-auto">{items.length}</span>
                            </div>
                            <div className="min-h-0 flex-1 overflow-auto p-2">
                                {!items.length ? (
                                    <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("editor.importEmpty")} />
                                ) : (
                                    playlistGroups.map(([key, groupItems]) => (
                                        <div key={key} className="mb-3">
                                            <div className="mb-1 px-1 text-[10px] text-stone-400">{groupItems[0].eps} · {groupItems[0].shot}</div>
                                            {groupItems.map((item) => (
                                                <div key={item.id} data-editor-active-version={currentId === item.id ? "true" : undefined} className={cn("group flex items-center gap-1 rounded px-1.5 py-1 text-xs", currentId === item.id ? "bg-amber-500/10" : "hover:bg-black/5 dark:hover:bg-white/5")}>
                                                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setCurrentId(item.id)}>
                                                        <div className="truncate text-stone-700 dark:text-stone-200">
                                                            {item.kind === "placeholder" ? `${t("editor.rough.notUploaded")} · ${item.shot}` : item.title}
                                                            {latestSet.has(item.id) ? <span className="ml-1 rounded bg-amber-500/15 px-1 text-[9px] text-amber-500">{t("editor.latest")}</span> : null}
                                                        </div>
                                                        <div className="text-[10px] text-stone-400">{item.kind === "placeholder" ? t("editor.emptyShot") : `${item.importKind === "video" ? t("editor.video") : t("editor.image")} · ${formatBytes(item.size)}`}</div>
                                                    </button>
                                                    {item.kind === "placeholder" ? (
                                                        <label className="shrink-0 cursor-pointer rounded px-1 py-0.5 text-stone-400 hover:bg-black/5 dark:hover:bg-white/10" title={t("editor.uploadTitle")}>
                                                            {uploadingId === item.id ? <Spin size="small" /> : <Upload className="size-3.5" />}
                                                            <input type="file" accept="video/*,image/*" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadFor(item, file); event.target.value = ""; }} />
                                                        </label>
                                                    ) : null}
                                                </div>
                                            ))}
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    )}
                </aside>

                <section className="flex min-w-0 flex-1 flex-col">
                    <RoughCut
                        ref={playerRef}
                        mode={mode}
                        items={items}
                        selectedItemId={currentId}
                        active
                        timelineSpec={timelineSpec}
                        onSelectItem={setCurrentId}
                        onActiveItemChange={setCurrentId}
                    />
                </section>

                {mode === "review" ? (
                    <aside className="flex w-72 shrink-0 flex-col border-l border-stone-200 dark:border-stone-800">
                        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-stone-200 px-3 text-xs font-medium dark:border-stone-800">
                            {t("editor.notes")}
                            <span className="ml-auto text-stone-500">{currentNotes.length}</span>
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto p-2">
                            <div className="space-y-2">
                                <div className="text-[11px] text-stone-400">{current ? t("editor.noteAt", { title: current.title }) : t("editor.selectVersion")}</div>
                                <Input.TextArea rows={3} value={noteText} onChange={(event) => setNoteText(event.target.value)} placeholder={t("editor.notePlaceholder")} disabled={!current} />
                                <Button size="small" type="primary" disabled={!current || !noteText.trim()} onClick={addNote}>{t("editor.addNote")}</Button>
                                <div className="space-y-1">
                                    {currentNotes.length ? (
                                        currentNotes.map((note) => (
                                            <button key={note.id} type="button" className="w-full rounded border border-stone-200 px-2 py-1 text-left text-xs hover:bg-black/5 dark:border-stone-800 dark:hover:bg-white/5" onClick={() => playerRef.current?.seekSeconds(note.time)}>
                                                <span className="mr-2 font-mono text-[10px] text-amber-600 dark:text-amber-400">{formatTimecode(note.time)}</span>
                                                {note.text}
                                            </button>
                                        ))
                                    ) : (
                                        <div className="text-xs text-stone-400">{t("editor.noNotes")}</div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </aside>
                ) : null}
            </div>
        </main>
    );
}
