import type { EditorAgentCommand } from "@/services/api/editor-agent";
import type { RoughCutHandle } from "./rough-cut";

export async function executeEditorAgentCommand(command: EditorAgentCommand, player: RoughCutHandle, fps: number) {
    if (command.type === "get_frame") {
        const frame = await player.getFrame();
        if (!frame) throw new Error("当前播放头没有可读取的预览帧");
        return { action: "get_frame", ...frame, seconds: player.getTime() };
    }
    if (command.type === "seek") {
        const frame = Number(command.payload.frame);
        const seconds = Number(command.payload.seconds);
        if (Number.isFinite(frame)) player.seekSeconds(frame / fps);
        else if (Number.isFinite(seconds)) player.seekSeconds(seconds);
        else throw new Error("缺少 seconds 或 frame");
        return { action: "seek", seconds: Number.isFinite(frame) ? frame / fps : seconds };
    }
    if (command.type === "select") {
        const mode = String(command.payload.mode || "");
        const count = mode === "all" ? player.selectAll() : mode === "before" ? player.selectBefore() : mode === "after" ? player.selectAfter() : -1;
        if (count < 0) throw new Error("选择模式不正确");
        return { action: "select", mode, count };
    }
    if (command.type === "insert_gap") {
        const seconds = Number(command.payload.seconds);
        if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("seconds 必须是正数");
        return { action: "insert_gap", seconds, shifted: player.insertGap(seconds) };
    }
    if (command.type === "select_clips") {
        const clipIds = Array.isArray(command.payload.clipIds) ? command.payload.clipIds.map(String) : [];
        const time = Number(command.payload.time);
        const track = command.payload.track ? String(command.payload.track) : undefined;
        const additive = Boolean(command.payload.additive);
        const count = Number.isFinite(time) ? player.selectClipsAt(time, track, additive) : player.selectClips(clipIds, additive);
        return { action: "select_clips", count, selection: player.getSelection() };
    }
    if (command.type === "move_clip") {
        const clipIds = Array.isArray(command.payload.clipIds) ? command.payload.clipIds.map(String) : [];
        const to = Number(command.payload.to);
        const offset = Number(command.payload.offset);
        return {
            action: "move_clip",
            moved: player.moveClips(clipIds, {
                toSeconds: Number.isFinite(to) ? to : undefined,
                offsetSeconds: Number.isFinite(offset) ? offset : undefined,
                track: command.payload.track ? String(command.payload.track) : undefined,
            }),
        };
    }
    if (command.type === "trim_clip") {
        const inPoint = Number(command.payload.inPoint);
        const duration = Number(command.payload.duration);
        return {
            action: "trim_clip",
            ...player.trimClip(command.payload.clipId ? String(command.payload.clipId) : undefined, {
                inPointSeconds: Number.isFinite(inPoint) ? inPoint : undefined,
                durationSeconds: Number.isFinite(duration) ? duration : undefined,
            }),
        };
    }
    if (command.type === "split") return { action: "split", clipId: player.splitAtPlayhead() };
    if (command.type === "delete_clips") {
        const clipIds = Array.isArray(command.payload.clipIds) ? command.payload.clipIds.map(String) : [];
        return { action: "delete_clips", deleted: player.deleteClips(clipIds) };
    }
    if (command.type === "insert_media") {
        const itemId = String(command.payload.itemId || "");
        if (!itemId) throw new Error("缺少 itemId");
        const at = Number(command.payload.at);
        return {
            action: "insert_media",
            ...(await player.insertMedia(itemId, {
                atSeconds: Number.isFinite(at) ? at : undefined,
                track: command.payload.track ? String(command.payload.track) : undefined,
            })),
        };
    }
    if (command.type === "undo") return { action: "undo", done: player.undo() };
    if (command.type === "redo") return { action: "redo", done: player.redo() };
    if (command.type === "set_in_out") {
        const inSeconds = Number(command.payload.in);
        const outSeconds = Number(command.payload.out);
        const current = player.getInOut();
        const nextIn = Number.isFinite(inSeconds) ? Math.round(inSeconds * fps) : current.in;
        const nextOut = Number.isFinite(outSeconds) ? Math.round(outSeconds * fps) : current.out;
        player.setInOut(nextIn, nextOut);
        return { action: "set_in_out", in: nextIn === null ? null : nextIn / fps, out: nextOut === null ? null : nextOut / fps };
    }
    if (command.type === "clear_in_out") {
        player.setInOut(null, null);
        return { action: "clear_in_out" };
    }
    throw new Error("不支持的剪辑台指令");
}

