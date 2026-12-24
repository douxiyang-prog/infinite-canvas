import { useAgentStore } from "@/stores/use-agent-store";

export type EditorAgentCommand = {
    id: string;
    type: "get_frame" | "seek" | "select" | "insert_gap" | "select_clips" | "move_clip" | "trim_clip" | "split" | "delete_clips" | "insert_media" | "undo" | "redo" | "set_in_out" | "clear_in_out";
    payload: Record<string, unknown>;
};

function agentConnection() {
    const { url, token } = useAgentStore.getState();
    return { base: url.trim().replace(/\/+$/, ""), token: token.trim() };
}

async function request<T>(path: string, init?: { method?: string; body?: unknown }) {
    const { base, token } = agentConnection();
    if (!base || !token) throw new Error("Agent 未连接");
    const response = await fetch(`${base}${path}`, {
        method: init?.method || "GET",
        headers: { "content-type": "application/json", "x-canvas-agent-token": token },
        body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const data = (await response.json().catch(() => null)) as ({ ok?: boolean; error?: string } & T) | null;
    if (!response.ok || !data?.ok) throw new Error(data?.error || "Agent 请求失败");
    return data;
}

export const registerEditorAgent = (sessionId: string, summary: Record<string, unknown>, capabilities: string[]) =>
    request("/editor/register", { method: "POST", body: { sessionId, summary, capabilities } });

export const heartbeatEditorAgent = (sessionId: string) => request("/editor/heartbeat", { method: "POST", body: { sessionId } });
export const unregisterEditorAgent = (sessionId: string) => request("/editor/unregister", { method: "POST", body: { sessionId } });
export const updateEditorAgentState = (sessionId: string, state: Record<string, unknown>) => request("/editor/state", { method: "POST", body: { sessionId, state } });
export const fetchEditorAgentCommands = (sessionId: string) => request<{ commands: EditorAgentCommand[] }>(`/editor/commands?sessionId=${encodeURIComponent(sessionId)}`);
export const completeEditorAgentCommand = (sessionId: string, commandId: string, ok: boolean, result?: unknown, error?: string) =>
    request("/editor/result", { method: "POST", body: { sessionId, commandId, ok, result, error } });
