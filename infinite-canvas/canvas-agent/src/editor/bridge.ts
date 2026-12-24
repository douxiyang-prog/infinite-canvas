import crypto from "node:crypto";

export type EditorCommandType =
    | "get_frame"
    | "seek"
    | "select"
    | "insert_gap"
    | "select_clips"
    | "move_clip"
    | "trim_clip"
    | "split"
    | "delete_clips"
    | "insert_media"
    | "undo"
    | "redo"
    | "set_in_out"
    | "clear_in_out";

export type EditorCommand = {
    id: string;
    type: EditorCommandType;
    payload: Record<string, unknown>;
    status: "pending" | "running" | "done" | "error";
    createdAt: number;
    deliveredAt?: number;
    result?: unknown;
    error?: string;
};

export type EditorSession = {
    sessionId: string;
    summary: Record<string, unknown>;
    capabilities: string[];
    lastSeen: number;
    state?: Record<string, unknown>;
};

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

const SESSION_TTL_MS = 15_000;
const COMMAND_TIMEOUT_MS = 15_000;

class EditorBridge {
    private session: EditorSession | null = null;
    private commands = new Map<string, EditorCommand>();
    private pending = new Map<string, Pending>();

    register(input: { sessionId: string; summary?: Record<string, unknown>; capabilities?: string[] }) {
        if (!input.sessionId) throw new Error("剪辑台会话 ID 不能为空");
        if (this.session && this.session.sessionId !== input.sessionId) this.dropPending("剪辑台会话已切换");
        this.session = {
            sessionId: input.sessionId,
            summary: input.summary || {},
            capabilities: input.capabilities || [],
            lastSeen: Date.now(),
            state: this.session?.sessionId === input.sessionId ? this.session.state : undefined,
        };
        return this.status();
    }

    heartbeat(sessionId: string) {
        if (!this.session || this.session.sessionId !== sessionId) throw new Error("剪辑台会话不存在");
        this.session.lastSeen = Date.now();
    }

    unregister(sessionId: string) {
        if (this.session?.sessionId === sessionId) {
            this.session = null;
            this.dropPending("剪辑台已关闭");
        }
    }

    updateState(sessionId: string, state: Record<string, unknown>) {
        if (!this.session || this.session.sessionId !== sessionId) throw new Error("剪辑台会话不存在");
        this.session.lastSeen = Date.now();
        this.session.state = state;
    }

    status() {
        return {
            connected: this.isAlive(),
            session: this.session ? { sessionId: this.session.sessionId, summary: this.session.summary, capabilities: this.session.capabilities, lastSeen: this.session.lastSeen } : null,
        };
    }

    state() {
        if (!this.isAlive() || !this.session) throw new Error("请先在浏览器打开剪辑台");
        if (!this.session.state) throw new Error("剪辑台尚未上报状态");
        return this.session.state;
    }

    takeCommands(sessionId: string) {
        if (!this.isAlive() || !this.session || this.session.sessionId !== sessionId) throw new Error("剪辑台会话不存在");
        this.session.lastSeen = Date.now();
        const now = Date.now();
        for (const command of this.commands.values()) {
            if (command.status === "running" && command.deliveredAt && now - command.deliveredAt > COMMAND_TIMEOUT_MS) {
                command.status = "error";
                command.error = "剪辑台执行超时";
                this.pending.get(command.id)?.reject(new Error(command.error));
                this.pending.delete(command.id);
            }
        }
        const pending = [...this.commands.values()].filter((command) => command.status === "pending");
        for (const command of pending) {
            command.status = "running";
            command.deliveredAt = now;
        }
        return pending;
    }

    complete(sessionId: string, commandId: string, ok: boolean, result?: unknown, error?: string) {
        if (!this.session || this.session.sessionId !== sessionId) throw new Error("剪辑台会话不存在");
        const command = this.commands.get(commandId);
        if (!command) throw new Error("指令不存在");
        command.status = ok ? "done" : "error";
        command.result = result;
        command.error = error;
        const pending = this.pending.get(commandId);
        if (pending) {
            clearTimeout(pending.timer);
            this.pending.delete(commandId);
            if (ok) pending.resolve(result);
            else pending.reject(new Error(error || "剪辑台执行失败"));
        }
        const cutoff = Date.now() - 60_000;
        for (const [id, item] of this.commands) {
            if (item.status !== "pending" && item.status !== "running" && item.createdAt < cutoff) this.commands.delete(id);
        }
    }

    async run(type: EditorCommand["type"], payload: Record<string, unknown>) {
        if (!this.isAlive() || !this.session) throw new Error("请先在浏览器打开剪辑台");
        const id = crypto.randomUUID();
        const command: EditorCommand = { id, type, payload, status: "pending", createdAt: Date.now() };
        this.commands.set(id, command);
        return await new Promise<unknown>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                command.status = "error";
                command.error = "剪辑台响应超时";
                reject(new Error(command.error));
            }, COMMAND_TIMEOUT_MS);
            this.pending.set(id, { resolve, reject, timer });
        });
    }

    private isAlive() {
        return Boolean(this.session && Date.now() - this.session.lastSeen <= SESSION_TTL_MS);
    }

    private dropPending(message: string) {
        for (const pending of this.pending.values()) {
            clearTimeout(pending.timer);
            pending.reject(new Error(message));
        }
        this.pending.clear();
        for (const command of this.commands.values()) {
            if (command.status === "pending" || command.status === "running") {
                command.status = "error";
                command.error = message;
            }
        }
    }
}

export const editorBridge = new EditorBridge();
