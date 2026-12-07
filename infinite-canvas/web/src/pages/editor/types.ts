export type ReviewItem = {
    id: string;
    kind: "file" | "placeholder";
    db: string;
    eps: string;
    shot: string;
    taskId: string;
    pipeline: string;
    name: string;
    version: number | null;
    importKind: "video" | "image" | "audio" | null;
    title: string;
    url?: string;
    storageKey?: string;
    size?: number;
    mtime?: string;
};

export type ReviewNote = {
    id: string;
    itemId: string;
    time: number;
    text: string;
    createdAt: string;
};

export type TimelineClip = {
    id: string;
    itemId: string;
    track: "V1" | "A1";
    start: number;
    duration: number;
    inPoint: number;
};

export type TimelineSpec = {
    token: string;
    eps: string;
    shots: { shot: string; itemId: string }[];
};
