import { useEffect, useState } from "react";
import { Alert, App, Button, Input, InputNumber, Spin, Tag } from "antd";
import { CheckCircle2, FolderCheck, HardDrive, RefreshCw, Save } from "lucide-react";
import { useTranslation } from "react-i18next";

import { completeStorageSetup, fetchAdminStorageConfig, validateStorageSetup, type AdminStorageConfig, type StorageValidation } from "@/services/api/setup";

export function ConfigServerStorage() {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [config, setConfig] = useState<AdminStorageConfig | null>(null);
    const [path, setPath] = useState("");
    const [validation, setValidation] = useState<StorageValidation | null>(null);
    const [maxUploadMb, setMaxUploadMb] = useState(500);
    const [autosaveMs, setAutosaveMs] = useState(1500);
    const [trashRetentionDays, setTrashRetentionDays] = useState(14);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState<"validate" | "save" | null>(null);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);

    useEffect(() => {
        let active = true;
        setLoading(true);
        fetchAdminStorageConfig()
            .then((next) => {
                if (!active) return;
                setConfig(next);
                setPath(next.settings?.root || "");
                setValidation(next.validation);
                setMaxUploadMb(next.settings?.maxUploadMb || 500);
                setAutosaveMs(next.settings?.autosaveMs || 1500);
                setTrashRetentionDays(next.settings?.trashRetentionDays || 14);
                setError("");
            })
            .catch((reason) => {
                if (active) setError(reason instanceof Error ? reason.message : t("config.serverStorage.failed"));
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [revision, t]);

    const validate = async () => {
        if (!path.trim()) {
            message.warning(t("config.serverStorage.pathRequired"));
            return;
        }
        setBusy("validate");
        setError("");
        try {
            const result = await validateStorageSetup(path.trim());
            setValidation(result);
            if (!result.valid) setError(result.message);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : t("config.serverStorage.failed"));
        } finally {
            setBusy(null);
        }
    };

    const save = async () => {
        setBusy("save");
        setError("");
        try {
            const result = await completeStorageSetup({ path: path.trim(), maxUploadMb, autosaveMs, trashRetentionDays });
            setConfig((current) => ({
                settings: result.settings,
                validation: {
                    path: result.settings.root,
                    valid: true,
                    mounted: true,
                    exists: true,
                    writable: true,
                    initialized: true,
                    empty: false,
                    filesystemType: "",
                    mountPoint: "",
                    message: t("config.serverStorage.initialized"),
                },
                allowedRoots: current?.allowedRoots || config?.allowedRoots || [],
            }));
            setValidation((current) => current && { ...current, valid: true, initialized: true, message: t("config.serverStorage.initialized") });
            message.success(t("config.serverStorage.saved"));
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : t("config.serverStorage.failed"));
        } finally {
            setBusy(null);
        }
    };

    if (loading) {
        return (
            <div className="flex min-h-48 items-center justify-center">
                <Spin />
            </div>
        );
    }

    return (
        <div>
            <div className="mb-5 flex items-start justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2 text-sm font-semibold">
                        <HardDrive className="size-4" />
                        {t("config.serverStorage.title")}
                    </div>
                    <p className="mt-1 text-xs text-stone-500">{t("config.serverStorage.description")}</p>
                </div>
                <Button icon={<RefreshCw className="size-4" />} onClick={() => setRevision((value) => value + 1)}>
                    {t("config.serverStorage.refresh")}
                </Button>
            </div>

            {error ? <Alert className="mb-4" type="error" showIcon message={error} /> : null}
            {validation?.valid ? (
                <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900 dark:text-emerald-400">
                    <CheckCircle2 className="size-4" />
                    <span>{validation.message}</span>
                    <Tag color="success" bordered={false}>{t("config.serverStorage.writable")}</Tag>
                    {validation.initialized ? <Tag color="success" bordered={false}>{t("config.serverStorage.initialized")}</Tag> : null}
                    {validation.empty ? <Tag bordered={false}>{t("config.serverStorage.empty")}</Tag> : null}
                </div>
            ) : null}

            <label className="text-sm">
                <span className="mb-2 block font-medium">{t("config.serverStorage.path")}</span>
                <div className="flex flex-col gap-2 sm:flex-row">
                    <Input value={path} placeholder={t("config.serverStorage.pathPlaceholder")} onChange={(event) => { setPath(event.target.value); setValidation(null); }} />
                    <Button icon={<FolderCheck className="size-4" />} loading={busy === "validate"} onClick={() => void validate()}>
                        {t("config.serverStorage.validate")}
                    </Button>
                </div>
            </label>
            {config?.allowedRoots.length ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                    <span>{t("config.serverStorage.allowedRoots")}:</span>
                    {config.allowedRoots.map((root) => <Tag key={root}>{root}</Tag>)}
                </div>
            ) : null}

            <div className="mt-6 grid gap-4 md:grid-cols-3">
                <label className="text-sm">
                    <span className="mb-2 block font-medium">{t("config.serverStorage.maxUpload")}</span>
                    <InputNumber min={1} max={500} value={maxUploadMb} addonAfter={t("config.serverStorage.mb")} className="w-full" onChange={(value) => setMaxUploadMb(Number(value) || 500)} />
                </label>
                <label className="text-sm">
                    <span className="mb-2 block font-medium">{t("config.serverStorage.autosave")}</span>
                    <InputNumber min={400} max={30_000} step={100} value={autosaveMs} addonAfter={t("config.serverStorage.seconds")} className="w-full" onChange={(value) => setAutosaveMs(Number(value) || 1500)} />
                </label>
                <label className="text-sm">
                    <span className="mb-2 block font-medium">{t("config.serverStorage.retention")}</span>
                    <InputNumber min={1} max={365} value={trashRetentionDays} addonAfter={t("config.serverStorage.days")} className="w-full" onChange={(value) => setTrashRetentionDays(Number(value) || 14)} />
                </label>
            </div>
            <div className="mt-6 flex justify-end">
                <Button type="primary" icon={<Save className="size-4" />} loading={busy === "save"} disabled={!validation?.valid} onClick={() => void save()}>
                    {t("config.serverStorage.save")}
                </Button>
            </div>
        </div>
    );
}
