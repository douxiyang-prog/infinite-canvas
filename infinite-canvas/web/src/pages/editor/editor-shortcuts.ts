import { create } from "zustand";

export type EditorShortcutActionId =
    | "playPause"
    | "prevFrame"
    | "nextFrame"
    | "prevEdit"
    | "nextEdit"
    | "goStart"
    | "goEnd"
    | "markIn"
    | "markOut"
    | "addCaption"
    | "addCaptionTrack"
    | "addCaptionImage"
    | "editCaption"
    | "captionEarlier"
    | "captionLater"
    | "split"
    | "deleteSelection"
    | "undo"
    | "redo"
    | "selectAll"
    | "copy"
    | "cut"
    | "paste"
    | "clearSelection"
    | "save"
    | "exportVideo"
    | "prevVersion"
    | "nextVersion";

export type EditorShortcutGroupId = "playback" | "navigation" | "captions" | "edit" | "project" | "review";

export type EditorShortcutDef = {
    id: EditorShortcutActionId;
    group: EditorShortcutGroupId;
    labelKey: string;
    defaultKeys: string[];
};

export const EDITOR_SHORTCUT_GROUPS: Array<{ id: EditorShortcutGroupId; titleKey: string }> = [
    { id: "playback", titleKey: "editor.shortcuts.groups.playback" },
    { id: "navigation", titleKey: "editor.shortcuts.groups.navigation" },
    { id: "captions", titleKey: "editor.captions.title" },
    { id: "edit", titleKey: "editor.shortcuts.groups.edit" },
    { id: "project", titleKey: "editor.shortcuts.groups.project" },
    { id: "review", titleKey: "editor.shortcuts.groups.review" },
];

export const EDITOR_SHORTCUT_DEFS: EditorShortcutDef[] = [
    { id: "playPause", group: "playback", labelKey: "editor.shortcuts.actions.playPause", defaultKeys: ["Space"] },
    { id: "prevFrame", group: "navigation", labelKey: "editor.shortcuts.actions.prevFrame", defaultKeys: ["ArrowLeft"] },
    { id: "nextFrame", group: "navigation", labelKey: "editor.shortcuts.actions.nextFrame", defaultKeys: ["ArrowRight"] },
    { id: "prevEdit", group: "navigation", labelKey: "editor.shortcuts.actions.prevEdit", defaultKeys: ["ArrowUp"] },
    { id: "nextEdit", group: "navigation", labelKey: "editor.shortcuts.actions.nextEdit", defaultKeys: ["ArrowDown"] },
    { id: "goStart", group: "navigation", labelKey: "editor.shortcuts.actions.goStart", defaultKeys: ["Home"] },
    { id: "goEnd", group: "navigation", labelKey: "editor.shortcuts.actions.goEnd", defaultKeys: ["End"] },
    { id: "markIn", group: "edit", labelKey: "editor.shortcuts.actions.markIn", defaultKeys: ["I"] },
    { id: "markOut", group: "edit", labelKey: "editor.shortcuts.actions.markOut", defaultKeys: ["O"] },
    { id: "addCaption", group: "captions", labelKey: "editor.captions.addAtPlayhead", defaultKeys: ["T"] },
    { id: "addCaptionTrack", group: "captions", labelKey: "editor.captions.addTrack", defaultKeys: ["Shift+T"] },
    { id: "addCaptionImage", group: "captions", labelKey: "editor.captions.addImage", defaultKeys: ["Shift+I"] },
    { id: "editCaption", group: "captions", labelKey: "editor.shortcuts.actions.editCaption", defaultKeys: ["Enter"] },
    { id: "captionEarlier", group: "captions", labelKey: "editor.shortcuts.actions.captionEarlier", defaultKeys: ["Shift+ArrowLeft"] },
    { id: "captionLater", group: "captions", labelKey: "editor.shortcuts.actions.captionLater", defaultKeys: ["Shift+ArrowRight"] },
    { id: "split", group: "edit", labelKey: "editor.shortcuts.actions.split", defaultKeys: ["Mod+K", "S"] },
    { id: "deleteSelection", group: "edit", labelKey: "editor.shortcuts.actions.deleteSelection", defaultKeys: ["Delete", "Backspace"] },
    { id: "undo", group: "edit", labelKey: "editor.shortcuts.actions.undo", defaultKeys: ["Mod+Z"] },
    { id: "redo", group: "edit", labelKey: "editor.shortcuts.actions.redo", defaultKeys: ["Mod+Shift+Z", "Mod+Y"] },
    { id: "selectAll", group: "edit", labelKey: "editor.shortcuts.actions.selectAll", defaultKeys: ["Mod+A"] },
    { id: "copy", group: "edit", labelKey: "editor.shortcuts.actions.copy", defaultKeys: ["Mod+C"] },
    { id: "cut", group: "edit", labelKey: "editor.shortcuts.actions.cut", defaultKeys: ["Mod+X"] },
    { id: "paste", group: "edit", labelKey: "editor.shortcuts.actions.paste", defaultKeys: ["Mod+V"] },
    { id: "clearSelection", group: "edit", labelKey: "editor.shortcuts.actions.clearSelection", defaultKeys: ["Escape"] },
    { id: "save", group: "project", labelKey: "editor.shortcuts.actions.save", defaultKeys: ["Mod+S"] },
    { id: "exportVideo", group: "project", labelKey: "editor.shortcuts.actions.exportVideo", defaultKeys: ["Mod+M"] },
    { id: "prevVersion", group: "review", labelKey: "editor.shortcuts.actions.prevVersion", defaultKeys: ["P"] },
    { id: "nextVersion", group: "review", labelKey: "editor.shortcuts.actions.nextVersion", defaultKeys: ["N"] },
];

