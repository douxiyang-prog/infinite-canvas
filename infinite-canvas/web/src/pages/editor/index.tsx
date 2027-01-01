import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { App, Button, Dropdown, Empty, Input, Modal, Progress, Segmented, Select, Spin } from "antd";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Copy, Download, FolderOpen, Keyboard, MonitorPlay, PanelBottomClose, PanelBottomOpen, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Pencil, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { nanoid } from "nanoid";

import { CgtwConnect, CGTW_SESSION_KEY } from "@/components/cgtw/cgtw-connect";
import { CgtwStatusTag } from "@/components/cgtw/cgtw-status-tag";
import { cn } from "@/lib/utils";
import { fetchCgtwFacets, fetchCgtwFiles, fetchCgtwProjects, fetchCgtwSession, cgtwFileUrl, type CgtwTask } from "@/services/api/cgtw";
import { canvasFileUrl } from "@/services/api/files";
import { clearAgentMediaCache, getAgentMediaCacheConfig, setAgentMediaCacheDirectory } from "@/services/api/media-cache";
import { completeEditorAgentCommand, fetchEditorAgentCommands, heartbeatEditorAgent, registerEditorAgent, unregisterEditorAgent, updateEditorAgentState, type EditorAgentCommand } from "@/services/api/editor-agent";
import { selectAgentDirectory, selectAgentProjectSaveFile, writeAgentProjectFile } from "@/services/api/media-cache";
import { uploadMediaFile } from "@/services/file-storage";
import { useAgentStore } from "@/stores/use-agent-store";
import { useEditorSessionStore } from "@/stores/use-editor-session-store";
import { useCgtwStore } from "@/stores/use-cgtw-store";

import { MediaPool } from "./media-pool";
import { RoughCut, type RoughCutHandle } from "./rough-cut";
import { audioTrackIds } from "./audio-tracks";
import { executeEditorAgentCommand } from "./editor-agent-commands";
import { AttributesInspector } from "./attributes-inspector";
import { ColorGradeInspector } from "./color-grade-inspector";
import { CaptionInspector } from "./caption-inspector";
import { captionImageTransform, captionTrackId, captionsToSrt, captionsToVtt, DEFAULT_CAPTION_TRACKS, nextCaptionTrack, parseCaptionFile } from "./captions";
import { buildFcpXml, parseFcpXml } from "./fcp-xml";
import { openXmlFile, saveXmlFile } from "./fcp-io";
import { chooseProjectDirectory, decodeProjectFile, encodeProjectFile, openProjectFile, PROJECT_FILE_EXTENSION, saveProjectFile, saveProjectToDirectory, type ProjectDirectoryHandle, type ProjectFileHandle } from "./project-file";
import { ExportVideoDialog } from "./export-video-dialog";
import { EditorShortcutDialog } from "./editor-shortcut-dialog";
import { isShortcutIgnoredTarget, matchShortcut, useEditorShortcutStore } from "./editor-shortcuts";
import { ratioFor, sequenceResolution, type SequenceResolution } from "./sequence-format";
import { ManualImportDialog } from "./manual-import-dialog";
import { ProjectFileDialog } from "./project-file-dialog";
import { ShotVersions, VersionPickerDialog, type ShotVersion } from "./shot-versions";
import { EditorSubmitDialog } from "./submit-dialog";
import { EDITOR_FPS, fetchEpisodeTasks, formatBytes, formatTimecode, groupByShot, mapLimit, mergeReviewItems, probeVideoMetadata, withCgtwFilePaths } from "./utils";
import { isAudioTrackId, type CaptionBlock, type CaptionTrack, type EditorProjectMeta, type EditorTimeline, type MediaGroup, type ReviewItem, type ReviewNote, type TimelineClip, type TimelineProject, type TimelineSpec, type TimelineTrack } from "./types";

type EpisodeState = { tasks?: CgtwTask[]; loading: boolean; expanded: boolean };
type ProjectMeta = EditorProjectMeta;
type EditorFilters = { eps: string; pipeline: string; status: string; q: string; mine: boolean };
const DEFAULT_EDITOR_FILTERS: EditorFilters = { eps: "", pipeline: "", status: "", q: "", mine: false };
const SIDEBAR_WIDTH_KEY = "infinite-canvas:editor:sidebar-width";
const SIDEBAR_OPEN_KEY = "infinite-canvas:editor:sidebar-open";

