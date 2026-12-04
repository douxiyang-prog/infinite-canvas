import { App, Button, Input, Tag } from "antd";
import { Activity, LoaderCircle, Play } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import i18n from "@/i18n";
import { buildApiUrl, normalizeLocalProxyUrl, resolveModelChannel, useConfigStore, withLocalProxy } from "@/stores/use-config-store";

type CheckStatus = "success" | "error";

type DiagnosticCheck = {
    id: string;
    label: string;
    endpoint: string;
    status: CheckStatus;
    httpStatus?: number;
    elapsedMs: number;
    detail: string;
    requestId?: string;
};

type ProbeResult = {
    endpoint: string;
    ok: boolean;
    httpStatus?: number;
    elapsedMs: number;
    body: unknown;
    bodyText: string;
    requestId?: string;
    error?: unknown;
};

function apiRoot(baseUrl: string) {
    const parsed = new URL(baseUrl, window.location.origin);
    const pathname = parsed.pathname.replace(/\/+$/, "").replace(/\/v1$/i, "");
    return `${parsed.origin}${pathname}`;
}

function displayEndpoint(url: string) {
    try {
        const parsed = new URL(url, window.location.origin);
        return `${parsed.origin}${parsed.pathname}`;
    } catch {
        return url;
    }
}

function recordValue(value: unknown) {
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function apiMessage(body: unknown, fallback = "") {
    const record = recordValue(body);
    if (!record) return typeof body === "string" ? body.slice(0, 500) : fallback;
    const error = recordValue(record.error);
    const message = record.message || record.msg || error?.message;
    return typeof message === "string" && message.trim() ? message.trim().slice(0, 500) : fallback;
}

function networkError(error: unknown) {
    if (error instanceof DOMException && error.name === "AbortError") return i18n.t("config.diagnostics.requestTimeout");
    if (error instanceof TypeError) return i18n.t("config.diagnostics.networkError", { message: error.message || i18n.t("config.diagnostics.networkRequestFailed") });
    return error instanceof Error ? error.message : String(error);
}

async function probe(url: string, init?: RequestInit, readBody = true): Promise<ProbeResult> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20_000);
    const startedAt = performance.now();
    try {
        const response = await fetch(url, { cache: "no-store", ...init, signal: controller.signal });
        const bodyText = readBody ? await response.text() : "";
        let body: unknown = bodyText;
        if (bodyText) {
            try {
                body = JSON.parse(bodyText);
            } catch {
                body = bodyText;
            }
        }
        if (!readBody) await response.body?.cancel();
        const requestId = response.headers.get("x-oneapi-request-id") || response.headers.get("x-request-id") || undefined;
        return {
            endpoint: url,
            ok: response.ok,
            httpStatus: response.status,
            elapsedMs: Math.round(performance.now() - startedAt),
            body,
            bodyText,
            requestId,
        };
    } catch (error) {
        return {
            endpoint: url,
            ok: false,
            elapsedMs: Math.round(performance.now() - startedAt),
            body: null,
            bodyText: "",
            error,
        };
    } finally {
        window.clearTimeout(timer);
    }
}

function resultFromProbe(id: string, label: string, result: ProbeResult, extra?: unknown): DiagnosticCheck {
    const status = result.ok && !result.error ? "success" : "error";
    const detail =
        status === "success"
            ? typeof extra === "number"
                ? `HTTP ${result.httpStatus} · ${extra} models`
                : `HTTP ${result.httpStatus}`
            : result.error
              ? networkError(result.error)
              : `HTTP ${result.httpStatus ?? "?"}: ${apiMessage(result.body, result.bodyText.slice(0, 500) || i18n.t("config.diagnostics.requestFailed"))}`;
    return {
        id,
        label,
        endpoint: displayEndpoint(result.endpoint),
        status,
        httpStatus: result.httpStatus,
        elapsedMs: result.elapsedMs,
        detail,
        requestId: result.requestId,
    };
}

