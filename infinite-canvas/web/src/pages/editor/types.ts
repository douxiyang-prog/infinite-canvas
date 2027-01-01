export type EditorProjectMeta = {
    id: string;
    title: string;
    projectDb: string;
    projectCode: string;
    eps: string;
    version: number;
};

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
    groupId?: string;
    taskIds?: string[];
    title: string;
    url?: string;
    sourcePath?: string;
    storageKey?: string;
    proxyStorageKey?: string;
    hasAudio?: boolean;
    audioChannels?: number;
    audioSampleRate?: number;
    sourceFps?: number;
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

export type CaptionBlock = {
    id: string;
    start: number;
    end: number;
    text: string;
    clipId?: string;
    track?: string;
    imageId?: string;
    transform?: ClipTransform;
    style?: Partial<CaptionStyle>;
};

export type CaptionTrack = {
    id: string;
    name?: string;
    hidden?: boolean;
    locked?: boolean;
    style?: CaptionStyle;
};

export type CaptionStyle = {
    fontFamily: string;
    fontSize: number;
    bold: boolean;
    color: string;
    highlightColor: string;
    outline: boolean;
    outlineColor: string;
    shadow: boolean;
    align: "left" | "center" | "right";
    x: number;
    y: number;
    revealWords: boolean;
    opacity?: number;
};

export type VideoTrackId = "V1" | "V2" | "V3";
export type AudioTrackId = `A${number}`;
export type TimelineTrackId = VideoTrackId | AudioTrackId;
export const isAudioTrackId = (track: string): track is AudioTrackId => /^A[1-9]\d*$/.test(track);
export type EditorMode = "rough" | "color" | "review";

export type ClipColorGrade = {
    enabled: boolean;
    look: string;
    lookIntensity: number;
    lutName?: string;
    lutText?: string;
    exposure: number;
    contrast: number;
    saturation: number;
    temperature: number;
    tint: number;
    shadows: { x: number; y: number };
    midtones: { x: number; y: number };
    highlights: { x: number; y: number };
    shadowsLevel: number;
    midtonesLevel: number;
    highlightsLevel: number;
    fade: number;
};

export type TimelineClip = {
    id: string;
    itemId: string;
    track: TimelineTrackId;
    start: number;
    duration: number;
    inPoint: number;
    color?: string;
    label?: string;
    sourcePath?: string;
    speed?: number;
    gainDb?: number;
    fadeIn?: number;
    fadeOut?: number;
    videoFadeIn?: number;
    videoFadeOut?: number;
    videoFadeMode?: "dip-to-black" | "cross-dissolve";
    transform?: ClipTransform;
    colorGrade?: ClipColorGrade;
    linkId?: string;
};

export type ClipTransform = {
    fit?: "cover" | "contain" | "free";
    scale: number;
    x: number;
    y: number;
    opacity: number;
};

export type TimelineSpec = {
    token: string;
    eps: string;
    track?: "V1" | "V2" | "V3";
    groupId?: string;
    shots: { shot: string; itemId: string }[];
};

export type TimelineTrack = {
    id: TimelineTrackId;
    kind: "video" | "audio";
    name?: string;
    visible: boolean;
    muted?: boolean;
    solo?: boolean;
    locked?: boolean;
    groupId?: string;
};

export type MediaGroup = {
    id: string;
    name: string;
    source: "auto" | "manual" | "local";
    projectDb: string;
    projectCode: string;
    eps: string;
    createdAt: string;
    track?: "V1" | "V2" | "V3";
    itemIds: string[];
};

export type EditorTimeline = {
    captions?: CaptionBlock[];
    captionTracks?: CaptionTrack[];
    id: string;
    name: string;
    clips: TimelineClip[];
    playhead: number;
    inPoint?: number | null;
    outPoint?: number | null;
};

export type TimelineProject = {
    id: string;
    title: string;
    projectDb: string;
    projectCode: string;
    eps: string;
    fps: number;
    aspectRatio?: import("./sequence-format").SequenceRatio;
    resolution?: import("./sequence-format").SequenceResolution;
    mediaGroups: MediaGroup[];
    tracks: TimelineTrack[];
    clips: TimelineClip[];
    captions?: CaptionBlock[];
    captionStyle?: CaptionStyle;
    timelines?: EditorTimeline[];
    activeTimelineId?: string;
    notes: ReviewNote[];
    approvals: Record<string, "pending" | "approved">;
    playhead: number;
    mode: EditorMode;
    selectedItemId: string;
    items: ReviewItem[];
    timelineSpec?: TimelineSpec | null;
};