export const EDITOR_SHORTCUTS_STORAGE_KEY = "infinite-canvas:editor:shortcuts";

function defaultKeysMap() {
    return Object.fromEntries(EDITOR_SHORTCUT_DEFS.map((def) => [def.id, [...def.defaultKeys]])) as Record<EditorShortcutActionId, string[]>;
}

function readStoredKeys() {
    const keys = defaultKeysMap();
    if (typeof window === "undefined") return keys;
    try {
        const raw = window.localStorage.getItem(EDITOR_SHORTCUTS_STORAGE_KEY);
        if (!raw) return keys;
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== "object") return keys;
        const saved = new Set<string>();
        for (const def of EDITOR_SHORTCUT_DEFS) {
            const value = (parsed as Record<string, unknown>)[def.id];
            if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) continue;
            keys[def.id] = value.filter(Boolean);
            keys[def.id].forEach((key) => saved.add(key.toLowerCase()));
        }
        // Existing custom shortcuts take precedence over newly introduced defaults.
        for (const def of EDITOR_SHORTCUT_DEFS) {
            if (!(def.id in parsed)) keys[def.id] = keys[def.id].filter((key) => !saved.has(key.toLowerCase()));
        }
    } catch {
        window.localStorage.removeItem(EDITOR_SHORTCUTS_STORAGE_KEY);
    }
    return keys;
}

function persistKeys(keys: Record<EditorShortcutActionId, string[]>) {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(EDITOR_SHORTCUTS_STORAGE_KEY, JSON.stringify(keys));
}

type EditorShortcutStore = {
    keys: Record<EditorShortcutActionId, string[]>;
    setKeys: (id: EditorShortcutActionId, keys: string[]) => void;
    resetAll: () => void;
};

export const useEditorShortcutStore = create<EditorShortcutStore>((set, get) => ({
    keys: readStoredKeys(),
    setKeys: (id, keys) => {
        if (!keys.length) return;
        const next = { ...get().keys, [id]: keys };
        persistKeys(next);
        set({ keys: next });
    },
    resetAll: () => {
        const next = defaultKeysMap();
        persistKeys(next);
        set({ keys: next });
    },
}));

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Dead"]);

export function shortcutComboFromEvent(event: KeyboardEvent) {
    if (MODIFIER_KEYS.has(event.key)) return null;
    let key = event.key;
    if (event.code === "Space" || key === " ") key = "Space";
    else if (key.length === 1) key = key.toUpperCase();
    const parts: string[] = [];
    if (event.ctrlKey || event.metaKey) parts.push("Mod");
    if (event.shiftKey) parts.push("Shift");
    if (event.altKey) parts.push("Alt");
    parts.push(key);
    return parts.join("+");
}

export function matchShortcut(event: KeyboardEvent, keys: string[] | undefined) {
    if (!keys?.length) return false;
    const combo = shortcutComboFromEvent(event);
    if (!combo) return false;
    const lower = combo.toLowerCase();
    return keys.some((key) => key.toLowerCase() === lower);
}

export function formatShortcutKey(combo: string, isMac: boolean) {
    const labels = combo.split("+").map((part) => {
        if (part === "Mod") return isMac ? "⌘" : "Ctrl";
        if (part === "Shift") return isMac ? "⇧" : "Shift";
        if (part === "Alt") return isMac ? "⌥" : "Alt";
        if (part === "ArrowLeft") return "←";
        if (part === "ArrowRight") return "→";
        if (part === "ArrowUp") return "↑";
        if (part === "ArrowDown") return "↓";
        if (part === "Escape") return "Esc";
        if (part === "Backspace") return "⌫";
        if (part === "Enter") return "↵";
        return part;
    });
    return labels.join(isMac ? " " : "+");
}

export function isShortcutIgnoredTarget(target: EventTarget | null) {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest("input,textarea,select,[contenteditable='true'],.ant-modal,.ant-modal-root,.ant-dropdown,.ant-popover,.ant-select-dropdown"));
}

export function isMacPlatform() {
    return typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}