export function ConfigNetworkDiagnostics() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const config = useConfigStore((state) => state.config);
    const [resultUrl, setResultUrl] = useState("");
    const [checks, setChecks] = useState<DiagnosticCheck[]>([]);
    const [running, setRunning] = useState(false);

    const runDiagnostics = async () => {
        if (running) return;
        setRunning(true);
        const channel = resolveModelChannel(config, config.model);
        const proxyUrl = normalizeLocalProxyUrl(config.proxyUrl);
        const statusUrl = channel.baseUrl.trim() ? withLocalProxy(`${apiRoot(channel.baseUrl)}/api/status`) : "";
        const modelsUrl = channel.baseUrl.trim() ? buildApiUrl(channel.baseUrl, "/models") : "";
        const tasks: Promise<DiagnosticCheck>[] = [
            probe("/api/health").then((result) => {
                const body = recordValue(result.body);
                return resultFromProbe("canvas", t("config.diagnostics.canvasApi"), {
                    ...result,
                    ok: result.ok && body?.ok === true,
                });
            }),
            statusUrl
                ? probe(statusUrl).then((result) => {
                      const body = recordValue(result.body);
                      return resultFromProbe("new-api", t("config.diagnostics.newApiStatus"), {
                          ...result,
                          ok: result.ok && body?.success === true,
                      });
                  })
                : Promise.resolve({
                      id: "new-api",
                      label: t("config.diagnostics.newApiStatus"),
                      endpoint: "",
                      status: "error" as const,
                      elapsedMs: 0,
                      detail: t("config.diagnostics.missingBaseUrl"),
                  }),
            modelsUrl
                ? probe(modelsUrl, { headers: { Authorization: `Bearer ${channel.apiKey}` } }).then((result) => {
                      const body = recordValue(result.body);
                      const models = Array.isArray(body?.data) ? body.data.length : 0;
                      return resultFromProbe("models", t("config.diagnostics.modelsApi"), result, models);
                  })
                : Promise.resolve({
                      id: "models",
                      label: t("config.diagnostics.modelsApi"),
                      endpoint: "",
                      status: "error" as const,
                      elapsedMs: 0,
                      detail: t("config.diagnostics.missingBaseUrl"),
                  }),
            proxyUrl
                ? probe(`${proxyUrl}/`).then((result) => {
                      const body = recordValue(result.body);
                      return resultFromProbe("proxy", t("config.diagnostics.localProxy"), {
                          ...result,
                          ok: result.ok && typeof body?.proxy === "string",
                      });
                  })
                : Promise.resolve({
                      id: "proxy",
                      label: t("config.diagnostics.localProxy"),
                      endpoint: "",
                      status: "error" as const,
                      elapsedMs: 0,
                      detail: t("config.diagnostics.missingProxyUrl"),
                  }),
        ];

        const trimmedResultUrl = resultUrl.trim();
        if (trimmedResultUrl) {
            tasks.push(probe(withLocalProxy(trimmedResultUrl), { method: "GET" }, false).then((result) => resultFromProbe("result", t("config.diagnostics.resultAccess"), result)));
        }

        const nextChecks = await Promise.all(tasks);
        setChecks(nextChecks);
        setRunning(false);
        message.success(t("config.diagnostics.complete"));
    };

    return (
        <section className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <div className="flex items-center gap-2 text-sm font-semibold">
                        <Activity className="size-4" />
                        {t("config.diagnostics.title")}
                    </div>
                    <div className="mt-1 max-w-2xl text-xs leading-5 text-stone-500">{t("config.diagnostics.description")}</div>
                </div>
                <Button type="primary" icon={running ? <LoaderCircle className="size-4 animate-spin" /> : <Play className="size-4" />} loading={running} onClick={() => void runDiagnostics()}>
                    {running ? t("config.diagnostics.running") : t("config.diagnostics.run")}
                </Button>
            </div>

            <div className="rounded-lg border border-stone-200 p-3 dark:border-stone-800">
                <div className="mb-2 text-xs font-medium">{t("config.diagnostics.resultUrl")}</div>
                <Input value={resultUrl} onChange={(event) => setResultUrl(event.target.value)} placeholder={t("config.diagnostics.resultUrlPlaceholder")} allowClear />
                <div className="mt-2 text-xs text-stone-500">{t("config.diagnostics.resultUrlHint")}</div>
            </div>

            {checks.length ? (
                <div className="space-y-2">
                    {checks.map((check) => (
                        <div key={check.id} className="rounded-lg border border-stone-200 px-3 py-3 dark:border-stone-800">
                            <div className="flex flex-wrap items-center gap-2">
                                <Tag color={check.status === "success" ? "success" : "error"}>{check.status === "success" ? t("config.diagnostics.ok") : t("config.diagnostics.failed")}</Tag>
                                <span className="text-sm font-medium">{check.label}</span>
                                <span className="ml-auto text-xs text-stone-500">{t("config.diagnostics.duration", { ms: check.elapsedMs })}</span>
                            </div>
                            {check.endpoint ? <div className="mt-2 break-all font-mono text-[11px] text-stone-500">{check.endpoint}</div> : null}
                            <div className={`mt-1 break-words text-xs leading-5 ${check.status === "success" ? "text-stone-500" : "text-red-600 dark:text-red-400"}`}>{check.detail}</div>
                            {check.requestId ? (
                                <div className="mt-1 break-all font-mono text-[11px] text-stone-500">
                                    {t("config.diagnostics.requestId")}: {check.requestId}
                                </div>
                            ) : null}
                        </div>
                    ))}
                </div>
            ) : (
                <div className="rounded-lg border border-dashed border-stone-300 px-4 py-8 text-center text-sm text-stone-500 dark:border-stone-700">{t("config.diagnostics.empty")}</div>
            )}
        </section>
    );
}
