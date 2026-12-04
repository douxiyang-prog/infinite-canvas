import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { App } from "antd";
import { useTranslation } from "react-i18next";

import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { usePromptSourceScheduler } from "@/hooks/use-prompt-source-scheduler";

export function ClientRootInit({ children }: { children: ReactNode }) {
    const { message, modal } = App.useApp();
    const { t } = useTranslation();
    const handledConfigParams = useRef(false);
    const shownConflicts = useRef(new Set<string>());
    const lastSessionReplacementAt = useRef(0);
    const user = useUserStore((state) => state.user);
    const configHydrated = useConfigStore((state) => state.hydrated);
    const importChannelCredentials = useConfigStore((state) => state.importChannelCredentials);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);

    usePromptSourceScheduler();

    useEffect(() => {
        const handleSessionReplaced = () => {
            if (Date.now() - lastSessionReplacementAt.current < 1000) return;
            lastSessionReplacementAt.current = Date.now();
            useUserStore.getState().clearSession();
            message.warning(t("common.sessionReplaced"));
        };
        window.addEventListener("session-replaced", handleSessionReplaced);
        return () => window.removeEventListener("session-replaced", handleSessionReplaced);
    }, [message, t]);

    useEffect(() => {
        const handleStorageError = (event: Event) => {
            const detail = (event as CustomEvent<unknown>).detail;
            const description = typeof detail === "string" ? detail : t("common.unknownStorageError");
            message.error(t("common.canvasSaveFailed", { error: description }));
        };
        window.addEventListener("canvas-storage-error", handleStorageError);
        return () => window.removeEventListener("canvas-storage-error", handleStorageError);
    }, [message, t]);

    useEffect(() => {
        const handleStorageConflict = (event: Event) => {
            const detail = (event as CustomEvent<{ projectId?: string; message?: string }>).detail;
            const projectId = detail?.projectId || "unknown";
            if (shownConflicts.current.has(projectId)) return;
            shownConflicts.current.add(projectId);
            modal.confirm({
                title: t("common.canvasConflictTitle"),
                content: t("common.canvasConflictContent"),
                okText: t("common.reload"),
                cancelText: t("common.keepViewing"),
                onOk: () => window.location.reload(),
            });
        };
        window.addEventListener("canvas-storage-conflict", handleStorageConflict);
        return () => window.removeEventListener("canvas-storage-conflict", handleStorageConflict);
    }, [modal, t]);

    useEffect(() => {
        if (handledConfigParams.current || !configHydrated || user?.role !== "admin") return;
        const searchParams = new URLSearchParams(window.location.search);
        const baseUrl = searchParams.get("baseUrl") || searchParams.get("baseurl");
        const apiKey = searchParams.get("apiKey") || searchParams.get("apikey");
        if (!baseUrl && !apiKey) return;
        handledConfigParams.current = true;
        searchParams.delete("baseUrl");
        searchParams.delete("baseurl");
        searchParams.delete("apiKey");
        searchParams.delete("apikey");
        window.history.replaceState(null, "", `${window.location.pathname}${searchParams.size ? `?${searchParams}` : ""}${window.location.hash}`);
        const result = importChannelCredentials({ baseUrl, apiKey });
        openConfigDialog(false, "channels");
        if (result.status === "created") message.success(t("config.importedChannelCreated", { name: result.channelName }));
        else if (result.status === "updated") message.success(t("config.importedChannelUpdated", { name: result.channelName }));
        else if (result.status === "missing-base-url") message.error(t("config.importedChannelBaseUrlRequired"));
        else message.error(t("config.importedChannelBaseUrlInvalid"));
    }, [configHydrated, importChannelCredentials, message, openConfigDialog, t, user?.role]);

    return <>{children}</>;
}