function batchStamp(date = new Date()) {
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}`;
}

function rehydrateItem(item: ReviewItem): ReviewItem {
    const url = item.proxyStorageKey ? canvasFileUrl(item.proxyStorageKey) : item.storageKey ? canvasFileUrl(item.storageKey) : item.db && item.taskId && item.name ? cgtwFileUrl(item.db, item.taskId, "review", item.name) : undefined;
    return url ? { ...item, url } : item;
}

export default function EditorPage() {
    const { message, modal } = App.useApp();
    const { t } = useTranslation();
    const agentUrl = useAgentStore((state) => state.url);
    const agentToken = useAgentStore((state) => state.token);
    const db = useCgtwStore((state) => state.db);
    const setDb = useCgtwStore((state) => state.setDb);
    const [episodeMap, setEpisodeMap] = useState<Record<string, EpisodeState>>({});
    const [shotCounts, setShotCounts] = useState<Record<string, Record<string, number>>>({});
    const [items, setItems] = useState<ReviewItem[]>([]);
    const [mediaGroups, setMediaGroups] = useState<MediaGroup[]>([]);
    const [monitor, setMonitor] = useState<"pool" | "source">("pool");
    const [monitorHidden, setMonitorHidden] = useState(false);
    const [poolFolder, setPoolFolder] = useState("");
    const [poolRevision, setPoolRevision] = useState(0);
    const showPool = (folder = "") => {
        setPoolFolder(folder);
        setPoolRevision((value) => value + 1);
        setMonitor("pool");
        setMonitorHidden(false);
        setMode("rough");
    };
    const [currentId, setCurrentId] = useState("");
    const [timelineSpec, setTimelineSpec] = useState<TimelineSpec | null>(null);
    const [importing, setImporting] = useState<{ eps: string; taskId?: string; done: number; total: number } | null>(null);
    const [uploadingId, setUploadingId] = useState("");
    const [leftTab, setLeftTab] = useState<"cgtw" | "local">("cgtw");
    const [filters, setFilters] = useState<EditorFilters>(DEFAULT_EDITOR_FILTERS);
    const [keyword, setKeyword] = useState("");
    const [sidebarWidth, setSidebarWidth] = useState(() => {
        const value = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
        return Number.isFinite(value) && value >= 180 && value <= 440 ? value : 224;
    });
    const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_OPEN_KEY) !== "0");
    const [mode, setMode] = useState<"rough" | "color" | "review">("rough");
    const [attributesOpen, setAttributesOpen] = useState(true);
    const [timelineHidden, setTimelineHidden] = useState(false);
    const [preventPageZoom, setPreventPageZoom] = useState(() => localStorage.getItem("infinite-canvas:editor:prevent-page-zoom") !== "0");
    const [rightTab, setRightTab] = useState<"attributes" | "notes" | "versions" | "captions" | "cache">("attributes");
    const [selectedClip, setSelectedClip] = useState<TimelineClip | null>(null);
    const [captionId, setCaptionId] = useState("");
    const [captionLane, setCaptionLane] = useState("C1");
    const captionImageRef = useRef<HTMLInputElement>(null);
    const replaceCaptionRef = useRef("");
    const captionFileRef = useRef<HTMLInputElement>(null);
    const [approvals, setApprovals] = useState<Record<string, "pending" | "approved">>({});
    const [project, setProject] = useState<ProjectMeta | null>(null);
    const [editorFps, setEditorFps] = useState(EDITOR_FPS);
    const [outputResolution, setOutputResolution] = useState<SequenceResolution>(() => sequenceResolution(undefined, useEditorSessionStore.getState().resolution));
    const aspectRatio = ratioFor(outputResolution);
    const [saveState, setSaveState] = useState<"idle" | "saved" | "unsaved" | "error">("idle");
    const [timelineRevision, setTimelineRevision] = useState(0);
    const [timelines, setTimelines] = useState<EditorTimeline[]>([]);
    const [activeTimelineId, setActiveTimelineId] = useState("");
    const [renameTimelineId, setRenameTimelineId] = useState("");
    const [renameValue, setRenameValue] = useState("");
    const [renameProjectOpen, setRenameProjectOpen] = useState(false);
    const [projectNameValue, setProjectNameValue] = useState("");
    const [fileDialogOpen, setFileDialogOpen] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const [shortcutSettingsOpen, setShortcutSettingsOpen] = useState(false);
    const shortcutKeys = useEditorShortcutStore((state) => state.keys);
    const [reframing, setReframing] = useState(false);
    const [projectFileName, setProjectFileName] = useState("");
    const [projectDirectoryName, setProjectDirectoryName] = useState("");
    const [projectDirectoryPath, setProjectDirectoryPath] = useState("");
    const [clearingCache, setClearingCache] = useState(false);
    const [cacheDirectory, setCacheDirectory] = useState("");
    const [savingCacheDirectory, setSavingCacheDirectory] = useState(false);
    const [refreshPromptOpen, setRefreshPromptOpen] = useState(false);
    const [sessionSyncTick, setSessionSyncTick] = useState(0);
    const [sessionReady, setSessionReady] = useState(false);
    const editorInbox = useEditorSessionStore((state) => state.inbox);
    const [submitOpen, setSubmitOpen] = useState(false);
    const [manualOpen, setManualOpen] = useState(false);
    const [replaceItemId, setReplaceItemId] = useState("");
    const [notes, setNotes] = useState<ReviewNote[]>([]);
    const [noteText, setNoteText] = useState("");
    const playerRef = useRef<RoughCutHandle>(null);
    const projectRef = useRef<ProjectMeta | null>(null);
    const hydratingRef = useRef(false);
    const restoringRef = useRef(false);
    const restoredSpecRef = useRef<TimelineSpec | null>(null);
    const projectFileHandleRef = useRef<ProjectFileHandle | null>(null);
    const projectDirectoryRef = useRef<ProjectDirectoryHandle | null>(null);
    const saveLocalRef = useRef<() => Promise<boolean>>(async () => false);
    const dirtyRef = useRef(false);
    const sessionReadyRef = useRef(false);
    projectRef.current = project;

    const session = useQuery({ queryKey: [...CGTW_SESSION_KEY, agentUrl, agentToken], queryFn: fetchCgtwSession, retry: false, refetchOnWindowFocus: false });
    const projects = useQuery({ queryKey: ["editor", "projects", agentUrl, agentToken], queryFn: fetchCgtwProjects, enabled: !!session.data?.loggedIn });
    const facets = useQuery({ queryKey: ["editor", "facets", db], queryFn: () => fetchCgtwFacets(db), enabled: !!db && !!session.data?.loggedIn });
    const effectiveMine = filters.mine;
    const hasShotFilters = !!(filters.eps || filters.pipeline || filters.status || filters.q || filters.mine);
    const filteredTasks = useQuery({
        queryKey: ["editor", "filtered-tasks", db, effectiveMine, filters.eps, filters.pipeline, filters.status, filters.q],
        queryFn: () => fetchEpisodeTasks(db, filters.eps, { mine: effectiveMine, pipeline: filters.pipeline, status: filters.status, q: filters.q }),
        enabled: !!db && !!session.data?.loggedIn && hasShotFilters,
        staleTime: 30_000,
    });

    useEffect(() => {
        if (db || !projects.data?.length) return;
        const active = projects.data.find((project) => project.status === "Active") ?? projects.data[0];
        setDb(active.db);
    }, [db, projects.data, setDb]);

    const previousDb = useRef(db);
    useEffect(() => {
        const previous = previousDb.current;
        previousDb.current = db;
        // The first CGTW response can arrive after local files or the canvas inbox.
        if (!previous || previous === db || restoringRef.current) return;
        setItems([]);
        setCurrentId("");
        setTimelineSpec(null);
        setEpisodeMap({});
        setShotCounts({});
        setNotes([]);
        setMediaGroups([]);
        setMonitor("pool");
        setPoolFolder("");
        setTimelines([]);
        setActiveTimelineId("");
        setSelectedClip(null);
        setApprovals({});
        setFilters(DEFAULT_EDITOR_FILTERS);
        setKeyword("");
        playerRef.current?.setState([], 0);
    }, [db]);

    useEffect(() => {
        if (restoringRef.current) return;
        setEpisodeMap({});
        setShotCounts({});
    }, [effectiveMine]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            const q = keyword.trim();
            setFilters((previous) => (previous.q === q ? previous : { ...previous, q }));
        }, 300);
        return () => window.clearTimeout(timer);
    }, [keyword]);

    const episodes = useMemo(() => [...(facets.data?.eps ?? [])].filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [facets.data]);
    const filteredEpisodeGroups = useMemo(() => {
        const groups = new Map<string, CgtwTask[]>();
        for (const task of filteredTasks.data ?? []) {
            const taskEps = task.eps || "";
            groups.set(taskEps, [...(groups.get(taskEps) ?? []), task]);
        }
        return [...groups.entries()].map(([eps, tasks]) => ({ eps, tasks })).sort((a, b) => a.eps.localeCompare(b.eps, undefined, { numeric: true }));
    }, [filteredTasks.data]);
    const current = items.find((item) => item.id === currentId) ?? null;
    const replaceItem = items.find((item) => item.id === replaceItemId) ?? null;
    const detailItem = selectedClip ? items.find((item) => item.id === selectedClip.itemId) ?? null : current;
    const [probeError, setProbeError] = useState<{ item: ReviewItem; message: string } | null>(null);
    const [probeRetry, setProbeRetry] = useState(0);
    useEffect(() => {
        setProbeError(null);
        if (detailItem?.kind !== "file" || detailItem.importKind !== "video" || detailItem.sourceFps) return;
        let cancelled = false;
        void probeVideoMetadata(detailItem)
            .then(({ sourceFps, hasAudio, channels, sampleRate }) => {
                if (cancelled) return;
                if (!sourceFps) {
                    setProbeError({ item: detailItem, message: t("editor.inspector.noFrameRate") });
                    return;
                }
                setItems((previous) => previous.map((item) => item === detailItem ? { ...item, sourceFps, hasAudio, audioChannels: channels, audioSampleRate: sampleRate } : item));
            })
            .catch((error) => {
                if (!cancelled) setProbeError({ item: detailItem, message: error instanceof Error ? error.message : t("editor.inspector.noFrameRate") });
            });
        return () => {
            cancelled = true;
        };
    }, [detailItem, agentUrl, agentToken, probeRetry, t]);
    const detailApproval = detailItem ? (approvals[detailItem.id] ?? "pending") : "pending";
    const currentApproval = current ? (approvals[current.id] ?? "pending") : "pending";
    const projectCode = projects.data?.find((item) => item.db === db)?.code || db;
    const currentNotes = useMemo(() => notes.filter((note) => note.itemId === currentId), [notes, currentId]);
    const latestSet = useMemo(() => {
        const latest = new Map<string, ReviewItem>();
        for (const item of items) {
            if (item.kind !== "file") continue;
            const key = item.taskId ? JSON.stringify([item.db, item.taskId]) : item.shot;
            const current = latest.get(key);
            if (!current || (item.version ?? 0) > (current.version ?? 0)) latest.set(key, item);
        }
        return new Set([...latest.values()].map((item) => item.id));
    }, [items]);
    const trackLabels = useMemo(() => {
        const labels: Partial<Record<TimelineTrack["id"], string>> = {};
        for (const group of mediaGroups) {
            if (group.track) labels[group.track] = group.name;
        }
        return labels;
    }, [mediaGroups]);
    const activeTimeline = timelines.find((timeline) => timeline.id === activeTimelineId) ?? timelines[0] ?? null;

    const currentTimelineRef = useRef(activeTimeline);
    currentTimelineRef.current = activeTimeline;
    const captions = activeTimeline?.captions ?? [];
    const captionTracks = activeTimeline?.captionTracks ?? DEFAULT_CAPTION_TRACKS;
    const selectedCaption = captions.find((entry) => entry.id === captionId) ?? null;
    const laneId = selectedCaption ? captionTrackId(selectedCaption) : captionLane;
    const captionTrack = captionTracks.find((track) => track.id === laneId) ?? captionTracks[0];
    const laneText = captions.filter((entry) => !entry.imageId && captionTrackId(entry) === captionTrack.id);
    useEffect(() => {
        if (selectedCaption) setCaptionLane(captionTrackId(selectedCaption));
    }, [selectedCaption?.track]);
    useEffect(() => {
        if (!activeTimelineId) {
            setCaptionLane("C1");
            setCaptionId("");
        }
    }, [activeTimelineId]);

    const resetFilters = () => {
        setFilters(DEFAULT_EDITOR_FILTERS);
        setKeyword("");
    };

    const loadEpisode = async (eps: string, expanded: boolean) => {
        setEpisodeMap((previous) => ({ ...previous, [eps]: { ...(previous[eps] ?? { loading: false, expanded: false }), loading: true, expanded } }));
        try {
            const tasks = await fetchEpisodeTasks(db, eps, { mine: effectiveMine });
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

    const ask = (title: string, content: string, okText: string) =>
        new Promise<boolean>((resolve) => {
            modal.confirm({
                title,
                content,
                okText,
                cancelText: t("editor.submit.cancel"),
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            });
        });

    const ensureTimeline = () => {
        if (!timelines.length) {
            const timeline: EditorTimeline = { id: nanoid(), name: t("editor.local.timeline", { n: 1 }), clips: [], playhead: 0 };
            setTimelines([timeline]);
            setActiveTimelineId(timeline.id);
        }
    };

    const ensureProject = (eps: string) => {
        const existing = projectRef.current;
        const next: ProjectMeta = existing ? { ...existing, projectDb: db, projectCode: projectCode || existing.projectCode, eps } : { id: nanoid(), title: t("editor.project.untitled"), projectDb: db, projectCode: projectCode || db, eps, version: 0 };
        projectRef.current = next;
        setProject(next);
        ensureTimeline();
    };

    const ensureLocalProject = () => {
        if (projectRef.current) return;
        const next: ProjectMeta = {
            id: nanoid(),
            title: t("editor.project.untitled"),
            projectDb: db,
            projectCode: projectCode || db,
            eps: "",
            version: 0,
        };
        projectRef.current = next;
        setProject(next);
    };

    const createTimeline = () => {
        ensureLocalProject();
        const currentClips = playerRef.current?.getClips() ?? [];
        const currentPlayhead = playerRef.current?.getPlayhead() ?? 0;
        const timeline: EditorTimeline = { id: nanoid(), name: t("editor.local.timeline", { n: timelines.length + 1 }), clips: [], playhead: 0 };
        setTimelines((previous) => [...previous.map((entry) => (entry.id === activeTimelineId ? { ...entry, clips: currentClips, playhead: currentPlayhead } : entry)), timeline]);
        setActiveTimelineId(timeline.id);
        playerRef.current?.setState([], 0);
        setSelectedClip(null);
        setTimelineSpec(null);
        setTimelineRevision((value) => value + 1);
        setMode("rough");
    };

    const startRenameProject = () => {
        const meta = projectRef.current;
        if (!meta) return;
        setProjectNameValue(meta.title);
        setRenameProjectOpen(true);
    };

    const confirmRenameProject = () => {
        const name = projectNameValue.trim();
        if (!name) {
            message.warning(t("editor.project.nameRequired"));
            return;
        }
        const meta = projectRef.current;
        if (!meta) return;
        const next = { ...meta, title: name };
        projectRef.current = next;
        setProject(next);
        setRenameProjectOpen(false);
    };

    const startRenameTimeline = (timeline: EditorTimeline) => {
        setRenameTimelineId(timeline.id);
        setRenameValue(timeline.name);
    };

    const confirmRenameTimeline = () => {
        const name = renameValue.trim();
        if (!name) {
            message.warning(t("editor.local.nameRequired"));
            return;
        }
        setTimelines((previous) => previous.map((timeline) => (timeline.id === renameTimelineId ? { ...timeline, name } : timeline)));
        setRenameTimelineId("");
    };

    const duplicateTimeline = (timeline: EditorTimeline) => {
        const currentClips = playerRef.current?.getClips() ?? [];
        const currentPlayhead = playerRef.current?.getPlayhead() ?? 0;
        const source = timeline.id === activeTimelineId ? { ...timeline, clips: currentClips, playhead: currentPlayhead } : timeline;
        let name = `${source.name}_${t("editor.local.copySuffix")}`;
        if (timelines.some((entry) => entry.name === name)) name = `${name}_${String(Date.now()).slice(-3)}`;
        const copy: EditorTimeline = { ...source, id: nanoid(), name, captions: source.captions?.map((block) => ({ ...block, id: nanoid() })), clips: source.clips.map((clip) => ({ ...clip, id: nanoid() })), playhead: source.playhead };
        setTimelines((previous) => {
            const updated = previous.map((entry) => (entry.id === activeTimelineId ? { ...entry, clips: currentClips, playhead: currentPlayhead } : entry));
            const index = updated.findIndex((entry) => entry.id === timeline.id);
            return index < 0 ? [...updated, copy] : [...updated.slice(0, index + 1), copy, ...updated.slice(index + 1)];
        });
        message.success(t("editor.local.copied"));
    };

    const deleteTimeline = async (timeline: EditorTimeline) => {
        const confirmed = await ask(t("editor.local.deleteTitle"), t("editor.local.deleteContent", { name: timeline.name }), t("editor.local.delete"));
        if (!confirmed) return;
        const index = timelines.findIndex((entry) => entry.id === timeline.id);
        const remaining = timelines.filter((entry) => entry.id !== timeline.id);
        setTimelines(remaining);
        if (timeline.id === activeTimelineId) {
            const next = remaining[index] ?? remaining[index - 1] ?? null;
            setActiveTimelineId(next?.id ?? "");
            playerRef.current?.setState(next?.clips ?? [], next?.playhead ?? 0);
            setSelectedClip(null);
            setTimelineSpec(null);
            setTimelineRevision((value) => value + 1);
        }
    };

    const switchTimeline = (id: string) => {
        if (id === activeTimelineId) return;
        const target = timelines.find((timeline) => timeline.id === id);
        if (!target) return;
        const currentClips = playerRef.current?.getClips() ?? [];
        const currentPlayhead = playerRef.current?.getPlayhead() ?? 0;
        setTimelines((previous) => previous.map((timeline) => (timeline.id === activeTimelineId ? { ...timeline, clips: currentClips, playhead: currentPlayhead } : timeline)));
        setActiveTimelineId(id);
        playerRef.current?.setState(target.clips, target.playhead);
        setSelectedClip(null);
        setTimelineSpec(null);
        setTimelineRevision((value) => value + 1);
        setMode("rough");
    };

    const fetchTaskReviews = async (eps: string, task: CgtwTask) => {
        const shot = task.shot || task.id;
        const list = await fetchCgtwFiles(db, task.id, "review");
        return withCgtwFilePaths(list)
            .filter((file) => !file.isDir && file.importKind)
            .map((file) => ({
                id: `${db}|${task.id}|${file.name}|${file.mtime}`,
                kind: "file" as const,
                db,
                eps,
                shot,
                taskId: task.id,
                taskIds: [task.id],
                pipeline: task.pipeline,
                name: file.name,
                version: file.version,
                importKind: file.importKind,
                title: `${shot} · ${task.pipeline} · v${file.version ?? "?"}`,
                url: cgtwFileUrl(db, task.id, "review", file.name),
                size: file.size,
                mtime: file.mtime,
                sourcePath: file.path,
            }));
    };

    const importEpisode = async (eps: string, tasksOverride?: CgtwTask[]) => {
        if (!db || importing) return;
        setImporting({ eps, done: 0, total: 1 });
        try {
            const tasks = tasksOverride ?? episodeMap[eps]?.tasks ?? (await loadEpisode(eps, true));
            if (!tasksOverride) {
                setEpisodeMap((previous) => ({ ...previous, [eps]: { tasks, loading: false, expanded: true } }));
            }
            const groups = groupByShot(tasks);
            setImporting({ eps, done: 0, total: Math.max(tasks.length, 1) });
            let done = 0;
            const scanned = await mapLimit(tasks, 4, async (task) => {
                const files = await fetchTaskReviews(eps, task).catch(() => []);
                done += 1;
                setImporting((previous) => (previous ? { ...previous, done } : previous));
                return { task, files };
            });
            const filesByTask = new Map(scanned.map(({ task, files }) => [task.id, files]));
            const nextItems: ReviewItem[] = [];
            const counts: Record<string, number> = {};
            for (const group of groups) {
                const files = group.tasks.flatMap((task) => filesByTask.get(task.id) ?? []);
                const unique = [...new Map(files.map((item) => [item.id, item])).values()].sort((a, b) => (b.version ?? 0) - (a.version ?? 0));
                counts[group.shot] = unique.length;
                if (unique.length) {
                    nextItems.push({ ...unique[0], taskIds: group.tasks.map((task) => task.id) });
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
                        taskIds: group.tasks.map((entry) => entry.id),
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
                    taskIds: [],
                });
            }
            const groupId = nanoid();
            const taggedItems = nextItems.map((item) => ({ ...item, id: `${item.id}|${groupId}`, groupId }));
            const timelineShots = groups
                .map((group) => {
                    const latest = taggedItems.find((item) => item.shot === group.shot && item.kind === "file");
                    const placeholder = taggedItems.find((item) => item.shot === group.shot && item.kind === "placeholder");
                    const chosen = latest ?? placeholder;
                    return chosen ? { shot: group.shot, itemId: chosen.id } : null;
                })
                .filter((entry): entry is { shot: string; itemId: string } => Boolean(entry));
            if (!groups.length) {
                const placeholder = taggedItems.find((item) => item.kind === "placeholder");
                if (placeholder) timelineShots.push({ shot: eps, itemId: placeholder.id });
            }
            let batchName = `${projectCode || db}_${eps}_${batchStamp()}`;
            if (mediaGroups.some((group) => group.name === batchName)) batchName = `${batchName}_${String(Date.now()).slice(-3)}`;
            const usedTracks = new Set<string>(mediaGroups.map((group) => group.track).filter((track): track is "V1" | "V2" | "V3" => Boolean(track)));
            for (const clip of playerRef.current?.getClips() ?? []) usedTracks.add(clip.track);
            let targetTrack: "V1" | "V2" | "V3" | undefined;
            if (!usedTracks.has("V1")) targetTrack = "V1";
            else if (!usedTracks.has("V2")) targetTrack = "V2";
            else if (!usedTracks.has("V3")) targetTrack = "V3";
            else {
                const groupV2 = mediaGroups.find((group) => group.track === "V2");
                const groupV3 = mediaGroups.find((group) => group.track === "V3");
                const content = t("editor.track.fullContent", { v2: groupV2?.name || "V2", v3: groupV3?.name || "V3", name: batchName });
                const replaceV2 = await ask(t("editor.track.fullTitle"), content, t("editor.track.replaceV2"));
                if (replaceV2) targetTrack = "V2";
                else {
                    const replaceV3 = await ask(t("editor.track.fullTitle"), content, t("editor.track.replaceV3"));
                    if (replaceV3) targetTrack = "V3";
                }
                if (!targetTrack) message.info(t("editor.track.onlyPoolMessage"));
            }
            const group: MediaGroup = {
                id: groupId,
                name: batchName,
                source: "auto",
                projectDb: db,
                projectCode: projectCode || db,
                eps,
                createdAt: new Date().toISOString(),
                track: targetTrack,
                itemIds: taggedItems.map((item) => item.id),
            };
            setMediaGroups((previous) => [group, ...previous.map((existing) => (targetTrack && existing.track === targetTrack ? { ...existing, track: undefined } : existing))]);
            setItems(mergeReviewItems(items, taggedItems));
            setShotCounts((previous) => ({ ...previous, [eps]: { ...(previous[eps] ?? {}), ...counts } }));
            if (targetTrack) {
                setTimelineSpec({ token: nanoid(), eps, track: targetTrack, groupId, shots: timelineShots });
                setMode("rough");
            }
            showPool(group.id);
            ensureProject(eps);
            if (targetTrack && timelineShots.length) {
                setCurrentId(timelineShots[0].itemId);
            } else if (!currentId) {
                const first = taggedItems.find((item) => item.kind === "file") ?? taggedItems[0];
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

    const importManual = (input: { source: "manual" | "local"; eps: string; items: ReviewItem[]; folderName?: string }) => {
        if (!input.items.length) return;
        const local = input.source === "local";
        if (local) {
            ensureLocalProject();
            ensureTimeline();
        } else {
            if (!db) return;
            ensureProject(input.eps);
        }
        const groupId = nanoid();
        const prefix = local ? t("editor.manual.sourceLocal") : `${projectCode || db}_${input.eps}`;
        let name = input.folderName || `${prefix}_${batchStamp()}`;
        if (mediaGroups.some((group) => group.name === name)) name = `${name}_${String(Date.now()).slice(-3)}`;
        const existing = new Set(items.map((item) => item.id));
        const tagged = input.items.map((item) => {
            const id = existing.has(item.id) ? `${item.id}|${groupId.slice(-6)}` : item.id;
            existing.add(id);
            return { ...item, id, groupId };
        });
        const group: MediaGroup = {
            id: groupId,
            name,
            source: input.source,
            projectDb: local ? "" : db,
            projectCode: local ? "" : projectCode || db,
            eps: input.eps,
            createdAt: new Date().toISOString(),
            itemIds: tagged.map((item) => item.id),
        };
        setMediaGroups((previous) => [group, ...previous]);
        setItems((previous) => [...previous, ...tagged]);
        showPool(group.id);
        setCurrentId(tagged[0].id);
        message.success(t("editor.manual.imported", { n: tagged.length }));
    };

    const applyCaptions = (blocks: CaptionBlock[] | ((current: CaptionBlock[]) => CaptionBlock[]), tracks?: CaptionTrack[]) => {
        const update = (timeline: EditorTimeline) => ({
            ...timeline,
            captions: typeof blocks === "function" ? blocks(timeline.captions ?? []) : blocks,
            captionTracks: tracks ?? timeline.captionTracks ?? DEFAULT_CAPTION_TRACKS,
        });
        if (!activeTimeline) {
            ensureLocalProject();
            const id = nanoid();
            setTimelines([update({ id, name: t("editor.local.timeline", { n: 1 }), clips: [], playhead: 0 })]);
            setActiveTimelineId(id);
            return;
        }
        setTimelines((previous) => previous.map((timeline) => timeline.id === activeTimeline.id ? update(timeline) : timeline));
    };
    const editCaptions = (blocks: Parameters<typeof applyCaptions>[0], tracks?: CaptionTrack[], group?: string) => {
        playerRef.current?.recordCaptionEdit(group);
        applyCaptions(blocks, tracks);
    };
    const selectCaption = (caption: CaptionBlock | null, editText = false) => {
        setCaptionId(caption?.id ?? "");
        if (!caption) return;
        setCaptionLane(captionTrackId(caption));
        setSelectedClip(null);
        setRightTab("captions");
        if (editText) {
            setAttributesOpen(true);
            requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".editor-workspace textarea.editor-caption-text")?.select());
        }
    };
    const selectLane = (id: string) => {
        setCaptionLane(id);
        setCaptionId("");
        setRightTab("captions");
    };
    const addCaptionTrack = () => {
        const track = nextCaptionTrack(captionTracks);
        editCaptions(captions, [...captionTracks, track]);
        selectLane(track.id);
    };
    const removeCaptionTrack = async (track: CaptionTrack) => {
        if (track.locked) return;
        const rest = captions.filter((block) => captionTrackId(block) !== track.id);
        if (rest.length !== captions.length && !await ask(t("editor.captions.deleteTrack"), t("editor.captions.deleteContent", { id: track.id }), t("editor.rough.delete"))) return;
        const remaining = captionTracks.filter((entry) => entry.id !== track.id);
        editCaptions(rest, remaining.length ? remaining : DEFAULT_CAPTION_TRACKS);
        selectLane(remaining[0]?.id ?? "C1");
    };
    const addCaption = (start: number, track = captionTrack, image?: ReviewItem) => {
        if (track.locked) return message.warning(t("editor.rough.trackLocked"));
        const frame = Math.round(start);
        const end = playerRef.current?.getClips().reduce((max, clip) => Math.max(max, clip.start + clip.duration), 0) ?? 0;
        const block: CaptionBlock = {
            id: nanoid(), track: track.id, start: frame,
            end: Math.min(frame + Math.round(editorFps * 2.5), end > frame ? end : Infinity),
            text: image?.name ?? t("editor.captions.newText"),
            imageId: image?.id, transform: image ? captionImageTransform : undefined,
        };
        editCaptions((current) => [...current, block]);
        selectCaption(block);
    };
    const chooseCaptionImage = (replace = "") => {
        if (captionTrack.locked) return message.warning(t("editor.rough.trackLocked"));
        replaceCaptionRef.current = replace;
        captionImageRef.current?.click();
    };
    const uploadCaptionImage = async (file: File) => {
        const start = playerRef.current?.getPlayhead() ?? 0;
        const replace = replaceCaptionRef.current;
        try {
            const uploaded = await uploadMediaFile(file, "image");
            const item: ReviewItem = {
                id: `local|${uploaded.storageKey}`, kind: "file", db: "", eps: "", taskId: "", pipeline: "", version: null,
                name: file.name, title: file.name, shot: file.name, importKind: "image", url: uploaded.url, storageKey: uploaded.storageKey, size: uploaded.bytes,
            };
            const timeline = currentTimelineRef.current;
            if (timeline?.id !== activeTimeline?.id) return;
            const target = (timeline?.captionTracks ?? DEFAULT_CAPTION_TRACKS).find((track) => track.id === captionTrack.id);
            if (!target || target.locked) return;
            if (replace && !timeline?.captions?.some((block) => block.id === replace && captionTrackId(block) === target.id)) return;
            importManual({ source: "local", eps: "", items: [item], folderName: t("editor.captions.image") });
            if (replace) editCaptions((current) => current.map((block) => block.id === replace ? { ...block, imageId: item.id, text: item.name } : block));
            else addCaption(start, target, item);
        } catch {
            message.error(t("editor.messages.addFailed"));
        }
    };
    const importCaptions = async (file: File) => {
        const parsed = parseCaptionFile(await file.text(), editorFps);
        if (currentTimelineRef.current !== activeTimeline) return;
        if (!parsed.length) return message.warning(t("editor.captions.empty"));
        const newLane = captionTrack.locked || captions.some((entry) => captionTrackId(entry) === captionTrack.id);
        const track = newLane ? nextCaptionTrack(captionTracks) : captionTrack;
        const blocks = parsed.map((entry) => ({ ...entry, track: track.id }));
        editCaptions([...captions, ...blocks], newLane ? [...captionTracks, track] : captionTracks);
        selectCaption(blocks[0]);
    };
    const exportCaptions = (format: "srt" | "vtt") => {
        const srt = format === "srt";
        const blob = new Blob([(srt ? captionsToSrt : captionsToVtt)(laneText, editorFps)], { type: srt ? "application/x-subrip;charset=utf-8" : "text/vtt;charset=utf-8" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `${project?.title || "captions"}-${captionTrack.id}.${format}`;
        link.click();
        URL.revokeObjectURL(link.href);
    };

    const importTask = async (eps: string, task: CgtwTask) => {
        if (!db || importing) return;
        setImporting({ eps, taskId: task.id, done: 0, total: 1 });
        try {
            const files = await fetchTaskReviews(eps, task);
            if (useCgtwStore.getState().db !== db || projectRef.current?.id !== project?.id) return;
            const latest = files.sort((a, b) => (b.version ?? 0) - (a.version ?? 0) || b.mtime.localeCompare(a.mtime))[0];
            if (!latest) {
                message.info(t("editor.manual.noVersions"));
                return;
            }
            const existing = items.find((item) => item.kind === "file" && item.db === db && item.taskId === task.id && item.name === latest.name && item.mtime === latest.mtime);
            if (existing) {
                showPool(existing.groupId);
                setCurrentId(existing.id);
                message.info(t("editor.versions.already"));
                return;
            }
            const folderName = [eps, latest.shot, task.pipeline, latest.version != null ? `v${latest.version}` : null].filter(Boolean).join(" · ");
            importManual({ source: "manual", eps, items: [latest], folderName });
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("editor.messages.importFailed"));
        } finally {
            setImporting(null);
        }
    };

    const uploadFor = async (item: ReviewItem, file: File) => {
        setUploadingId(item.id);
        const key = `editor-upload-${item.id}`;
        try {
            const isVideo = file.type.startsWith("video/");
            const isAudio = file.type.startsWith("audio/");
            const uploaded = await uploadMediaFile(file, isVideo ? "video" : isAudio ? "audio" : "image", {
                tracking: {
                    onProgress: (percent) => message.loading({ key, duration: 0, content: `${file.name} · ${percent === 100 ? t("editor.manual.saving") : `${percent}%`}` }),
                },
            });
            setItems((previous) =>
                previous.map((entry) =>
                    entry.id === item.id
                        ? {
                              ...entry,
                              kind: "file",
                              name: file.name,
                              importKind: isVideo ? "video" : isAudio ? "audio" : "image",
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
            message.destroy(key);
            setUploadingId("");
        }
    };

    const selectShot = (eps: string, group: { shot: string; tasks: CgtwTask[] }) => {
        const existing = items.find((item) => item.eps === eps && item.shot === group.shot);
        if (existing) {
            setCurrentId(existing.id);
            return;
        }
        const task = group.tasks[0];
        const placeholder: ReviewItem = {
            id: `${db}|${eps}|${group.shot}|placeholder`,
            kind: "placeholder",
            db,
            eps,
            shot: group.shot,
            taskId: task?.id ?? "",
            taskIds: group.tasks.map((entry) => entry.id),
            pipeline: task?.pipeline ?? "",
            name: "upload",
            version: null,
            importKind: null,
            title: `${group.shot} · ${t("editor.upload")}`,
        };
        setItems((previous) => [...previous, placeholder]);
        setCurrentId(placeholder.id);
    };

    const renderShotRow = (eps: string, group: { shot: string; tasks: CgtwTask[] }, counts?: Record<string, number>) => {
        const { shot, tasks } = group;
        const multiple = tasks.length > 1;
        const pipelines = tasks.map((task) => task.pipeline).filter(Boolean).join(" / ");
        const busy = tasks.some((task) => task.id === importing?.taskId);
        const title = multiple ? t("editor.pickTask", { shot }) : t("editor.importTask", { shot, pipeline: pipelines });
        const action = (
            <button
                type="button"
                className="relative flex h-6 shrink-0 items-center justify-center rounded pr-3 pl-1 text-xs text-stone-700 hover:bg-amber-500/10 hover:text-amber-600 disabled:opacity-50 dark:text-stone-200 dark:hover:text-amber-400"
                title={title}
                aria-label={title}
                disabled={!!importing}
                onClick={multiple ? undefined : () => void importTask(eps, tasks[0])}
            >
                {busy ? <Spin size="small" /> : t("editor.importAction")}
                {multiple && <ChevronDown className="absolute right-0 size-3" />}
            </button>
        );
        return (
            <div key={shot} className="flex items-center gap-1 pr-2 pl-2 text-[11px] text-stone-500 hover:bg-black/5 dark:hover:bg-white/5">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-1 py-1 text-left" title={`${shot} · ${pipelines} · ${tasks[0].status}`} onClick={() => selectShot(eps, group)}>
                    <span className="max-w-[55%] shrink-0 truncate text-stone-700 dark:text-stone-300">{shot}</span>
                    <span className="min-w-0 truncate">{pipelines}</span>
                    <CgtwStatusTag status={tasks[0].status} className="max-w-[45%] px-1.5" />
                </button>
                {counts?.[shot] === 0 && (
                    <button type="button" className="shrink-0 rounded border border-stone-500/30 px-1 text-[10px] hover:bg-stone-500/10" onClick={() => selectPlaceholder(eps, shot)}>
                        {t("editor.upload")}
                    </button>
                )}
                {multiple ? (
                    <Dropdown
                        trigger={["click"]}
                        placement="bottomRight"
                        disabled={!!importing}
                        menu={{
                            items: tasks.map((task) => ({
                                key: task.id,
                                label: (
                                    <span className="flex items-center gap-3 text-xs" title={task.id}>
                                        <span className="flex-1">{[task.pipeline || task.id, task.artist].filter(Boolean).join(" · ")}</span>
                                        <CgtwStatusTag status={task.status} />
                                    </span>
                                ),
                                onClick: () => void importTask(eps, task),
                            })),
                        }}
                    >
                        {action}
                    </Dropdown>
                ) : action}
            </div>
        );
    };

    const importShotVersion = async (base: ReviewItem, version: ShotVersion, target: "pool" | "timeline", color?: string) => {
        if (!base.db || !version.taskId) return;
        const candidate: ReviewItem = {
            id: `${base.db}|${version.taskId}|${version.file.name}|${version.file.mtime}`,
            kind: "file",
            db: base.db,
            eps: base.eps,
            shot: base.shot,
            taskId: version.taskId,
            taskIds: base.taskIds,
            pipeline: base.pipeline,
            name: version.file.name,
            version: version.file.version,
            importKind: version.file.importKind,
            title: `${base.shot} · v${version.file.version ?? "?"} · ${version.file.name}`,
            url: cgtwFileUrl(base.db, version.taskId, "review", version.file.name),
            size: version.file.size,
            mtime: version.file.mtime,
            sourcePath: version.file.path,
        };
        const existing = items.find((item) => item.id === candidate.id);
        if (existing && target === "pool") {
            setCurrentId(existing.id);
            message.info(t("editor.versions.already"));
            return;
        }
        const sameShot = target === "pool"
            ? items.filter((item) => item.id !== candidate.id && item.db === base.db && item.eps === base.eps && item.shot === base.shot && (item.taskId === version.taskId || item.id === base.id) && item.kind === "file")
            : [];
        if (target === "timeline" && base.id !== candidate.id) {
            const confirmed = await ask(
                t("editor.versions.replaceTimelineTitle"),
                t("editor.versions.replaceTimelineContent", { shot: base.shot, from: base.version ? `v${base.version}` : "—", to: `v${version.file.version ?? "?"}` }),
                t("editor.versions.replace"),
            );
            if (!confirmed) return;
        } else if (sameShot.length) {
            const confirmed = await ask(
                t("editor.versions.replaceTitle"),
                t("editor.versions.replaceContent", { old: sameShot[0].version ? `v${sameShot[0].version}` : sameShot[0].name, next: `v${version.file.version ?? "?"}` }),
                t("editor.versions.replace"),
            );
            if (!confirmed) return;
        }
        let groupId = base.groupId;
        let newGroup: MediaGroup | null = null;
        if (!groupId) {
            groupId = nanoid();
            let name = `${projectCode || db}_${base.eps}_${batchStamp()}`;
            if (mediaGroups.some((group) => group.name === name)) name = `${name}_${String(Date.now()).slice(-3)}`;
            newGroup = { id: groupId, name, source: "manual", projectDb: db, projectCode: projectCode || db, eps: base.eps, createdAt: new Date().toISOString(), itemIds: [] };
        }
        const finalItem = { ...candidate, groupId };
        if (newGroup) newGroup.itemIds = [finalItem.id];
        const replaceIds = sameShot.map((item) => item.id);
        setItems((previous) => [...previous.filter((item) => !replaceIds.includes(item.id) && item.id !== finalItem.id), finalItem]);
        setMediaGroups((previous) => {
            const affected = new Set(replaceIds);
            const next = previous.map((group) => {
                if (group.id !== groupId && !group.itemIds.some((id) => affected.has(id))) return group;
                return { ...group, itemIds: [...group.itemIds.filter((id) => !affected.has(id) && id !== finalItem.id), finalItem.id] };
            });
            return newGroup ? [newGroup, ...next] : next;
        });
        const oldIds = target === "timeline" ? [base.id] : replaceIds;
        if (oldIds.length) {
            const moved = new Set(oldIds);
            setNotes((previous) => previous.map((note) => (moved.has(note.itemId) ? { ...note, itemId: finalItem.id } : note)));
            const clips = playerRef.current?.getClips() ?? [];
            if (clips.some((clip) => oldIds.includes(clip.itemId))) {
                playerRef.current?.setState(
                    clips.map((clip) => (oldIds.includes(clip.itemId) ? { ...clip, itemId: finalItem.id, label: finalItem.title, sourcePath: finalItem.sourcePath, ...(target === "timeline" ? { color } : {}) } : clip)),
                    playerRef.current?.getPlayhead() ?? 0,
                );
                setTimelineRevision((value) => value + 1);
            }
        }
        setCurrentId(finalItem.id);
        message.success(target === "timeline" ? t("editor.versions.replaced") : t("editor.versions.imported"));
    };

    const selectPlaceholder = (eps: string, shot: string) => {
        const placeholder = items.find((item) => item.eps === eps && item.shot === shot && item.kind === "placeholder");
        if (placeholder) {
            setCurrentId(placeholder.id);
            showPool(placeholder.groupId);
            return;
        }
        message.info(t("editor.messages.placeholderHint"));
    };


    const addNote = () => {
        if (!current || !noteText.trim()) return;
        const time = playerRef.current?.getTime() ?? 0;
        setNotes((previous) => [...previous, { id: nanoid(), itemId: current.id, time, text: noteText.trim(), createdAt: new Date().toISOString() }]);
        setNoteText("");
    };

    useEffect(() => {
        if (!playerRef.current || sessionReadyRef.current) return;
        const session = useEditorSessionStore.getState();
        if (!session.project && !session.items.length && !session.timelines.length) {
            sessionReadyRef.current = true;
            setSessionReady(true);
            return;
        }
        hydratingRef.current = true;
        restoringRef.current = true;
        projectRef.current = session.project;
        setProject(session.project);
        if (session.project?.projectDb) setDb(session.project.projectDb);
        setItems([...session.items]);
        setMediaGroups([...session.mediaGroups]);
        setMonitor("pool");
        setPoolFolder("");
        setTimelines([...session.timelines]);
        setActiveTimelineId(session.activeTimelineId);
        setNotes([...session.notes]);
        setApprovals({ ...session.approvals });
        setMode(session.mode);
        setCurrentId(session.currentId);
        setFilters({ ...session.filters });
        setKeyword(session.keyword);
        setLeftTab(session.leftTab);
        setSaveState(session.saveState);
        setProjectFileName(session.fileName);
        projectFileHandleRef.current = session.projectFileHandle;
        projectDirectoryRef.current = session.projectDirectoryHandle;
        setProjectDirectoryPath(session.projectDirectoryPath || "");
        setEditorFps(session.fps > 0 ? session.fps : EDITOR_FPS);
        setProjectDirectoryName(session.projectDirectoryPath || session.projectDirectoryHandle?.name || "");
        restoredSpecRef.current = session.timelineSpec ?? null;
        setTimelineSpec(null);
        sessionReadyRef.current = true;
        setSessionReady(true);
        window.setTimeout(() => {
            playerRef.current?.setState(session.clips, session.playhead);
            playerRef.current?.setHiddenTracks(session.hiddenTracks);
            playerRef.current?.setMutedTracks(session.mutedTracks);
            playerRef.current?.setSoloTracks(session.soloTracks);
            playerRef.current?.setLockedTracks(session.lockedTracks);
            window.setTimeout(() => {
                hydratingRef.current = false;
                restoringRef.current = false;
            }, 300);
        }, 0);
    }, [session.isLoading]);

    const applyLoadedProject = (value: TimelineProject) => {
        hydratingRef.current = true;
        restoringRef.current = true;
        setEditorFps(value.fps > 0 ? value.fps : EDITOR_FPS);
        setOutputResolution(sequenceResolution(value.aspectRatio, value.resolution));
        const meta: ProjectMeta = {
            id: value.id || nanoid(),
            title: value.title || t("editor.project.untitled"),
            projectDb: value.projectDb || db,
            projectCode: value.projectCode || projectCode,
            eps: value.eps || "",
            version: 0,
        };
        projectRef.current = meta;
        setProject(meta);
        if (value.projectDb) setDb(value.projectDb);
        setItems((value.items || []).map(rehydrateItem));
        setMediaGroups(value.mediaGroups || []);
        setMonitor("pool");
        setPoolFolder("");
        setNotes(value.notes || []);
        setApprovals(value.approvals || {});
        setMode(value.mode || "rough");
        setCurrentId(value.selectedItemId || "");
        const savedTimelines = Array.isArray(value.timelines) ? value.timelines : [{ id: nanoid(), name: t("editor.local.timeline", { n: 1 }), clips: value.clips || [], playhead: value.playhead || 0 }];
        const activeId = value.activeTimelineId && savedTimelines.some((timeline) => timeline.id === value.activeTimelineId) ? value.activeTimelineId : (savedTimelines[0]?.id ?? "");
        const activeTimeline = savedTimelines.find((timeline) => timeline.id === activeId) ?? null;
        setTimelines(savedTimelines.map((timeline) => timeline.id === activeId ? {
            ...timeline, captions: value.captions,
            captionTracks: timeline.captionTracks ?? [{ id: "C1", style: value.captionStyle }],
        } : timeline));
        setActiveTimelineId(activeId);
        restoredSpecRef.current = value.timelineSpec ?? null;
        setTimelineSpec(null);
        setLeftTab("local");
        window.setTimeout(() => {
            playerRef.current?.setState(activeTimeline?.clips ?? [], activeTimeline?.playhead ?? 0);
            playerRef.current?.setInOut(activeTimeline?.inPoint ?? null, activeTimeline?.outPoint ?? null);
            if (value.tracks?.length) {
                playerRef.current?.setHiddenTracks(value.tracks.filter((track) => !track.visible).map((track) => track.id));
                playerRef.current?.setMutedTracks(value.tracks.filter((track) => track.muted).map((track) => track.id));
                playerRef.current?.setSoloTracks(value.tracks.filter((track) => track.solo).map((track) => track.id));
                playerRef.current?.setLockedTracks(value.tracks.filter((track) => track.locked).map((track) => track.id));
            }
            window.setTimeout(() => {
                hydratingRef.current = false;
                restoringRef.current = false;
                setSaveState("saved");
                setSessionSyncTick((value) => value + 1);
            }, 300);
        }, 0);
    };

    const buildProjectPayload = (): TimelineProject | null => {
        const meta = projectRef.current;
        if (!meta) return null;
        const clips = playerRef.current?.getClips() ?? [];
        const playhead = playerRef.current?.getPlayhead() ?? 0;
        const hidden = new Set(playerRef.current?.getHiddenTracks() ?? []);
        const muted = new Set(playerRef.current?.getMutedTracks() ?? []);
        const solo = new Set(playerRef.current?.getSoloTracks() ?? []);
        const locked = new Set(playerRef.current?.getLockedTracks() ?? []);
        const tracks: TimelineTrack[] = (["V3", "V2", "V1", ...audioTrackIds(clips)] as TimelineTrack["id"][]).map((id) => {
            const group = mediaGroups.find((entry) => entry.track === id);
            return { id, kind: isAudioTrackId(id) ? "audio" : "video", visible: !hidden.has(id), muted: muted.has(id), solo: solo.has(id), locked: locked.has(id), name: group?.name, groupId: group?.id };
        });
        const inOut = playerRef.current?.getInOut() ?? { in: null, out: null };
        const savedTimelines = timelines.map((timeline) => (timeline.id === activeTimelineId ? { ...timeline, clips, playhead, captions: undefined, captionTracks, inPoint: inOut.in, outPoint: inOut.out } : timeline));
        const currentTimelineId = savedTimelines.some((timeline) => timeline.id === activeTimelineId) ? activeTimelineId : (savedTimelines[0]?.id ?? "");
        return {
            id: meta.id,
            title: meta.title,
            projectDb: meta.projectDb,
            projectCode: meta.projectCode,
            eps: meta.eps,
            fps: editorFps,
            aspectRatio,
            resolution: outputResolution,
            mediaGroups,
            tracks,
            clips,
            captions,
            timelines: savedTimelines,
            activeTimelineId: currentTimelineId,
            notes,
            approvals,
            playhead,
            mode,
            selectedItemId: currentId,
            items: items.map((item) => ({ ...item, url: undefined })),
            timelineSpec: timelineSpec ?? restoredSpecRef.current,
        };
    };

    const saveLocal = async (asNew = false) => {
        const payload = buildProjectPayload();
        if (!payload) {
            message.info(t("editor.project.noProject"));
            return false;
        }
        const suggestedName = `${payload.title.replace(/[\\/:*?"<>|]/g, "_")}${PROJECT_FILE_EXTENSION}`;
        try {
            const content = encodeProjectFile(payload);
            const directory = projectDirectoryRef.current;
            let savedHandle: ProjectFileHandle | null = null;
            let savedName = suggestedName;
            if (projectDirectoryPath && !asNew) {
                const fileName = projectFileName?.toLowerCase().endsWith(".icproj") ? projectFileName : suggestedName;
                const written = await writeAgentProjectFile(projectDirectoryPath, fileName, content);
                savedHandle = null;
                savedName = written.name;
            } else if (directory && !asNew) {
                savedHandle = await saveProjectToDirectory(content, directory, suggestedName);
                savedName = savedHandle.name || suggestedName;
            } else if (asNew && "showSaveFilePicker" in window && window.isSecureContext) {
                const result = await saveProjectFile(content, suggestedName, null);
                if (!result.saved) return false;
                savedHandle = result.handle;
                savedName = result.handle?.name || suggestedName;
            } else if (asNew) {
                const selected = await selectAgentProjectSaveFile(suggestedName);
                if (!selected) return false;
                const directory = selected.path.replace(/[\\/]+[^\\/]+$/, "");
                const written = await writeAgentProjectFile(directory, selected.name, content);
                savedHandle = null;
                savedName = written.name;
            } else {
                const result = await saveProjectFile(content, suggestedName, projectFileHandleRef.current);
                if (!result.saved) return false;
                savedHandle = result.handle;
                savedName = result.handle?.name || suggestedName;
            }
            projectFileHandleRef.current = savedHandle;
            useEditorSessionStore.getState().setSession({ projectFileHandle: savedHandle });
            setProjectFileName(savedName);
            setSaveState("saved");
            message.success(t("editor.project.savedToFile"));
            return true;
        } catch {
            setSaveState("error");
            message.error(t("editor.project.saveFileFailed"));
            return false;
        }
    };
    saveLocalRef.current = () => saveLocal();

    const chooseDirectory = async () => {
        try {
            let directory: ProjectDirectoryHandle | null = null;
            try {
                directory = await chooseProjectDirectory();
            } catch (error) {
                if (!(error instanceof Error) || error.message !== "directory-picker-unavailable") throw error;
                const selectedPath = await selectAgentDirectory("project");
                if (!selectedPath) return;
                projectDirectoryRef.current = null;
                setProjectDirectoryPath(selectedPath);
                setProjectDirectoryName(selectedPath.split(/[\\/]/).filter(Boolean).pop() || selectedPath);
                useEditorSessionStore.getState().setSession({ projectDirectoryHandle: null, projectDirectoryPath: selectedPath });
                message.success(t("editor.fileDialog.directorySelected", { name: selectedPath }));
                return;
            }
            if (!directory) return;
            projectDirectoryRef.current = directory;
            setProjectDirectoryPath("");
            setProjectDirectoryName(directory.name);
            useEditorSessionStore.getState().setSession({ projectDirectoryHandle: directory, projectDirectoryPath: "" });
            message.success(t("editor.fileDialog.directorySelected", { name: directory.name }));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("editor.fileDialog.directoryFailed"));
        }
    };

    const clearLocalCache = async () => {
        const confirmed = await ask(t("editor.attributes.clearCacheTitle"), t("editor.attributes.clearCacheContent"), t("editor.attributes.clearCache"));
        if (!confirmed) return;
        setClearingCache(true);
        try {
            const result = await clearAgentMediaCache();
            if (result.failed) {
                message.warning(t("editor.attributes.cacheClearPartial", { files: result.files, failed: result.failed }));
            } else {
                message.success(t("editor.attributes.cacheCleared", { files: result.files, size: formatBytes(result.bytes) }));
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("editor.attributes.cacheClearFailed"));
        } finally {
            setClearingCache(false);
        }
    };

    useEffect(() => {
        if (rightTab !== "cache") return;
        void getAgentMediaCacheConfig().then(setCacheDirectory).catch((error) => message.error(error instanceof Error ? error.message : t("editor.attributes.cacheDirectoryLoadFailed")));
    }, [rightTab, agentUrl, agentToken, message, t]);

    const chooseCacheDirectory = async () => {
        const selected = await selectAgentDirectory("project");
        if (selected) setCacheDirectory(selected);
    };

    const saveCacheDirectory = async (directory = cacheDirectory) => {
        setSavingCacheDirectory(true);
        try {
            const saved = await setAgentMediaCacheDirectory(directory.trim());
            setCacheDirectory(saved);
            message.success(t("editor.attributes.cacheDirectorySaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("editor.attributes.cacheDirectorySaveFailed"));
        } finally {
            setSavingCacheDirectory(false);
        }
    };

    const openLocalProject = async () => {
        if (saveState === "unsaved") {
            const confirmed = await ask(t("editor.project.unsavedTitle"), t("editor.project.unsavedContent"), t("editor.project.discard"));
            if (!confirmed) return;
        }
        try {
            const opened = await openProjectFile();
            if (!opened) return;
            const value = decodeProjectFile(opened.text);
            projectFileHandleRef.current = opened.handle;
            useEditorSessionStore.getState().setSession({ projectFileHandle: opened.handle });
            setProjectFileName(opened.name);
            applyLoadedProject(value);
            message.success(t("editor.project.opened"));
        } catch {
            message.error(t("editor.project.openFailed"));
        }
    };

    const changeDbSafely = async (value: string) => {
        if (value === db) return;
        if (saveState === "unsaved") {
            const confirmed = await ask(t("editor.project.unsavedTitle"), t("editor.project.unsavedContent"), t("editor.project.discard"));
            if (!confirmed) return;
        }
        setDb(value);
    };

    useEffect(() => {
        if (!sessionReadyRef.current || hydratingRef.current) return;
        useEditorSessionStore.getState().setSession({
            project,
            items,
            mediaGroups,
            timelines,
            activeTimelineId,
            notes,
            approvals,
            mode,
            currentId,
            filters,
            keyword,
            leftTab,
            saveState,
            timelineSpec: timelineSpec ?? restoredSpecRef.current,
            fileName: projectFileName,
            fps: editorFps,
            resolution: outputResolution,
        });
    }, [project, items, mediaGroups, timelines, activeTimelineId, notes, approvals, mode, currentId, filters, keyword, leftTab, saveState, timelineSpec, projectFileName, sessionSyncTick, editorFps, aspectRatio, outputResolution]);

    const syncTimelineSession = () => {
        if (!sessionReadyRef.current || hydratingRef.current) return;
        const player = playerRef.current;
        if (!player) return;
        useEditorSessionStore.getState().setSession({
            clips: player.getClips(),
            playhead: player.getPlayhead(),
            hiddenTracks: player.getHiddenTracks(),
            mutedTracks: player.getMutedTracks(),
            soloTracks: player.getSoloTracks(),
            lockedTracks: player.getLockedTracks(),
            fps: editorFps,
        });
    };

    useEffect(() => {
        const timer = window.setInterval(syncTimelineSession, 1000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        if (!sessionReady || !editorInbox.length) return;
        const incoming = editorInbox;
        useEditorSessionStore.getState().setSession({ inbox: [] });
        ensureLocalProject();
        ensureTimeline();
        const groupId = nanoid();
        let name = `画布提交_${batchStamp()}`;
        if (mediaGroups.some((group) => group.name === name)) name = `${name}_${String(Date.now()).slice(-3)}`;
        const incomingItems: ReviewItem[] = incoming.map((entry) => ({
            id: `canvas|${entry.id}`,
            kind: "file",
            db,
            eps: current?.eps || "",
            shot: entry.title,
            taskId: "",
            pipeline: "Canvas",
            name: entry.name,
            version: null,
            importKind: entry.kind,
            groupId,
            title: `${entry.title} · ${entry.name}`,
            url: entry.url,
            storageKey: entry.storageKey,
            proxyStorageKey: entry.proxyStorageKey,
            size: entry.bytes,
            mtime: entry.submittedAt,
        }));
        const group: MediaGroup = {
            id: groupId,
            name,
            source: "manual",
            projectDb: db,
            projectCode: projectCode || db,
            eps: current?.eps || "",
            createdAt: new Date().toISOString(),
            itemIds: incomingItems.map((item) => item.id),
        };
        setMediaGroups((previous) => [group, ...previous]);
        setItems((previous) => [...previous, ...incomingItems]);
        setCurrentId(incomingItems[0].id);
        showPool(group.id);
        message.success(t("editor.messages.canvasSubmitted", { n: incomingItems.length }));
    }, [sessionReady, editorInbox]);

    useEffect(() => {
        if (hydratingRef.current || restoringRef.current || !projectRef.current) return;
        dirtyRef.current = true;
        setSaveState("unsaved");
    }, [project?.id, project?.title, items, mediaGroups, notes, approvals, mode, currentId, timelineSpec, timelineRevision, timelines, activeTimelineId]);

    useEffect(() => {
        dirtyRef.current = saveState === "unsaved";
    }, [saveState]);

    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if (event.key !== "F5" && !((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r")) return;
            if (saveState !== "unsaved") return;
            event.preventDefault();
            setRefreshPromptOpen(true);
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, [saveState]);

    useEffect(() => {
        if (!preventPageZoom) return;
        const preventBrowserPageZoom = (event: WheelEvent) => {
            if (event.ctrlKey || event.metaKey) event.preventDefault();
        };
        const preventBrowserZoomKeys = (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey)) return;
            if (event.key === "+" || event.key === "=" || event.key === "-" || event.key === "0") event.preventDefault();
        };
        window.addEventListener("wheel", preventBrowserPageZoom, { passive: false });
        window.addEventListener("keydown", preventBrowserZoomKeys);
        return () => {
            window.removeEventListener("wheel", preventBrowserPageZoom);
            window.removeEventListener("keydown", preventBrowserZoomKeys);
        };
    }, [preventPageZoom]);

    const togglePreventPageZoom = () => {
        setPreventPageZoom((current) => {
            localStorage.setItem("infinite-canvas:editor:prevent-page-zoom", current ? "0" : "1");
            return !current;
        });
    };

    const refreshWithSave = async () => {
        const saved = await saveLocal();
        if (!saved) return;
        dirtyRef.current = false;
        window.location.reload();
    };

    const refreshWithoutSave = () => {
        dirtyRef.current = false;
        window.location.reload();
    };

    useEffect(() => {
        const handler = (event: BeforeUnloadEvent) => {
            if (!dirtyRef.current) return;
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", handler);
        return () => window.removeEventListener("beforeunload", handler);
    }, []);

    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if (!matchShortcut(event, shortcutKeys.save)) return;
            event.preventDefault();
            void saveLocalRef.current();
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, [shortcutKeys]);

    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if (isShortcutIgnoredTarget(event.target)) return;
            if (!matchShortcut(event, shortcutKeys.exportVideo)) return;
            if (!project || reframing || exportOpen) return;
            event.preventDefault();
            setExportOpen(true);
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, [project, reframing, exportOpen, shortcutKeys]);

    const forgetDeletedItems = (removed: Set<string>) => {
        if (removed.has(replaceItemId)) setReplaceItemId("");
        setCurrentId((previous) => (removed.has(previous) ? "" : previous));
    };

    const deleteItem = async (item: ReviewItem) => {
        const confirmed = await ask(t("editor.media.deleteTitle"), t("editor.media.deleteItemContent", { name: item.title }), t("editor.media.delete"));
        if (!confirmed) return;
        setItems((previous) => previous.filter((entry) => entry.id !== item.id));
        setMediaGroups((previous) => previous.map((group) => (group.itemIds.includes(item.id) ? { ...group, itemIds: group.itemIds.filter((id) => id !== item.id) } : group)));
        forgetDeletedItems(new Set([item.id]));
    };

    const renameItem = (item: ReviewItem, title: string) => {
        const next = title.trim();
        if (!next || next === item.title) return;
        setItems((previous) => previous.map((entry) => (entry.id === item.id ? { ...entry, title: next } : entry)));
    };

    const deleteGroup = async (group: MediaGroup) => {
        const ids = new Set([...group.itemIds, ...items.filter((item) => item.groupId === group.id).map((item) => item.id)]);
        const confirmed = await ask(t("editor.media.deleteTitle"), t("editor.media.deleteBatchContent", { name: group.name, n: ids.size }), t("editor.media.delete"));
        if (!confirmed) return;
        setMediaGroups((previous) => previous.filter((entry) => entry.id !== group.id));
        setItems((previous) => previous.filter((item) => !ids.has(item.id)));
        forgetDeletedItems(ids);
    };

    const copyGroup = (group: MediaGroup) => {
        const groupId = nanoid();
        let name = `${group.name}_${t("editor.media.copySuffix")}`;
        if (mediaGroups.some((entry) => entry.name === name)) name = `${name}_${String(Date.now()).slice(-3)}`;
        const copied = group.itemIds
            .map((id) => items.find((item) => item.id === id))
            .filter((item): item is ReviewItem => Boolean(item))
            .map((item) => ({ ...item, id: `${item.id}|copy-${groupId}`, groupId }));
        const groupCopy: MediaGroup = { ...group, id: groupId, name, source: "manual", createdAt: new Date().toISOString(), track: undefined, itemIds: copied.map((item) => item.id) };
        setMediaGroups((previous) => [groupCopy, ...previous]);
        setItems((previous) => [...previous, ...copied]);
        message.success(t("editor.media.copied", { n: copied.length }));
    };

    const exportFcpXml = async () => {
        const clips = playerRef.current?.getClips() ?? [];
        if (!clips.length) {
            message.info(t("editor.rough.exportEmpty"));
            return;
        }
        const timelineName = timelines.find((timeline) => timeline.id === activeTimelineId)?.name || t("editor.project.untitled");
        const xml = buildFcpXml({ name: timelineName, clips, items, fps: editorFps, resolution: outputResolution });
        try {
            const saved = await saveXmlFile(xml, `${timelineName.replace(/[\\/:*?"<>|]/g, "_")}.xml`);
            if (!saved) return;
        } catch {
            message.error(t("editor.rough.exportFailed"));
            return;
        }
        const sourcePaths = new Map(items.map((item) => [item.id, item.sourcePath]));
        const offline = clips.filter((clip) => !clip.sourcePath && !sourcePaths.get(clip.itemId)).length;
        if (offline) message.warning(t("editor.rough.exportOffline", { n: offline }));
        else message.success(t("editor.rough.exported"));
    };

    const importFcpXml = async () => {
        let file: File | null;
        try {
            file = await openXmlFile();
        } catch {
            message.error(t("editor.local.xmlImportFailed"));
            return;
        }
        if (!file) return;
        try {
            const parsed = parseFcpXml(await file.text(), editorFps);
            if (!parsed.sequences.length) {
                message.error(t("editor.local.xmlEmpty"));
                return;
            }
            ensureLocalProject();
            const groupId = nanoid();
            const itemByKey = new Map<string, ReviewItem>();
            const importedItems: ReviewItem[] = [];
            for (const entry of parsed.files) {
                const item: ReviewItem = {
                    id: `xml|${nanoid()}`,
                    kind: "file",
                    db,
                    eps: current?.eps || "",
                    shot: entry.name.replace(/\.[^.]+$/, ""),
                    taskId: "",
                    pipeline: "XML",
                    name: entry.name,
                    version: null,
                    importKind: entry.importKind,
                    groupId,
                    title: entry.name,
                    sourcePath: entry.sourcePath,
                };
                itemByKey.set(entry.key, item);
                importedItems.push(item);
            }
            const nameCount = new Map<string, number>();
            const importedTimelines: EditorTimeline[] = [];
            for (const sequence of parsed.sequences) {
                const base = sequence.name.trim() || t("editor.local.xmlTimeline");
                const count = (nameCount.get(base) || 0) + 1;
                nameCount.set(base, count);
                let name = count === 1 ? base : `${base} (${count})`;
                if (timelines.some((timeline) => timeline.name === name)) name = `${name}_${String(Date.now()).slice(-3)}`;
                importedTimelines.push({
                    id: nanoid(),
                    name,
                    playhead: 0,
                    clips: sequence.clips.map((clip) => ({
                        id: nanoid(),
                        itemId: itemByKey.get(clip.fileKey)?.id || "",
                        track: clip.track,
                        start: clip.start,
                        duration: clip.duration,
                        inPoint: clip.inPoint,
                        label: clip.label,
                        linkId: clip.linkId,
                    })),
                });
            }
            let groupName = `${importedTimelines[0].name}_XML_${batchStamp()}`;
            if (mediaGroups.some((group) => group.name === groupName)) groupName = `${groupName}_${String(Date.now()).slice(-3)}`;
            const group: MediaGroup = {
                id: groupId,
                name: groupName,
                source: "manual",
                projectDb: db,
                projectCode: projectCode || db,
                eps: current?.eps || "",
                createdAt: new Date().toISOString(),
                itemIds: importedItems.map((item) => item.id),
            };
            setMediaGroups((previous) => [group, ...previous]);
            setItems((previous) => [...previous, ...importedItems]);
            setTimelines((previous) => [...previous, ...importedTimelines]);
            setActiveTimelineId(importedTimelines[0].id);
            playerRef.current?.setState(importedTimelines[0].clips, 0);
            setSelectedClip(null);
            setTimelineSpec(null);
            setTimelineRevision((value) => value + 1);
            setMode("rough");
            message.success(t("editor.local.xmlImported", { n: importedTimelines.length }));
            if (parsed.skipped) message.warning(t("editor.local.xmlSkipped", { n: parsed.skipped }));
        } catch {
            message.error(t("editor.local.xmlImportFailed"));
        }
    };

    const buildEditorAgentState = (): Record<string, unknown> => {
        const player = playerRef.current;
        const clips = player?.getClips() ?? [];
        const itemById = new Map(items.map((item) => [item.id, item]));
        const inOut = player?.getInOut() ?? { in: null, out: null };
        return {
            project: project?.title || null,
            timeline: timelines.find((timeline) => timeline.id === activeTimelineId)?.name || null,
            mode,
            fps: editorFps,
            playhead: (player?.getPlayhead() ?? 0) / editorFps,
            inPoint: inOut.in === null ? null : inOut.in / editorFps,
            outPoint: inOut.out === null ? null : inOut.out / editorFps,
            clips: clips.map((clip) => ({
                id: clip.id,
                itemId: clip.itemId,
                title: itemById.get(clip.itemId)?.title || clip.label || clip.itemId,
                shot: itemById.get(clip.itemId)?.shot || "",
                track: clip.track,
                start: clip.start / editorFps,
                duration: clip.duration / editorFps,
                inPoint: clip.inPoint / editorFps,
            })),
            selection: player?.getSelection() ?? [],
            mediaPool: {
                count: items.length,
                groups: mediaGroups.length,
                items: items.map((item) => ({
                    id: item.id,
                    title: item.title,
                    shot: item.shot,
                    kind: item.kind,
                    importKind: item.importKind,
                    groupId: item.groupId || "",
                })),
            },
            capabilities: ["state", "get_frame", "seek", "select", "insert_gap", "select_clips", "move_clip", "trim_clip", "split", "delete_clips", "insert_media", "undo", "redo", "set_in_out", "clear_in_out"],
        };
    };
    const editorAgentStateRef = useRef(buildEditorAgentState);
    editorAgentStateRef.current = buildEditorAgentState;

    const executeEditorCommand = async (command: EditorAgentCommand) => {
        const player = playerRef.current;
        if (!player) throw new Error("剪辑台尚未就绪");
        return executeEditorAgentCommand(command, player, editorFps);
    };
    const executeEditorAgentCommandRef = useRef(executeEditorCommand);
    executeEditorAgentCommandRef.current = executeEditorCommand;

    useEffect(() => {
        if (!agentUrl || !agentToken) return;
        const sessionId = nanoid();
        let stopped = false;
        let registered = false;
        let timer = 0;
        const tick = async () => {
            try {
                if (!registered) {
                    const state = editorAgentStateRef.current();
                    await registerEditorAgent(sessionId, { project: state.project, timeline: state.timeline, clips: (state.clips as unknown[]).length }, [
                        "state",
                        "seek",
                        "select",
                        "insert_gap",
                        "select_clips",
                        "move_clip",
                        "trim_clip",
                        "split",
                        "delete_clips",
                        "insert_media",
                        "undo",
                        "redo",
                        "set_in_out",
                        "clear_in_out",
                    ]);
                    registered = true;
                }
                const result = await fetchEditorAgentCommands(sessionId);
                for (const command of result.commands || []) {
                    if (stopped) return;
                    try {
                        const value = await executeEditorAgentCommandRef.current(command);
                        await completeEditorAgentCommand(sessionId, command.id, true, value);
                    } catch (error) {
                        await completeEditorAgentCommand(sessionId, command.id, false, undefined, error instanceof Error ? error.message : "执行失败");
                    }
                }
                await heartbeatEditorAgent(sessionId);
                await updateEditorAgentState(sessionId, editorAgentStateRef.current());
            } catch {
                registered = false;
            }
            if (!stopped) timer = window.setTimeout(tick, 700);
        };
        void tick();
        return () => {
            stopped = true;
            window.clearTimeout(timer);
            if (registered) void unregisterEditorAgent(sessionId).catch(() => undefined);
        };
    }, [agentUrl, agentToken]);

    const beginSidebarResize = (event: ReactPointerEvent<HTMLDivElement>) => {
        event.preventDefault();
        const startX = event.clientX;
        const startWidth = sidebarWidth;
        let width = startWidth;
        const move = (moveEvent: PointerEvent) => {
            width = Math.min(440, Math.max(180, startWidth + moveEvent.clientX - startX));
            setSidebarWidth(width);
        };
        const up = () => {
            localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
            document.body.style.cursor = "";
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
        };
        document.body.style.cursor = "col-resize";
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    };

    const toggleSidebar = () => {
        setSidebarOpen((value) => {
            const next = !value;
            localStorage.setItem(SIDEBAR_OPEN_KEY, next ? "1" : "0");
            return next;
        });
    };

    const header = (
        <header className="editor-header editor-project-header">
            <div className="editor-project-identity">
                <div className="editor-project-icon">
                    <MonitorPlay className="size-4" />
                </div>
                <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                        <h1 className="truncate text-sm font-semibold">{project?.title || t("editor.title")}</h1>
                        <span className={cn("editor-save-state", `editor-save-state-${saveState}`)}>
                            {saveState === "saved" ? t("editor.header.saved") : saveState === "unsaved" ? t("editor.header.unsaved") : saveState === "error" ? t("editor.header.saveFailed") : t("editor.header.local")}
                        </span>
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-2 text-[11px] text-[var(--editor-text-faint)]">
                        <span className="truncate">{activeTimeline?.name || t("editor.local.newTimeline")}</span>
                        {current ? (
                            <>
                                <span>·</span>
                                <span className="truncate">
                                    {current.eps} / {current.shot} / {current.title}
                                </span>
                            </>
                        ) : null}
                    </div>
                </div>
                {current ? (
                    <span className={cn("editor-status-pill ml-1", currentApproval === "approved" ? "editor-status-pill-approved" : "editor-status-pill-pending")}>
                        {currentApproval === "approved" ? t("editor.header.approved") : t("editor.header.pending")}
                    </span>
                ) : null}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
                <div className="editor-mode-switch">
                    <button type="button" className={cn(mode === "rough" && "is-active")} onClick={() => setMode("rough")}>
                        {t("editor.modes.rough")}
                    </button>
                    <button type="button" className={cn(mode === "color" && "is-active")} onClick={() => setMode("color")}>
                        {t("editor.modes.color")}
                    </button>
                    <button type="button" className={cn(mode === "review" && "is-active")} onClick={() => setMode("review")}>
                        {t("editor.modes.review")}
                    </button>
                </div>
                {mode === "color" ? (
                    <button
                        type="button"
                        className="editor-header-button"
                        title={t(timelineHidden ? "editor.showTimeline" : "editor.hideTimeline")}
                        onClick={() => setTimelineHidden((hidden) => !hidden)}
                    >
                        {timelineHidden ? <PanelBottomOpen className="size-3.5" /> : <PanelBottomClose className="size-3.5" />}
                        {t(timelineHidden ? "editor.showTimeline" : "editor.hideTimeline")}
                    </button>
                ) : null}
                <button type="button" className="editor-header-button editor-header-button-primary" disabled={!project || reframing} title={reframing ? t("editor.inspector.reframeHint") : undefined} onClick={() => setExportOpen(true)}>
                    <Download className="size-3.5" /> {t("editor.exportVideo.button")}
                </button>
                <button type="button" className="editor-header-button" title={t("editor.shortcuts.title")} onClick={() => setShortcutSettingsOpen(true)}>
                    <Keyboard className="size-3.5" /> {t("editor.shortcuts.button")}
                </button>
                <button type="button" className="editor-header-button" disabled={!current} onClick={() => setSubmitOpen(true)}>
                    {t("editor.header.submit")}
                </button>
                <input
                    ref={captionFileRef}
                    className="hidden"
                    type="file"
                    accept=".srt,.vtt,text/vtt,application/x-subrip"
                    onChange={async (event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void importCaptions(file);
                    }}
                />
                <input ref={captionImageRef} type="file" hidden accept="image/png,image/webp" onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void uploadCaptionImage(file);
                }} />
                <button type="button" className="editor-header-button" onClick={() => captionFileRef.current?.click()}>{t("editor.captions.import")}</button>
                <button type="button" className="editor-header-button" disabled={!laneText.length} onClick={() => exportCaptions("srt")}>{t("editor.captions.exportSrt")} · {captionTrack.id}</button>
                <button type="button" className="editor-header-button" disabled={!laneText.length} onClick={() => exportCaptions("vtt")}>{t("editor.captions.exportVtt")} · {captionTrack.id}</button>
                {session.data?.loggedIn ? (
                    <Button
                        type="text"
                        shape="circle"
                        className="!h-8 !w-8 !min-w-8"
                        icon={<RefreshCw className="size-4" />}
                        title={t("editor.refresh")}
                        loading={projects.isFetching || facets.isFetching}
                        onClick={() => {
                            void projects.refetch();
                            void facets.refetch();
                        }}
                    />
                ) : null}
            </div>
        </header>
    );

    if (session.isLoading) {
        return (
            <main className="editor-workspace flex h-full flex-col overflow-hidden">
                {header}
                <div className="flex flex-1 items-center justify-center">
                    <Spin />
                </div>
            </main>
        );
    }

    return (
        <main className="editor-workspace flex h-full flex-col overflow-hidden">
            {header}
            <div className="flex min-h-0 flex-1">
                <aside className={cn("editor-panel relative shrink-0 flex-col border-r", sidebarOpen ? "flex" : "hidden")} style={{ width: sidebarWidth }}>
                    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-stone-200 px-1 dark:border-stone-800">
                        <button
                            type="button"
                            className={cn(
                                "min-w-0 flex-1 truncate rounded px-1 py-1 text-[11px]",
                                leftTab === "cgtw" ? "bg-stone-100 font-medium text-stone-950 dark:bg-stone-800 dark:text-stone-100" : "text-stone-500 hover:bg-black/5 dark:hover:bg-white/10",
                            )}
                            onClick={() => setLeftTab("cgtw")}
                        >
                            {t("editor.tabs.cgtw")}
                        </button>
                        <button
                            type="button"
                            className={cn(
                                "min-w-0 flex-1 truncate rounded px-1 py-1 text-[11px]",
                                leftTab === "local" ? "bg-stone-100 font-medium text-stone-950 dark:bg-stone-800 dark:text-stone-100" : "text-stone-500 hover:bg-black/5 dark:hover:bg-white/10",
                            )}
                            onClick={() => setLeftTab("local")}
                        >
                            {t("editor.tabs.local")}
                        </button>
                    </div>
                    {leftTab === "cgtw" ? (
                        !session.data?.loggedIn ? (
                            <CgtwConnect compact session={session.data} error={session.error as Error | null} />
                        ) : (
                            <div className="flex min-h-0 flex-1 flex-col">
                                <div className="grid grid-cols-2 gap-1.5 border-b border-stone-200 p-2 dark:border-stone-800">
                                    <Select
                                        className="col-span-2"
                                        value={db || undefined}
                                        placeholder={t("editor.projectPlaceholder")}
                                        showSearch
                                        optionFilterProp="label"
                                        loading={projects.isLoading}
                                        options={(projects.data ?? []).map((project) => ({ value: project.db, label: `${project.code} ${project.name}` }))}
                                        onChange={(value) => void changeDbSafely(value)}
                                    />
                                    <Select
                                        size="small"
                                        allowClear
                                        showSearch
                                        optionFilterProp="label"
                                        placeholder={t("editor.filters.episode")}
                                        value={filters.eps || undefined}
                                        options={episodes.map((value) => ({ value, label: value }))}
                                        onChange={(value) => setFilters((previous) => ({ ...previous, eps: value || "" }))}
                                    />
                                    <Select
                                        size="small"
                                        allowClear
                                        placeholder={t("editor.filters.pipeline")}
                                        value={filters.pipeline || undefined}
                                        options={(facets.data?.pipelines ?? []).map((value) => ({ value, label: value }))}
                                        onChange={(value) => setFilters((previous) => ({ ...previous, pipeline: value || "" }))}
                                    />
                                    <Select
                                        className="col-span-2"
                                        size="small"
                                        allowClear
                                        placeholder={t("editor.filters.status")}
                                        value={filters.status || undefined}
                                        options={(facets.data?.statuses ?? []).map((value) => ({ value, label: value }))}
                                        onChange={(value) => setFilters((previous) => ({ ...previous, status: value || "" }))}
                                    />
                                    <Input className="col-span-2" size="small" allowClear value={keyword} placeholder={t("editor.filters.search")} onChange={(event) => setKeyword(event.target.value)} />
                                    <Segmented
                                        className="col-span-2"
                                        block
                                        size="small"
                                        value={filters.mine ? "mine" : "all"}
                                        options={[
                                            { value: "mine", label: t("editor.filters.mine") },
                                            { value: "all", label: t("editor.filters.all") },
                                        ]}
                                        onChange={(value) => setFilters((previous) => ({ ...previous, mine: value === "mine" }))}
                                    />
                                    {filters.eps || filters.pipeline || filters.status || filters.q || filters.mine ? (
                                        <button type="button" className="col-span-2 text-left text-[10px] text-stone-400 hover:text-stone-600 dark:hover:text-stone-200" onClick={resetFilters}>
                                            {t("editor.filters.clear")}
                                        </button>
                                    ) : null}
                                </div>
                                {importing && !importing.taskId ? (
                                    <div className="border-y border-stone-200 px-3 py-2 dark:border-stone-800">
                                        <Progress percent={Math.round((importing.done / Math.max(1, importing.total)) * 100)} size="small" showInfo={false} />
                                        <div className="text-[11px] text-stone-400">{t("editor.scan", { eps: importing.eps, done: importing.done, total: importing.total })}</div>
                                    </div>
                                ) : null}
                                <div className="min-h-0 flex-1 overflow-auto py-1">
                                    {hasShotFilters ? (
                                        filteredTasks.isLoading ? (
                                            <div className="flex justify-center p-6">
                                                <Spin size="small" />
                                            </div>
                                        ) : filteredTasks.isError ? (
                                            <div className="p-3 text-xs text-red-500">{filteredTasks.error.message}</div>
                                        ) : filteredEpisodeGroups.length ? (
                                            filteredEpisodeGroups.map(({ eps, tasks }) => {
                                                const shots = groupByShot(tasks);
                                                return (
                                                    <div key={eps} className="border-b border-stone-100 dark:border-stone-800/60">
                                                        <div className="flex items-center gap-1 px-2 py-1.5 text-xs">
                                                            <span className="size-6 shrink-0" />
                                                            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => void importEpisode(eps, tasks)} title={t("editor.importEpisodeTitle")}>
                                                                <span className="font-medium">{eps}</span>
                                                                <span className="ml-1 text-stone-400">{t("editor.filters.matchedShots", { n: shots.length })}</span>
                                                            </button>
                                                            <Button
                                                                size="small"
                                                                type="text"
                                                                disabled={!!importing}
                                                                loading={importing?.eps === eps && !importing.taskId}
                                                                onClick={(event) => {
                                                                    event.stopPropagation();
                                                                    void importEpisode(eps, tasks);
                                                                }}
                                                            >
                                                                {t("editor.importAction")}
                                                            </Button>
                                                        </div>
                                                        <div className="pb-1">{shots.map((group) => renderShotRow(eps, group))}</div>
                                                    </div>
                                                );
                                            })
                                        ) : (
                                            <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("editor.filters.empty")} />
                                        )
                                    ) : facets.isLoading ? (
                                        <div className="flex justify-center p-6">
                                            <Spin size="small" />
                                        </div>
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
                                                        <button
                                                            type="button"
                                                            className="grid size-6 shrink-0 place-items-center rounded text-stone-400 hover:bg-black/5 dark:hover:bg-white/10"
                                                            onClick={() => toggleEpisode(eps)}
                                                            aria-label={t("editor.expandEpisode")}
                                                        >
                                                            {state?.expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                                                        </button>
                                                        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => void importEpisode(eps)} title={t("editor.importEpisodeTitle")}>
                                                            <span className="font-medium">{eps}</span>
                                                            <span className="ml-1 text-stone-400">{state?.loading ? t("editor.loading") : state?.tasks ? t("editor.shotCount", { n: shots.length }) : ""}</span>
                                                            {counts ? <span className="ml-1 text-stone-400">· {t("editor.withMedia", { n: Object.values(counts).filter((value) => value > 0).length })}</span> : null}
                                                        </button>
                                                        <Button
                                                            size="small"
                                                            type="text"
                                                            disabled={!!importing}
                                                            loading={importing?.eps === eps && !importing.taskId}
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                void importEpisode(eps);
                                                            }}
                                                        >
                                                            {t("editor.importAction")}
                                                        </Button>
                                                    </div>
                                                    {state?.expanded ? (
                                                        state.loading ? (
                                                            <div className="flex justify-center py-2">
                                                                <Spin size="small" />
                                                            </div>
                                                        ) : shots.length ? (
                                                            <div className="pb-1">{shots.map((group) => renderShotRow(eps, group, counts))}</div>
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
                        )
                    ) : (
                        <div className="flex min-h-0 flex-1 flex-col">
                            <div className="flex h-8 shrink-0 items-center gap-2 border-b border-stone-200 px-3 text-xs text-stone-500 dark:border-stone-800">
                                <FolderOpen className="size-3.5" /> {t("editor.local.project")}
                            </div>
                            <div className="min-h-0 flex-1 overflow-auto p-2">
                                <div className="mb-2 flex items-center gap-1 text-[11px] text-stone-400">
                                    <span className="min-w-0 flex-1 truncate" title={project?.title || t("editor.project.untitled")}>
                                        {project?.title || t("editor.project.untitled")}
                                    </span>
                                    {project ? (
                                        <button
                                            type="button"
                                            className="shrink-0 rounded p-0.5 text-stone-400 hover:bg-black/5 hover:text-stone-700 dark:hover:bg-white/10 dark:hover:text-stone-200"
                                            title={t("editor.project.rename")}
                                            onClick={startRenameProject}
                                        >
                                            <Pencil className="size-3.5" />
                                        </button>
                                    ) : null}
                                </div>
                                <button
                                    type="button"
                                    className="mb-2 flex w-full items-center justify-center gap-1 rounded border border-dashed border-stone-300 px-2 py-1.5 text-[11px] text-stone-500 hover:bg-black/5 dark:border-stone-700 dark:hover:bg-white/10"
                                    onClick={createTimeline}
                                >
                                    <Plus className="size-3.5" /> {t("editor.local.newTimeline")}
                                </button>
                                <button
                                    type="button"
                                    className="mb-2 flex w-full items-center justify-center gap-1 rounded border border-dashed border-stone-300 px-2 py-1.5 text-[11px] text-stone-500 hover:bg-black/5 dark:border-stone-700 dark:hover:bg-white/10"
                                    onClick={() => setFileDialogOpen(true)}
                                >
                                    <Save className="size-3.5" /> {t("editor.fileDialog.title")}
                                </button>
                                <div className="space-y-0.5">
                                    {timelines.map((timeline) => (
                                        <div
                                            key={timeline.id}
                                            className={cn(
                                                "flex items-center gap-0.5 rounded px-1 py-1 text-xs",
                                                timeline.id === activeTimelineId ? "bg-amber-500/10 text-stone-800 dark:text-stone-100" : "text-stone-500 hover:bg-black/5 dark:hover:bg-white/10",
                                            )}
                                        >
                                            <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 px-1 text-left" onClick={() => switchTimeline(timeline.id)} onDoubleClick={() => startRenameTimeline(timeline)}>
                                                <span className={cn("size-1.5 shrink-0 rounded-full", timeline.id === activeTimelineId ? "bg-amber-500" : "bg-stone-300 dark:bg-stone-600")} />
                                                <span className="min-w-0 flex-1 truncate">{timeline.name}</span>
                                            </button>
                                            <button
                                                type="button"
                                                className="shrink-0 rounded p-0.5 text-stone-400 hover:bg-black/5 hover:text-stone-700 dark:hover:bg-white/10 dark:hover:text-stone-200"
                                                title={t("editor.local.rename")}
                                                onClick={() => startRenameTimeline(timeline)}
                                            >
                                                <Pencil className="size-3.5" />
                                            </button>
                                            <button
                                                type="button"
                                                className="shrink-0 rounded p-0.5 text-stone-400 hover:bg-black/5 hover:text-stone-700 dark:hover:bg-white/10 dark:hover:text-stone-200"
                                                title={t("editor.local.duplicate")}
                                                onClick={() => duplicateTimeline(timeline)}
                                            >
                                                <Copy className="size-3.5" />
                                            </button>
                                            <button type="button" className="shrink-0 rounded p-0.5 text-stone-400 hover:bg-black/5 hover:text-red-500 dark:hover:bg-white/10" title={t("editor.local.delete")} onClick={() => void deleteTimeline(timeline)}>
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                                {!timelines.length ? <div className="mt-2 text-[11px] text-stone-400">{t("editor.local.noTimeline")}</div> : null}
                                <div className="mt-3 border-t border-stone-200 pt-2 text-[10px] leading-4 text-stone-400 dark:border-stone-800">{t("editor.local.hint")}</div>
                            </div>
                        </div>
                    )}
                    <button
                        type="button"
                        className="absolute top-1/2 -right-3 z-10 grid size-6 -translate-y-1/2 place-items-center rounded-full border border-stone-200 bg-background text-stone-500 shadow-sm hover:text-stone-900 dark:border-stone-700 dark:hover:text-stone-100"
                        title={t("editor.sidebar.toggle")}
                        onClick={toggleSidebar}
                    >
                        <PanelLeftClose className="size-3.5" />
                    </button>
                </aside>
                {sidebarOpen ? <div className="w-1 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-amber-500/40" title={t("editor.sidebar.resize")} onPointerDown={beginSidebarResize} /> : null}
                {sidebarOpen ? null : (
                    <button
                        type="button"
                        className="flex w-6 shrink-0 flex-col items-center justify-center border-r border-stone-200 text-stone-400 hover:text-stone-800 dark:border-stone-800 dark:hover:text-stone-100"
                        title={t("editor.sidebar.toggle")}
                        onClick={toggleSidebar}
                    >
                        <PanelLeftOpen className="size-4" />
                    </button>
                )}

                <section className="flex min-w-0 flex-1 flex-col">
                    <RoughCut
                        ref={playerRef}
                        onReframingChange={setReframing}
                        monitor={monitor}
                        onMonitorChange={setMonitor}
                        monitorHidden={monitorHidden}
                        onToggleMonitor={() => setMonitorHidden((hidden) => !hidden)}
                        mediaPool={
                            <MediaPool key={JSON.stringify([project?.id, poolRevision])} initialFolder={poolFolder} items={items} groups={mediaGroups} currentId={currentId} latestSet={latestSet}
                                uploadingId={uploadingId} onSelect={setCurrentId} onPreview={() => setMonitor("source")}
                                onImport={() => setManualOpen(true)} copyGroup={copyGroup} deleteGroup={deleteGroup}
                                deleteItem={deleteItem} renameItem={renameItem} uploadFor={uploadFor} />
                        }
                        mode={mode}
                        timelineHidden={mode === "color" && timelineHidden}
                        preventPageZoom={preventPageZoom}
                        onTogglePreventPageZoom={togglePreventPageZoom}
                        fps={editorFps}
                        aspectRatio={aspectRatio}
                        items={items}
                        selectedItemId={currentId}
                        active
                        timelineSpec={timelineSpec}
                        trackLabels={trackLabels}
                        onSelectItem={setCurrentId}
                        onActiveItemChange={setCurrentId}
                        onClipsChange={() => {
                            setTimelineRevision((value) => value + 1);
                            syncTimelineSession();
                        }}
                        onRequestReplace={setReplaceItemId}
                        onSelectClip={setSelectedClip}
                        captions={captions}
                        captionTracks={captionTracks}
                        captionTrack={captionTrack}
                        captionId={selectedCaption?.id}
                        onSelectCaption={selectCaption}
                        onCaptionChange={applyCaptions}
                        onSelectLane={selectLane}
                        onRemoveLane={removeCaptionTrack}
                        onAddCaption={addCaption}
                        onAddLane={addCaptionTrack}
                        onAddImage={() => chooseCaptionImage()}
                        onImportCaptions={() => captionFileRef.current?.click()}
                        onExportXml={() => void exportFcpXml()}
                    />
                </section>

                {attributesOpen && !(mode === "color" && timelineHidden) ? (
                    <aside className="editor-panel relative flex w-80 shrink-0 flex-col border-l">
                        {mode !== "color" ? (
                            <>
                                <div className="editor-inspector-tabs">
                                    {(
                                        [
                                            ["attributes", t("editor.attributes.tabsAttributes")],
                                            ["notes", t("editor.notes")],
                                            ["versions", t("editor.versions.tab")],
                                            ["captions", t("editor.captions.title")],
                                            ["cache", t("editor.attributes.tabsCache")],
                                        ] as const
                                    ).map(([tab, label]) => (
                                        <button key={tab} type="button" className={cn("editor-inspector-tab", rightTab === tab && "is-active")} onClick={() => setRightTab(tab)}>
                                            {label}
                                        </button>
                                    ))}
                                    {rightTab === "notes" ? <span className="text-[10px] text-stone-400">{currentNotes.length}</span> : null}
                                </div>
                            </>
                        ) : null}
                        <div className="min-h-0 flex-1 overflow-auto">
                            {mode === "color" ? (
                                <ColorGradeInspector
                                    clip={selectedClip}
                                    onChange={(colorGrade) => {
                                        if (!selectedClip) return;
                                        playerRef.current?.updateClip(selectedClip.id, { colorGrade });
                                        setSelectedClip((current) => (current ? { ...current, colorGrade } : current));
                                    }}
                                />
                            ) : rightTab === "captions" ? (
                                <CaptionInspector
                                    caption={selectedCaption}
                                    track={captionTrack}
                                    image={selectedCaption?.imageId ? items.find((item) => item.id === selectedCaption.imageId) : undefined}
                                    onReplace={() => chooseCaptionImage(selectedCaption?.id)}
                                    onChange={(patch) => {
                                        if (!selectedCaption || captionTrack.locked) return;
                                        editCaptions(captions.map((item) => item.id === selectedCaption.id ? { ...item, ...patch } : item), undefined, selectedCaption.id + ":" + Object.keys(patch)[0]);
                                    }}
                                    onStyleChange={(style) => {
                                        if (captionTrack.locked) return;
                                        editCaptions(selectedCaption ? captions.map((block) => captionTrackId(block) === captionTrack.id && !block.imageId ? { ...block, style: undefined } : block) : captions,
                                            captionTracks.map((track) => track.id === captionTrack.id ? { ...track, style } : track), "style:" + captionTrack.id);
                                    }}
                                />
                            ) : rightTab === "attributes" ? (
                                <AttributesInspector
                                    item={selectedClip ? detailItem : null}
                                    frameRateError={probeError?.item === detailItem ? probeError.message : undefined}
                                    onRetryProbe={() => setProbeRetry((value) => value + 1)}
                                    clip={selectedClip}
                                    project={{
                                        title: project?.title || t("editor.project.untitled"),
                                        fps: editorFps,
                                        aspectRatio,
                                        resolution: outputResolution,
                                        tracks: (["V1", "V2", "V3", "A1", "A2"] as TimelineTrack["id"][]).map((id) => ({ id, kind: isAudioTrackId(id) ? "audio" : "video", visible: true })),
                                    }}
                                    timeline={activeTimeline}
                                    approval={detailApproval}
                                    onFpsChange={(fps) => {
                                        if (!Number.isFinite(fps) || fps <= 0 || fps === editorFps) return;
                                        setTimelines((previous) => previous.map((timeline) => ({ ...timeline, captions: timeline.captions?.map((block) => {
                                            const start = Math.round(block.start * fps / editorFps);
                                            return { ...block, start, end: Math.max(start + 1, Math.round(block.end * fps / editorFps)) };
                                        }) })));
                                        playerRef.current?.resampleFps(editorFps, fps);
                                        setEditorFps(fps);
                                        setSaveState("unsaved");
                                    }}
                                    onSequenceChange={(patch) => {
                                        setOutputResolution(sequenceResolution(patch.aspectRatio ?? aspectRatio, patch.resolution ?? outputResolution));
                                        setSaveState("unsaved");
                                    }}
                                    onUpdateClip={(patch) => {
                                        if (!selectedClip) return;
                                        playerRef.current?.updateClip(selectedClip.id, patch);
                                    }}
                                    onDetachAudio={() => {
                                        if (!selectedClip) return;
                                        playerRef.current?.detachAudio(selectedClip.id);
                                    }}
                                />
                            ) : rightTab === "versions" ? (
                                <ShotVersions
                                    item={detailItem}
                                    onPick={(version) => {
                                        if (detailItem) void importShotVersion(detailItem, version, "pool");
                                    }}
                                />
                            ) : rightTab === "notes" ? (
                                <div className="space-y-2">
                                    <div className="text-[11px] text-stone-400">{current ? t("editor.noteAt", { title: current.title }) : t("editor.selectVersion")}</div>
                                    <Input.TextArea rows={3} value={noteText} onChange={(event) => setNoteText(event.target.value)} placeholder={t("editor.notePlaceholder")} disabled={!current} />
                                    <Button size="small" type="primary" disabled={!current || !noteText.trim()} onClick={addNote}>
                                        {t("editor.addNote")}
                                    </Button>
                                    <div className="space-y-1">
                                        {currentNotes.length ? (
                                            currentNotes.map((note) => (
                                                <button
                                                    key={note.id}
                                                    type="button"
                                                    className="w-full rounded border border-stone-200 px-2 py-1 text-left text-xs hover:bg-black/5 dark:border-stone-800 dark:hover:bg-white/5"
                                                    onClick={() => playerRef.current?.seekSeconds(note.time)}
                                                >
                                                    <span className="mr-2 font-mono text-[10px] text-amber-600 dark:text-amber-400">{formatTimecode(note.time)}</span>
                                                    {note.text}
                                                </button>
                                            ))
                                        ) : (
                                            <div className="text-xs text-stone-400">{t("editor.noNotes")}</div>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <div className="space-y-3 text-xs text-stone-500">
                                    <div className="font-medium text-stone-700 dark:text-stone-200">{t("editor.attributes.cacheTitle")}</div>
                                    <div className="leading-5">{t("editor.attributes.cacheHint")}</div>
                                    <div className="space-y-1.5">
                                        <div className="font-medium text-stone-600 dark:text-stone-300">{t("editor.attributes.cacheDirectory")}</div>
                                        <Input
                                            size="small"
                                            value={cacheDirectory}
                                            placeholder={t("editor.attributes.cacheDirectoryPlaceholder")}
                                            onChange={(event) => setCacheDirectory(event.target.value)}
                                        />
                                        <div className="flex gap-1.5">
                                            <Button size="small" icon={<FolderOpen className="size-3.5" />} onClick={() => void chooseCacheDirectory()}>
                                                {t("editor.attributes.browseCacheDirectory")}
                                            </Button>
                                            <Button size="small" type="primary" loading={savingCacheDirectory} onClick={() => void saveCacheDirectory()}>
                                                {t("editor.attributes.saveCacheDirectory")}
                                            </Button>
                                            <Button size="small" onClick={() => void saveCacheDirectory("")}>
                                                {t("editor.attributes.defaultCacheDirectory")}
                                            </Button>
                                        </div>
                                    </div>
                                    <Button size="small" danger loading={clearingCache} onClick={() => void clearLocalCache()}>
                                        {t("editor.attributes.clearCache")}
                                    </Button>
                                    <div className="text-[10px] leading-4 text-stone-400">{t("editor.attributes.clearCacheHint")}</div>
                                </div>
                            )}
                        </div>
                        <button
                            type="button"
                            className="absolute top-1/2 -left-3 z-10 grid size-6 -translate-y-1/2 place-items-center rounded-full border border-stone-200 bg-background text-stone-500 shadow-sm hover:text-stone-900 dark:border-stone-700 dark:hover:text-stone-100"
                            title={t("editor.panel.hide")}
                            onClick={() => setAttributesOpen(false)}
                        >
                            <PanelRightClose className="size-3.5" />
                        </button>
                    </aside>
                ) : (
                    <button
                        type="button"
                        className="flex w-6 shrink-0 flex-col items-center justify-center border-l border-stone-200 text-stone-400 hover:bg-black/5 dark:border-stone-800 dark:hover:bg-white/10"
                        title={t("editor.panel.show")}
                        onClick={() => setAttributesOpen(true)}
                    >
                        <PanelRightOpen className="size-4" />
                    </button>
                )}
            </div>
            <Modal
                open={renameProjectOpen}
                title={t("editor.project.renameTitle")}
                okText={t("editor.project.rename")}
                cancelText={t("editor.submit.cancel")}
                okButtonProps={{ disabled: !projectNameValue.trim() }}
                onOk={confirmRenameProject}
                onCancel={() => setRenameProjectOpen(false)}
                destroyOnHidden
            >
                <Input autoFocus value={projectNameValue} maxLength={80} placeholder={t("editor.project.namePlaceholder")} onChange={(event) => setProjectNameValue(event.target.value)} onPressEnter={confirmRenameProject} />
            </Modal>
            <Modal
                open={!!renameTimelineId}
                title={t("editor.local.renameTitle")}
                okText={t("editor.local.rename")}
                cancelText={t("editor.submit.cancel")}
                okButtonProps={{ disabled: !renameValue.trim() }}
                onOk={confirmRenameTimeline}
                onCancel={() => setRenameTimelineId("")}
                destroyOnHidden
            >
                <Input autoFocus value={renameValue} maxLength={80} placeholder={t("editor.local.namePlaceholder")} onChange={(event) => setRenameValue(event.target.value)} onPressEnter={confirmRenameTimeline} />
            </Modal>
            <Modal
                open={refreshPromptOpen}
                title={t("editor.project.refreshTitle")}
                onCancel={() => setRefreshPromptOpen(false)}
                footer={[
                    <Button key="cancel" onClick={() => setRefreshPromptOpen(false)}>
                        {t("editor.submit.cancel")}
                    </Button>,
                    <Button key="discard" danger onClick={refreshWithoutSave}>
                        {t("editor.project.refreshWithoutSave")}
                    </Button>,
                    <Button key="save" type="primary" onClick={() => void refreshWithSave()}>
                        {t("editor.project.saveAndRefresh")}
                    </Button>,
                ]}
            >
                <div className="text-xs leading-5 text-stone-500">{t("editor.project.refreshContent")}</div>
            </Modal>
            <ExportVideoDialog
                open={exportOpen}
                fps={editorFps}
                initialResolution={outputResolution}
                onClose={() => setExportOpen(false)}
                clips={playerRef.current?.getClips() ?? []}
                items={items}
                hiddenTracks={playerRef.current?.getHiddenTracks() ?? []}
                mutedTracks={playerRef.current?.getMutedTracks() ?? []}
                soloTracks={playerRef.current?.getSoloTracks() ?? []}
                title={timelines.find((timeline) => timeline.id === activeTimelineId)?.name || project?.title || t("editor.project.untitled")}
                inPoint={playerRef.current?.getInOut().in ?? null}
                outPoint={playerRef.current?.getInOut().out ?? null}
                captions={captions}
                captionTracks={captionTracks}
            />
            <EditorShortcutDialog open={shortcutSettingsOpen} onClose={() => setShortcutSettingsOpen(false)} />
            <ProjectFileDialog
                open={fileDialogOpen}
                onClose={() => setFileDialogOpen(false)}
                title={project?.title || t("editor.project.untitled")}
                fileName={projectFileName}
                directoryName={projectDirectoryName}
                onChooseDirectory={() => void chooseDirectory()}
                dirty={saveState === "unsaved"}
                onSave={() => void saveLocal()}
                onSaveAs={() => void saveLocal(true)}
                onOpen={() => void openLocalProject()}
                onExportXml={() => void exportFcpXml()}
                onImportXml={() => void importFcpXml()}
            />
            <VersionPickerDialog
                open={!!replaceItemId}
                item={replaceItem}
                onClose={() => setReplaceItemId("")}
                onPick={(version, color) => {
                    if (replaceItem) void importShotVersion(replaceItem, version, "timeline", color);
                }}
            />
            <ManualImportDialog open={manualOpen} db={db} episodes={episodes} defaultEps={current?.eps || episodes[0] || ""} onClose={() => setManualOpen(false)} onImport={importManual} />
            <EditorSubmitDialog open={submitOpen} item={current} onClose={() => setSubmitOpen(false)} />
        </main>
    );
}
