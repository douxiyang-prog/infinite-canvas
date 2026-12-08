import { useAgentStore } from "@/stores/use-agent-store";

const params = (values: Record<string, string | number>) => new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])).toString();

function agentConnection() {
    const { url, token } = useAgentStore.getState();
    return { base: `${url.trim().replace(/\/+$/, "")}/media`, token: token.trim() };
}

export async function convertVideoToMov(file: Blob, name: string) {
    const { base, token } = agentConnection();
    let response: Response;
    try {
        response = await fetch(`${base}/convert-mov?${params({ name })}`, {
            method: "POST",
            headers: { "content-type": "application/octet-stream", "x-canvas-agent-token": token },
            body: file,
        });
    } catch {
        throw new Error("无法连接本机 Canvas Agent，请确认 Canvas Agent Manager 正在运行");
    }
    const data = (await response.json().catch(() => null)) as { ok?: boolean; key?: string; proxyKey?: string; name?: string; bytes?: number; proxyBytes?: number; error?: string } | null;
    if (response.status === 404) throw new Error("当前 Canvas Agent 不支持视频转 MOV，请升级 Canvas Agent Manager");
    if (!response.ok || !data?.ok || !data.key || !data.proxyKey) throw new Error(data?.error || "视频转 MOV 失败");
    return { key: data.key, proxyKey: data.proxyKey, name: data.name || name, bytes: data.bytes || 0, proxyBytes: data.proxyBytes || 0 };
}

export function mediaCacheUrl(key: string) {
    const { base, token } = agentConnection();
    return `${base}/cache/file?${params({ key, token })}`;
}
