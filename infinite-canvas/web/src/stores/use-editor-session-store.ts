import { create } from "zustand";

import type { ProjectDirectoryHandle, ProjectFileHandle } from "@/pages/editor/project-file";
import type { CaptionBlock, CaptionStyle, EditorMode, EditorProjectMeta, EditorTimeline, MediaGroup, ReviewItem, ReviewNote, TimelineClip, TimelineSpec } from "@/pages/editor/types";

type EditorFilters = { eps: string; pipeline: string; status: string; q: string; mine: boolean };
type SaveState = "idle" | "saved" | "unsaved" | "error";

export type EditorInboxMedia = {
    id: string;
    title: string;
    name: string;
    kind: "image" | "video" | "audio";
    url?: string;
    storageKey?: string;
    proxyStorageKey?: string;
    mimeType?: string;
    bytes?: number;
    submittedAt: string;
    sourceNodeId: string;
};

type EditorSession = {
    project: EditorProjectMeta | null;
    items: ReviewItem[];
    mediaGroups: MediaGroup[];
    timelines: EditorTimeline[];
    activeTimelineId: string;
    notes: ReviewNote[];
    approvals: Record<string, "pending" | "approved">;
    mode: EditorMode;
    currentId: string;
    filters: EditorFilters;
    keyword: string;
    leftTab: "cgtw" | "local";
    clips: TimelineClip[];
    captions: CaptionBlock[];
    captionStyle: CaptionStyle | null;
    playhead: number;
    fps: number;
    resolution: import("@/pages/editor/sequence-format").SequenceResolution;
    hiddenTracks: string[];
    mutedTracks: string[];
    soloTracks: string[];
    lockedTracks: string[];
    fileName: string;
    saveState: SaveState;
    timelineSpec: TimelineSpec | null;
    projectFileHandle: ProjectFileHandle | null;
    projectDirectoryHandle: ProjectDirectoryHandle | null;
    projectDirectoryPath: string;
    inbox: EditorInboxMedia[];
};

type EditorSessionStore = EditorSession & {
    setSession: (session: Partial<EditorSession>) => void;
    addInboxItems: (items: EditorInboxMedia[]) => void;
    resetSession: () => void;
};

const emptySession: EditorSession = {
    project: null,
    items: [],
    mediaGroups: [],
    timelines: [],
    activeTimelineId: "",
    notes: [],
    approvals: {},
    mode: "rough",
    currentId: "",
    filters: { eps: "", pipeline: "", status: "", q: "", mine: false },
    keyword: "",
    leftTab: "cgtw",
    clips: [],
    captions: [],
    captionStyle: null,
    playhead: 0,
    fps: 25,
    resolution: "1920x1080",
    hiddenTracks: [],
    mutedTracks: [],
    soloTracks: [],
    lockedTracks: [],
    fileName: "",
    saveState: "idle",
    timelineSpec: null,
    projectFileHandle: null,
    projectDirectoryHandle: null,
    projectDirectoryPath: "",
    inbox: [],
};

export const useEditorSessionStore = create<EditorSessionStore>((set) => ({
    ...emptySession,
    setSession: (session) => set(session),
    addInboxItems: (items) => set((state) => ({ inbox: [...state.inbox, ...items] })),
    resetSession: () => set(emptySession),
}));
