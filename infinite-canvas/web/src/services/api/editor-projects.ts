import { apiRequest } from "@/services/api/auth";

export type EditorProjectPayload = {
    id: string;
    title: string;
    [key: string]: unknown;
};

export type EditorProjectList = {
    projects: EditorProjectPayload[];
    versions: Record<string, number>;
};

export const fetchEditorProjects = () => apiRequest<EditorProjectList>("/api/editor-projects");

export const loadEditorProject = (projectId: string) => apiRequest<{ project: EditorProjectPayload; version: number }>(`/api/editor-projects/${encodeURIComponent(projectId)}`);

export const saveEditorProject = (project: EditorProjectPayload, expectedVersion: number) =>
    apiRequest<{ version: number; updatedAt: string }>(`/api/editor-projects/${encodeURIComponent(project.id)}`, {
        method: "PUT",
        body: JSON.stringify({ project, expectedVersion }),
    });

export const deleteEditorProject = (projectId: string, expectedVersion: number) =>
    apiRequest<{ deleted: true }>(`/api/editor-projects/${encodeURIComponent(projectId)}?expectedVersion=${expectedVersion}`, {
        method: "DELETE",
    });
