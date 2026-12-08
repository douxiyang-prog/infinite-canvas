import type { TimelineProject } from "./types";

export const PROJECT_FILE_FORMAT = "infinite-canvas-editor-project";
export const PROJECT_FILE_VERSION = 1;
export const PROJECT_FILE_EXTENSION = ".icproj";

type Writable = { write: (data: Blob | string) => Promise<void>; close: () => Promise<void> };
export type ProjectFileHandle = { name?: string; createWritable: () => Promise<Writable>; getFile?: () => Promise<File> };
export type ProjectDirectoryHandle = { name: string; getFileHandle: (name: string, options?: { create?: boolean }) => Promise<ProjectFileHandle> };
type PickerWindow = Window & {
    showSaveFilePicker?: (options: { suggestedName?: string; types?: Array<{ description: string; accept: Record<string, string[]> }> }) => Promise<ProjectFileHandle>;
    showOpenFilePicker?: (options: { types?: Array<{ description: string; accept: Record<string, string[]> }>; multiple?: boolean }) => Promise<ProjectFileHandle[]>;
    showDirectoryPicker?: (options?: { mode?: "read" | "readwrite" }) => Promise<ProjectDirectoryHandle>;
};

const PROJECT_TYPES = [{ description: "Infinite Canvas Editor Project", accept: { "application/json": [".icproj"] } }];

export function encodeProjectFile(project: TimelineProject) {
    return JSON.stringify(
        {
            format: PROJECT_FILE_FORMAT,
            version: PROJECT_FILE_VERSION,
            savedAt: new Date().toISOString(),
            project,
        },
        null,
        2,
    );
}

export function decodeProjectFile(text: string): TimelineProject {
    const parsed = JSON.parse(text) as { format?: string; version?: number; project?: TimelineProject };
    if (parsed.format !== PROJECT_FILE_FORMAT || parsed.version !== PROJECT_FILE_VERSION || !parsed.project) {
        throw new Error("unsupported-project-file");
    }
    const project = parsed.project;
    if (!project.id || typeof project.title !== "string" || !Array.isArray(project.mediaGroups) || !Array.isArray(project.timelines) || !Array.isArray(project.items)) {
        throw new Error("invalid-project-file");
    }
    return project;
}

export async function chooseProjectDirectory() {
    const picker = (window as PickerWindow).showDirectoryPicker;
    if (!picker || !window.isSecureContext) throw new Error("directory-picker-unavailable");
    try {
        return await picker({ mode: "readwrite" });
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return null;
        throw error;
    }
}

async function writeProjectHandle(handle: ProjectFileHandle, content: string) {
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
    return handle;
}

export async function saveProjectToDirectory(content: string, directory: ProjectDirectoryHandle, name: string) {
    const handle = await directory.getFileHandle(name, { create: true });
    await writeProjectHandle(handle, content);
    return handle;
}

export async function saveProjectFile(content: string, suggestedName: string, handle?: ProjectFileHandle | null): Promise<{ saved: boolean; handle: ProjectFileHandle | null }> {
    let target = handle ?? null;
    if (!target) {
        const picker = (window as PickerWindow).showSaveFilePicker;
        if (picker) {
            try {
                target = await picker({ suggestedName, types: PROJECT_TYPES });
            } catch (error) {
                if (error instanceof DOMException && error.name === "AbortError") return { saved: false, handle: null };
            }
        }
    }
    if (target) {
        const writable = await target.createWritable();
        await writable.write(content);
        await writable.close();
        return { saved: true, handle: target };
    }
    const blob = new Blob([content], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = suggestedName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { saved: true, handle: null };
}

export async function openProjectFile(): Promise<{ text: string; name: string; handle: ProjectFileHandle | null } | null> {
    const picker = (window as PickerWindow).showOpenFilePicker;
    if (picker) {
        try {
            const [handle] = await picker({ types: PROJECT_TYPES, multiple: false });
            if (!handle) return null;
            const file = await handle.getFile?.();
            if (!file) return null;
            return { text: await file.text(), name: handle.name || file.name, handle };
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") return null;
        }
    }
    return new Promise((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = `${PROJECT_FILE_EXTENSION},application/json`;
        input.onchange = () => {
            const file = input.files?.[0] ?? null;
            input.remove();
            if (!file) {
                resolve(null);
                return;
            }
            void file.text().then((text) => resolve({ text, name: file.name, handle: null }));
        };
        input.oncancel = () => {
            input.remove();
            resolve(null);
        };
        input.click();
    });
}

export async function saveBlobFile(blob: Blob, suggestedName: string, extension: string, mimeType: string, description: string) {
    const picker = (window as PickerWindow).showSaveFilePicker;
    if (picker) {
        try {
            const handle = await picker({ suggestedName, types: [{ description, accept: { [mimeType]: [extension] } }] });
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
            return true;
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") return false;
        }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = suggestedName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
}
